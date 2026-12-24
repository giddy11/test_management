// modules/feedback/repositories/feedback.repository.ts
import type { Repository } from "typeorm";
import { Feedback } from "../entities/feedback.entity";
import { FeedbackAttachment } from "../entities/feedbackAttachment.entity";
import { AppDataSource } from "../../../infrastructure/database/dataSource";

const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");
const { SupportStatus, FeedbackStatus } = require("../../../config/constants");
const { parseReferenceCode } = require("../../../shared/utils/referenceCode");

// The IT tier's working (non-terminal) stages — same set as
// FeedbackSupportService's SUPPORT_PROGRESSION. Duplicated here rather than
// imported to avoid a repository -> service dependency.
const OPEN_SUPPORT_STATUSES = [
  SupportStatus.LOGGED,
  SupportStatus.ACKNOWLEDGED,
  SupportStatus.INVESTIGATING,
];

// Every product-tier stage except the terminal one — mirrors OPEN_SUPPORT_STATUSES.
// A Paused ticket is on hold: not done, but not part of anyone's current load, so it
// is neither pending nor open here. It is still in the unfiltered list.
const OPEN_FEEDBACK_STATUSES = [
  FeedbackStatus.LOGGED,
  FeedbackStatus.ACKNOWLEDGED,
  FeedbackStatus.ASSIGNED,
  FeedbackStatus.INVESTIGATING,
  FeedbackStatus.RESOLVED,
];

export interface FetchFeedbackParams {
  // Omitted => cross-project (global) mode, scoped by organizationId /
  // restrictedUserId below.
  projectId?: string;
  page?: number;
  limit?: number;
  status?: string;
  type?: string;
  search?: string;
  // Narrows to tickets not yet Closed — the tab-count "pending" figure.
  pending?: boolean;
  // IT-queue mode: only this client company's items (all support states unless
  // supportStatus narrows it). Bypasses the escalated-only visibility rule.
  clientCompanyId?: string;
  supportStatus?: string;
  // IT-queue mode only: narrow to one supporter's assigned items, or to
  // items nobody has been routed to yet.
  assignedSupporterId?: string;
  unassigned?: boolean;
  // Global-mode scoping: admins see their org's projects...
  organizationId?: string;
  // ...plain users only projects they're members of.
  restrictedUserId?: string;
  // Integration lookup: exact-match a submitter's own tickets (their "history").
  submitterEmail?: string;
}

export class FeedbackRepository {
  static Instance = new FeedbackRepository();

  private repo: Repository<Feedback>;
  private attachmentRepo: Repository<FeedbackAttachment>;

  constructor() {
    this.repo = AppDataSource.getRepository(Feedback);
    this.attachmentRepo = AppDataSource.getRepository(FeedbackAttachment);
  }

  async fetchPaginated({
    projectId,
    page = 1,
    limit = 20,
    status,
    type,
    search,
    pending,
    clientCompanyId,
    supportStatus,
    assignedSupporterId,
    unassigned,
    organizationId,
    restrictedUserId,
    submitterEmail,
  }: FetchFeedbackParams) {
    const offset = getOffset(page, limit);
    const qb = this.withPeople()
      .where("fb.deleted_at IS NULL")
      .orderBy("fb.createdAt", "DESC")
      .skip(offset)
      .take(limit);

    if (clientCompanyId) {
      // IT-queue mode — a company's supporters see all their items regardless
      // of escalation state.
      qb.andWhere("fb.client_company_id = :clientCompanyId", { clientCompanyId }); // indexed
      if (supportStatus) qb.andWhere("fb.support_status = :supportStatus", { supportStatus });
      if (unassigned) qb.andWhere("fb.assigned_supporter_id IS NULL");
      else if (assignedSupporterId)
        qb.andWhere("fb.assigned_supporter_id = :assignedSupporterId", { assignedSupporterId }); // indexed
    } else {
      // Product-owner views never see un-escalated client-company items.
      qb.andWhere("(fb.client_company_id IS NULL OR fb.support_status = 'escalated')");
    }

    if (projectId) {
      qb.andWhere("fb.project_id = :projectId", { projectId }); // indexed
    } else if (!clientCompanyId) {
      // Global (cross-project) mode — hide tickets from deleted projects and scope by org/membership.
      qb.andWhere("project.id IS NOT NULL").andWhere("project.deleted_at IS NULL");
      if (organizationId) {
        qb.andWhere("project.organization_id = :organizationId", { organizationId }); // indexed
      }
      if (restrictedUserId) {
        qb.andWhere(
          `EXISTS (
            SELECT 1 FROM project_members pm
            WHERE pm.project_id = fb.project_id AND pm.user_id = :restrictedUserId
          )`,
          { restrictedUserId }
        );
      }
    }

    if (status) qb.andWhere("fb.status = :status", { status });
    // Not yet Closed — "pending" for the tab count.
    if (pending) qb.andWhere("fb.status IN (:...openStatuses)", { openStatuses: OPEN_FEEDBACK_STATUSES });
    if (type) qb.andWhere("fb.type = :type", { type });
    if (submitterEmail) qb.andWhere("fb.submitter_email = :submitterEmail", { submitterEmail });
    if (search) {
      // A ticket code ("TKT-20260728-042") looks up that exact ticket — how
      // the SLA dashboard's drill-down deep-links into the triage list.
      const ticketNumber = parseReferenceCode("TKT", search.trim());
      if (ticketNumber != null) {
        qb.andWhere("fb.ticket_number = :ticketNumber", { ticketNumber });
      } else {
        qb.andWhere("(fb.title ILIKE :search OR fb.submitter_email ILIKE :search)", {
          search: `%${search}%`,
        });
      }
    }

    const total = page === 1 ? await qb.getCount() : 0;
    const data = await qb.getMany();
    return { data, meta: buildMeta(page, limit, total, data.length) };
  }

