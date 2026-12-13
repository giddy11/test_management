// modules/featureRequest/repositories/featureRequest.repository.js
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FeatureRequest } = require("../entities/featureRequest.entity");
const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");
const { andWhereUserNameMatches } = require("../../../shared/utils/nameSearch");
const { andWhereDateRange } = require("../../../shared/utils/dateRange");
const { FeatureRequestStatus } = require("../../../config/constants");

// Not yet done or rejected — the tab-count "pending" figure. Mirrors
// TERMINAL_FEATURE_REQUEST_STATUSES in featureRequest.service.js (kept separate
// to avoid a repository -> service dependency).
const OPEN_FEATURE_REQUEST_STATUSES = [
  FeatureRequestStatus.NEW,
  FeatureRequestStatus.UNDER_REVIEW,
  FeatureRequestStatus.PLANNED,
  FeatureRequestStatus.IN_PROGRESS,
];
// A Paused request is on hold, not done: it still counts as pending, but it is
// nobody's to work on right now, so it stays out of OPEN_FEATURE_REQUEST_STATUSES
// (the assignee's list).
const PENDING_FEATURE_REQUEST_STATUSES = [...OPEN_FEATURE_REQUEST_STATUSES, FeatureRequestStatus.PAUSED];

class FeatureRequestRepository {
  static Instance = new FeatureRequestRepository();

  constructor() {
    this.repo = AppDataSource.getRepository(FeatureRequest);
  }

  // sort: "top" (default) | "newest".
  async fetchPaginated({
    projectId,
    page = 1,
    limit = 20,
    status,
    category,
    search,
    searchBy = "title",
    from,
    to,
    pending,
    sort = "top",
  }) {
    const offset = getOffset(page, limit);
    const qb = this.repo
      .createQueryBuilder("fr")
      // Deactivating a user soft-deletes their row, and TypeORM leaves
      // soft-deleted rows out of a join by default, which would blank the
      // submitter/assignee. withDeleted() turns that off, but only for joins
      // added AFTER it, so it must stay above them. It also lifts the filter
      // on the request itself, hence the explicit deleted check below.
      .withDeleted()
      .leftJoinAndSelect("fr.submittedBy", "submittedBy")
      .leftJoinAndSelect("fr.assignedTo", "assignedTo")
      .where("fr.project_id = :projectId", { projectId }) // indexed FK
      .andWhere("fr.deleted_at IS NULL")
      .skip(offset)
      .take(limit);

    if (status) qb.andWhere("fr.status = :status", { status });
    // Not done or rejected yet — "pending" for the tab count.
    if (pending) qb.andWhere("fr.status IN (:...openStatuses)", { openStatuses: PENDING_FEATURE_REQUEST_STATUSES });
    if (category) qb.andWhere("fr.category = :category", { category });
    if (search) {
      if (searchBy === "reporter") {
        andWhereUserNameMatches(qb, "submittedBy", search);
      } else if (searchBy === "assignee") {
        andWhereUserNameMatches(qb, "assignedTo", search);
      } else {
        qb.andWhere("fr.title ILIKE :search", { search: `%${search}%` });
      }
    }

    andWhereDateRange(qb, "fr.created_at", { from, to });

    // A set priority (1, 2, 3, ...) always wins, ascending — everything without
    // one falls after, in the chosen sort.
    qb.orderBy("fr.priority", "ASC", "NULLS LAST");
    if (sort === "newest") {
      qb.addOrderBy("fr.createdAt", "DESC");
    } else {
      qb.addOrderBy("fr.upvoteCount", "DESC").addOrderBy("fr.createdAt", "DESC");
    }

    // Counted on every page, unlike most lists: the tab's pager needs totalPages
    // beyond page 1.
    const total = await qb.getCount();
    const data = await qb.getMany();
    return { data, meta: buildMeta(page, limit, total, data.length) };
  }