  // A submitter's own view of everything they've raised, across every
  // project/company — unlike fetchPaginated's global mode, this never hides
  // un-escalated company-routed items (those aren't the product owner's
  // triage view; they're the submitter's own ticket).
  // Case-insensitive — a ticket raised as "Jane@Example.com" is still found
  // when its owner later looks up "jane@example.com" (same inbox).
  async findBySubmitterEmail(email: string): Promise<Feedback[]> {
    return this.repo
      .createQueryBuilder("fb")
      .leftJoinAndSelect("fb.project", "project")
      .leftJoinAndSelect("fb.clientCompany", "clientCompany")
      .where("LOWER(fb.submitter_email) = LOWER(:email)", { email })
      .orderBy("fb.createdAt", "DESC")
      .take(100)
      .getMany();
  }

  // Loads specific tickets by id with their project + clientCompany for the
  // browser extension's saved-ticket view (verified individually against each
  // item's HMAC receipt in FeedbackService.listExtensionTickets).
  async findByIdsForSubmitter(ids: string[]): Promise<Feedback[]> {
    const unique = [...new Set(ids)].slice(0, 100);
    if (unique.length === 0) return [];
    return this.repo
      .createQueryBuilder("fb")
      .leftJoinAndSelect("fb.project", "project")
      .leftJoinAndSelect("fb.clientCompany", "clientCompany")
      .where("fb.id IN (:...ids)", { ids: unique })
      .andWhere("fb.deleted_at IS NULL")
      .orderBy("fb.createdAt", "DESC")
      .getMany();
  }

  async findById(id: string): Promise<Feedback | null> {
    return this.withPeople().where("fb.id = :id", { id }).andWhere("fb.deletedAt IS NULL").getOne();
  }

  // A ticket with everything a response needs. Deactivated people are included
  // so they're still named: withDeleted() only reaches the joins after it, so
  // the other relations keep hiding deleted rows. It also lifts the filter on
  // the ticket itself, which every caller must therefore add back.
  private withPeople() {
    return this.repo
      .createQueryBuilder("fb")
      // Explicit deletedAt check because withDeleted() below disables TypeORM's automatic filter.
      .leftJoinAndSelect("fb.project", "project", "project.deletedAt IS NULL")
      .leftJoinAndSelect("fb.attachments", "attachment")
      .leftJoinAndSelect("fb.clientCompany", "clientCompany")
      .withDeleted()
      .leftJoinAndSelect("fb.assignees", "assignee")
      .leftJoinAndSelect("fb.escalatedBy", "escalatedBy")
      .leftJoinAndSelect("fb.assignedSupporter", "assignedSupporter");
  }

  async create(data: Partial<Feedback>): Promise<Feedback> {
    return this.repo.save(this.repo.create(data));
  }

  async addAttachments(
    feedbackId: string,
    files: {
      url: string;
      publicId: string;
      fileName?: string;
      mimeType?: string;
      fileSizeBytes?: number;
    }[]
  ): Promise<void> {
    if (files.length === 0) return;
    await this.attachmentRepo.save(
      files.map((f) => ({
        feedbackId,
        url: f.url,
        publicId: f.publicId,
        fileName: f.fileName ?? null,
        mimeType: f.mimeType ?? null,
        fileSizeBytes: f.fileSizeBytes ?? null,
      }))
    );
  }

  async update(
    id: string,
    patch: Partial<
      Omit<Feedback, "project" | "assignees" | "clientCompany" | "escalatedBy" | "assignedSupporter">
    >
  ): Promise<Feedback | null> {
    await this.repo.update(id, patch);
    return this.findById(id);
  }

  // Replaces the assignee set on a feedback item. `users` is an array of `{ id }` refs.
  async setAssignees(feedback: Feedback, users: { id: string }[]): Promise<Feedback> {
    feedback.assignees = users as Feedback["assignees"];
    return this.repo.save(feedback);
  }

  // Re-files a ticket under another project, in one transaction so it can never end
  // up half-moved. Only the assignees in `keepAssigneeIds` stay (assignment is
  // limited to a project's members, and these are the ones on the new project);
  // links to other tickets are same-project only, so they go. What belongs to the
  // ticket itself (comments, files, status history) stays with it, and so do the
  // code diagnoses recorded from the VS Code extension, which carry a copy of the
  // project id.
  async moveToProject(
    id: string,
    { projectId, keepAssigneeIds }: { projectId: string; keepAssigneeIds: string[] }
  ): Promise<Feedback | null> {
    await this.repo.manager.transaction(async (m) => {
      await m.getRepository(Feedback).update(id, { projectId });
      await m.query(
        `DELETE FROM feedback_assignees WHERE feedback_id = $1 AND NOT (user_id = ANY($2::uuid[]))`,
        [id, keepAssigneeIds]
      );
      await m.query(
        `DELETE FROM ticket_links
          WHERE (source_type = 'feedback' AND source_id = $1) OR (target_type = 'feedback' AND target_id = $1)`,
        [id]
      );
      await m.query(`UPDATE ticket_diagnoses SET project_id = $2 WHERE feedback_id = $1`, [id, projectId]);
    });
    return this.findById(id);
  }

  async softDelete(id: string): Promise<void> {
    await this.repo.softDelete(id);
  }

  // Denormalized counter for the comment-thread badge — comments themselves
  // live in feedback_comments (see FeedbackCommentRepository). No decrement
  // path: comments aren't deletable (see feedbackComment.service.ts).
  async incrementCommentCount(id: string): Promise<void> {
    await this.repo.increment({ id }, "commentCount", 1);
  }

  // Open-ticket counts per supporter, keyed by user id — used to auto-assign
  // an incoming item to whichever of the company's supporters currently has
  // the lightest load. Terminal support states (resolved/escalated) don't
  // count against anyone; a supporter with none simply doesn't appear in the
  // result.
  async countOpenBySupporter(clientCompanyId: string): Promise<Record<string, number>> {
    const rows = await this.repo
      .createQueryBuilder("fb")
      .select("fb.assigned_supporter_id", "supporterId")
      .addSelect("COUNT(*)", "count")
      .where("fb.client_company_id = :clientCompanyId", { clientCompanyId })
      .andWhere("fb.deleted_at IS NULL")
      .andWhere("fb.assigned_supporter_id IS NOT NULL")
      .andWhere("fb.support_status IN (:...statuses)", { statuses: OPEN_SUPPORT_STATUSES })
      .groupBy("fb.assigned_supporter_id")
      .getRawMany();
    return Object.fromEntries(rows.map((r: { supporterId: string; count: string }) => [r.supporterId, Number(r.count)]));
  }

  // Same idea as countOpenBySupporter, but for the product tier's many-to-many
  // assignees — used to auto-assign a freshly-escalated item to whichever of
  // the project's members currently has the lightest load. Scoped to this
  // project only, same as the "assign to project members" rule elsewhere.
  async countOpenByAssignee(projectId: string): Promise<Record<string, number>> {
    const rows = await this.repo
      .createQueryBuilder("fb")
      .innerJoin("fb.assignees", "assignee")
      .select("assignee.id", "userId")
      .addSelect("COUNT(DISTINCT fb.id)", "count")
      .where("fb.project_id = :projectId", { projectId })
      .andWhere("fb.deleted_at IS NULL")
      .andWhere("fb.status IN (:...statuses)", { statuses: OPEN_FEEDBACK_STATUSES })
      .groupBy("assignee.id")
      .getRawMany();
    return Object.fromEntries(rows.map((r: { userId: string; count: string }) => [r.userId, Number(r.count)]));
  }
}