  async findById(id) {
    return this.repo.findOne({
      where: { id },
      relations: { submittedBy: true, assignedTo: true },
      // See fetchPaginated's withDeleted() comment — a deactivated
      // submitter/assignee must still show, not vanish. The request itself is
      // separately re-checked for deletedAt by the service (getAccessible),
      // so this doesn't let a deleted request slip through.
      withDeleted: true,
    });
  }

  async findByNumber(requestNumber) {
    return this.repo.findOne({
      where: { requestNumber },
      relations: { submittedBy: true, assignedTo: true },
      withDeleted: true,
    });
  }

  // Requests this person submitted that are Ready For Review and await their
  // verdict, longest-waiting first.
  async findAwaitingReview(submittedById, limit = 20) {
    return this.repo
      .createQueryBuilder("fr")
      .withDeleted() // keeps a deactivated assignee's name; see fetchPaginated
      .leftJoinAndSelect("fr.assignedTo", "assignedTo")
      .where("fr.submitted_by_id = :submittedById", { submittedById })
      // Their own work: nobody handed it back to them, so nothing to ask.
      .andWhere("fr.assigned_to_id IS DISTINCT FROM :submittedById")
      .andWhere("fr.status = :status", { status: FeatureRequestStatus.READY_FOR_REVIEW })
      .andWhere("fr.deleted_at IS NULL")
      .orderBy("fr.statusUpdatedAt", "ASC", "NULLS FIRST")
      .take(limit)
      .getMany();
  }

  // Requests assigned to this person that still need work, in the lead's order.
  async findAssignedOpen(assignedToId, limit = 50) {
    return this.repo
      .createQueryBuilder("fr")
      .where("fr.assigned_to_id = :assignedToId", { assignedToId })
      // Only work someone else raised: nobody needs reminding of their own list.
      .andWhere("fr.submitted_by_id IS DISTINCT FROM :assignedToId")
      .andWhere("fr.status IN (:...openStatuses)", { openStatuses: OPEN_FEATURE_REQUEST_STATUSES })
      .andWhere("fr.deleted_at IS NULL")
      .orderBy("fr.priority", "ASC", "NULLS LAST")
      .addOrderBy("fr.createdAt", "ASC")
      .take(limit)
      .getMany();
  }

  async create(data) {
    return this.repo.save(this.repo.create(data));
  }

  async update(id, data) {
    await this.repo.update(id, data);
    return this.findById(id);
  }

  // Re-files a request under another project, in one transaction so it can never
  // end up half-moved. What only made sense inside the old project goes: the work
  // order (priority), links to other tickets (same-project only), and the
  // testing-guide steps that remember "the feature request filed from this step".
  // What belongs to the request itself (comments, votes, attachments, status
  // history) stays with it, and so do the Feature Fit assessments, which carry a
  // copy of the project id.
  async moveToProject(id, { projectId, assignedToId }) {
    await this.repo.manager.transaction(async (m) => {
      await m.getRepository(FeatureRequest).update(id, { projectId, assignedToId, priority: null });
      await m.query(
        `DELETE FROM ticket_links
          WHERE (source_type = 'feature_request' AND source_id = $1)
             OR (target_type = 'feature_request' AND target_id = $1)`,
        [id]
      );
      await m.query(`UPDATE test_guide_checks SET feature_request_id = NULL WHERE feature_request_id = $1`, [id]);
      await m.query(`UPDATE feature_assessments SET project_id = $2 WHERE feature_request_id = $1`, [id, projectId]);
    });
    return this.findById(id);
  }

  async softDelete(id) {
    await this.repo.softDelete(id);
  }

  // Denormalized — comments live in Firestore, so there's no local table to COUNT.
  // Called by the service after each successful Firestore comment write/soft-delete.
  async incrementCommentCount(id) {
    await this.repo.increment({ id }, "commentCount", 1);
  }

  async decrementCommentCount(id) {
    await this.repo.decrement({ id }, "commentCount", 1);
  }
}

module.exports = { FeatureRequestRepository };
