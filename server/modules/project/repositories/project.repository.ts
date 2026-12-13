// modules/project/repositories/project.repository.ts
import type { Repository } from "typeorm";
import { Project } from "../entities/project.entity";
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import { FIXED_BUG, checksOf, needsUpdate, sectionsOf } from "../../testGuide/repositories/guideStepSql";

const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");

// A project's testing guides at a glance, for its card on the projects list.
// Step counts cover published guides only (testers can't tick a draft).
export interface ProjectGuideSummary {
  published: number;
  drafts: number; // the drafts this viewer may see
  needsUpdate: number; // published guides the code has moved on from
  assignedToMe: number; // published guides this viewer was asked to test
  checks: number;
  passed: number;
  failing: number;
  retest: number;
  untested: number;
  lastActivityAt: Date | null; // the latest tick on any of them
}

// What is happening in a project right now, for the projects list: the open
// work in each area, and the last time anyone touched it. Counts follow the
// same "pending" rules as the project's tab counts.
export interface ProjectPulse {
  openBugs: number;
  criticalBugs: number; // open and Critical
  myBugs: number; // open and assigned to the viewer
  openTickets: number;
  newTickets: number; // logged, nobody has acknowledged them yet
  openRequests: number;
  newRequests: number; // not reviewed yet
  runsInProgress: number; // the ones the viewer may see
  lastActivityAt: Date | null;
}

export const EMPTY_PULSE: ProjectPulse = {
  openBugs: 0,
  criticalBugs: 0,
  myBugs: 0,
  openTickets: 0,
  newTickets: 0,
  openRequests: 0,
  newRequests: 0,
  runsInProgress: 0,
  lastActivityAt: null,
};

// Kept in step with PENDING_BUG_STATUSES (bug.repository), PENDING_FEEDBACK_STATUSES
// (feedback.repository) and PENDING_FEATURE_REQUEST_STATUSES (featureRequest.repository):
// a paused item is on hold, not done, so it still counts as open on the project.
const OPEN_BUGS = ["Open", "In Progress", "Reopened", "Paused"];
const OPEN_TICKETS = ["logged", "acknowledged", "assigned", "investigating", "resolved", "paused"];
const OPEN_REQUESTS = ["new", "under_review", "planned", "in_progress", "ready_for_review", "paused"];

export interface FetchProjectsParams {
  organizationId?: string;
  page?: number;
  limit?: number;
  search?: string;
  // Set for the 'user' role: only projects where this user is a project member
  // OR has at least one test case assignment (see ProjectService.fetchProjects).
  restrictedUserId?: string;
}

export class ProjectRepository {
  static Instance = new ProjectRepository();

  private repo: Repository<Project>;

  constructor() {
    this.repo = AppDataSource.getRepository(Project);
  }

  // organizationId omitted => unscoped (superadmin view across all companies).
  async fetchPaginated({
    organizationId,
    page = 1,
    limit = 20,
    search,
    restrictedUserId,
  }: FetchProjectsParams) {
    const offset = getOffset(page, limit);
    const qb = this.filteredQuery({ organizationId, search, restrictedUserId }).skip(offset).take(limit);

    const total = page === 1 ? await qb.getCount() : 0;
    const data = await qb.getMany();
    await this.attachSuiteCounts(data);

    return { data, meta: buildMeta(page, limit, total, data.length) };
  }

  // Every project the viewer can see (no paging), newest first — for the
  // projects list, which sorts and filters by each project's pulse.
  async fetchAllFiltered(params: Omit<FetchProjectsParams, "page" | "limit">): Promise<Project[]> {
    return this.filteredQuery(params).getMany();
  }

  async attachSuiteCounts(data: Project[]): Promise<void> {
    if (!data.length) return;
    const counts: { project_id: string; count: number }[] = await AppDataSource.query(
      `SELECT project_id, COUNT(*)::int AS count FROM test_suites WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL GROUP BY project_id`,
      [data.map((p) => p.id)]
    );
    const countMap = new Map(counts.map((r) => [r.project_id, r.count]));
    data.forEach((p) => {
      p.suiteCount = countMap.get(p.id) ?? 0;
    });
  }

  private filteredQuery({ organizationId, search, restrictedUserId }: Omit<FetchProjectsParams, "page" | "limit">) {
    const qb = this.repo
      .createQueryBuilder("project")
      .where("project.deleted_at IS NULL")
      .orderBy("project.createdAt", "DESC");

    if (organizationId) {
      qb.andWhere("project.organization_id = :organizationId", { organizationId }); // indexed
    }
    if (search) {
      qb.andWhere("project.name ILIKE :search", { search: `%${search}%` });
    }
    if (restrictedUserId) {
      qb.andWhere(
        `(
          EXISTS (
            SELECT 1 FROM project_members pm
            WHERE pm.project_id = project.id AND pm.user_id = :restrictedUserId
          )
          OR EXISTS (
            SELECT 1 FROM test_suites ts
            JOIN test_cases tc ON tc.suite_id = ts.id AND tc.deleted_at IS NULL
            JOIN test_case_assignees tca ON tca.test_case_id = tc.id
            WHERE ts.project_id = project.id AND ts.deleted_at IS NULL AND tca.user_id = :restrictedUserId
          )
        )`,
        { restrictedUserId }
      );
    }
    return qb;
  }

  // Each project's pulse, one query for all of them. Tickets follow the
  // product-side rule (a client company's ticket shows once escalated). Runs
  // in progress follow the Runs tab: everyone's in the projects listed in
  // allRunsProjectIds (the viewer sees every project, or leads it), otherwise
  // only runs the viewer started or recorded a result in. Projects with
  // nothing at all are absent from the map.
  async pulses(
    projectIds: string[],
    viewerId: string,
    allRunsProjectIds: string[]
  ): Promise<Map<string, ProjectPulse>> {
    if (!projectIds.length) return new Map();
    const rows: (Omit<ProjectPulse, "lastActivityAt"> & { projectId: string; lastActivityAt: Date | null })[] =
      await AppDataSource.query(
        `WITH b AS (
           SELECT project_id,
             count(*) FILTER (WHERE status::text = ANY($4::text[]))::int AS open,
             count(*) FILTER (WHERE status::text = ANY($4::text[]) AND severity::text = 'Critical')::int AS critical,
             count(*) FILTER (WHERE status::text = ANY($4::text[]) AND assigned_to_id = $2)::int AS mine,
             max(GREATEST(created_at, COALESCE(status_updated_at, created_at))) AS last_at
           FROM bugs
           WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           GROUP BY project_id
         ),
         t AS (
           SELECT project_id,
             count(*) FILTER (WHERE status = ANY($5::text[]))::int AS open,
             count(*) FILTER (WHERE status = 'logged')::int AS fresh,
             max(GREATEST(created_at, COALESCE(status_updated_at, created_at))) AS last_at
           FROM feedback
           WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
             AND (client_company_id IS NULL OR support_status = 'escalated')
           GROUP BY project_id
         ),
         f AS (
           SELECT project_id,
             count(*) FILTER (WHERE status::text = ANY($6::text[]))::int AS open,
             count(*) FILTER (WHERE status::text = 'new')::int AS fresh,
             max(GREATEST(created_at, COALESCE(status_updated_at, created_at))) AS last_at
           FROM feature_requests
           WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
           GROUP BY project_id
         ),
         r AS (
           SELECT run.project_id,
             count(*) FILTER (WHERE run.status::text = 'in_progress' AND (
               run.project_id = ANY($3::uuid[]) OR run.created_by_id = $2 OR EXISTS (
                 SELECT 1 FROM test_run_results res
                 WHERE res.run_id = run.id AND res.executed_by_id = $2 AND res.status IS NOT NULL
               )
             ))::int AS in_progress,
             max(run.created_at) AS last_at
           FROM test_runs run
           WHERE run.project_id = ANY($1::uuid[])
           GROUP BY run.project_id
         ),
         rr AS (
           SELECT run.project_id, max(res.executed_at) AS last_at
           FROM test_run_results res
           JOIN test_runs run ON run.id = res.run_id
           WHERE run.project_id = ANY($1::uuid[]) AND res.executed_at IS NOT NULL
           GROUP BY run.project_id
         ),
         g AS (
           SELECT gd.project_id, max(c.updated_at) AS last_at
           FROM test_guide_checks c
           JOIN test_guides gd ON gd.id = c.guide_id AND gd.deleted_at IS NULL
           WHERE gd.project_id = ANY($1::uuid[])
           GROUP BY gd.project_id
         )
         SELECT p.id AS "projectId",
           COALESCE(b.open, 0) AS "openBugs",
           COALESCE(b.critical, 0) AS "criticalBugs",
           COALESCE(b.mine, 0) AS "myBugs",
           COALESCE(t.open, 0) AS "openTickets",
           COALESCE(t.fresh, 0) AS "newTickets",
           COALESCE(f.open, 0) AS "openRequests",
           COALESCE(f.fresh, 0) AS "newRequests",
           COALESCE(r.in_progress, 0) AS "runsInProgress",
           GREATEST(b.last_at, t.last_at, f.last_at, r.last_at, rr.last_at, g.last_at) AS "lastActivityAt"
         FROM unnest($1::uuid[]) AS p(id)
         LEFT JOIN b ON b.project_id = p.id
         LEFT JOIN t ON t.project_id = p.id
         LEFT JOIN f ON f.project_id = p.id
         LEFT JOIN r ON r.project_id = p.id
         LEFT JOIN rr ON rr.project_id = p.id
         LEFT JOIN g ON g.project_id = p.id`,
        [projectIds, viewerId, allRunsProjectIds, OPEN_BUGS, OPEN_TICKETS, OPEN_REQUESTS]
      );
    return new Map(rows.map(({ projectId, ...pulse }) => [projectId, { ...pulse, lastActivityAt: pulse.lastActivityAt ?? null }]));
  }

  // Guide counts and step results per project. Drafts count only where the
  // viewer may see them: their own, or every draft of a project they manage
  // (managedProjectIds). Projects with no guides the viewer can see are absent.
  async guideSummaries(
    projectIds: string[],
    viewerId: string,
    managedProjectIds: string[]
  ): Promise<Map<string, ProjectGuideSummary>> {
    if (!projectIds.length) return new Map();
    const rows: (Omit<ProjectGuideSummary, "untested"> & { projectId: string })[] = await AppDataSource.query(
      `WITH guides AS (
         SELECT g.id, g.project_id, g.status, g.content, g.drift
         FROM test_guides g
         WHERE g.project_id = ANY($1::uuid[]) AND g.deleted_at IS NULL
           AND (g.status = 'published' OR g.created_by_id = $2 OR g.project_id = ANY($3::uuid[]))
       ),
       steps AS (
         SELECT DISTINCT gd.id AS guide_id, gd.project_id, ch->>'id' AS check_id
         FROM guides gd
         CROSS JOIN LATERAL ${sectionsOf("gd")} s
         CROSS JOIN LATERAL ${checksOf("s")} ch
         WHERE gd.status = 'published' AND ch->>'id' IS NOT NULL
       ),
       latest AS (
         SELECT DISTINCT ON (c.guide_id, c.check_id) c.guide_id, c.check_id, c.status, c.bug_id, c.updated_at
         FROM test_guide_checks c
         JOIN steps st ON st.guide_id = c.guide_id AND st.check_id = c.check_id
         ORDER BY c.guide_id, c.check_id, c.updated_at DESC
       ),
       tally AS (
         SELECT st.project_id,
           count(*)::int AS checks,
           count(l.check_id) FILTER (WHERE l.status = 'done')::int AS passed,
           count(l.check_id) FILTER (WHERE l.status = 'issue' AND (b.id IS NULL OR b.status::text NOT IN ${FIXED_BUG}))::int AS failing,
           count(l.check_id) FILTER (WHERE l.status = 'issue' AND b.status::text IN ${FIXED_BUG})::int AS retest,
           max(l.updated_at) AS last_at
         FROM steps st
         LEFT JOIN latest l ON l.guide_id = st.guide_id AND l.check_id = st.check_id
         LEFT JOIN bugs b ON b.id = l.bug_id AND b.deleted_at IS NULL
         GROUP BY st.project_id
       ),
       counts AS (
         SELECT gd.project_id,
           count(*) FILTER (WHERE gd.status = 'published')::int AS published,
           count(*) FILTER (WHERE gd.status = 'draft')::int AS drafts,
           count(*) FILTER (WHERE gd.status = 'published' AND ${needsUpdate("gd")})::int AS needs_update,
           count(*) FILTER (WHERE gd.status = 'published' AND EXISTS (
             SELECT 1 FROM test_guide_assignees a WHERE a.guide_id = gd.id AND a.user_id = $2
           ))::int AS assigned_to_me
         FROM guides gd
         GROUP BY gd.project_id
       )
       SELECT c.project_id AS "projectId", c.published, c.drafts,
         c.needs_update AS "needsUpdate", c.assigned_to_me AS "assignedToMe",
         COALESCE(t.checks, 0) AS checks, COALESCE(t.passed, 0) AS passed,
         COALESCE(t.failing, 0) AS failing, COALESCE(t.retest, 0) AS retest,
         t.last_at AS "lastActivityAt"
       FROM counts c
       LEFT JOIN tally t ON t.project_id = c.project_id`,
      [projectIds, viewerId, managedProjectIds]
    );
    return new Map(
      rows.map(({ projectId, ...r }) => [
        projectId,
        { ...r, untested: Math.max(0, r.checks - r.passed - r.failing - r.retest), lastActivityAt: r.lastActivityAt ?? null },
      ])
    );
  }

  // Recent bugs per project whose environment line holds a page address (a
  // literal ILIKE pattern), most first; for ProjectService.matchProject.
  async bugCountsByEnvironment(projectIds: string[], pattern: string): Promise<{ projectId: string; n: number }[]> {
    if (!projectIds.length) return [];
    return AppDataSource.query(
      `SELECT project_id AS "projectId", COUNT(*)::int AS n
       FROM bugs
       WHERE project_id = ANY($1::uuid[]) AND deleted_at IS NULL
         AND created_at > now() - interval '180 days'
         AND environment ILIKE $2
       GROUP BY project_id
       ORDER BY n DESC
       LIMIT 2`,
      [projectIds, pattern]
    );
  }

  async findById(id: string): Promise<Project | null> {
    return this.repo.findOne({
      where: { id },
      relations: { memberships: { user: true } },
    });
  }

  // Public feedback form lookup — token is the only credential, so no org scope.
  // The token is permanent once minted (see FeedbackService.setFeedbackLink),
  // so `enabled` is what actually gates a disabled form from resolving.
  async findByFeedbackToken(token: string): Promise<Project | null> {
    return this.repo.findOne({ where: { feedbackToken: token, feedbackEnabled: true } });
  }

  // Projects whose customers may report from the browser extension, for the
  // public "which product is this site?" lookup (FeedbackService.siteProduct).
  // Few rows (an opt-in per project), so the sites are matched by the caller.
  async findTakingExtensionReports(): Promise<Project[]> {
    return this.repo.find({
      where: { feedbackEnabled: true, extensionReportsEnabled: true },
      select: { id: true, name: true, sites: true, feedbackToken: true },
    });
  }

  // Embeddable live-chat widget lookup — same trust model as findByFeedbackToken.
  async findByLiveChatToken(token: string): Promise<Project | null> {
    return this.repo.findOne({ where: { liveChatToken: token, liveChatEnabled: true } });
  }

  async create(data: Partial<Project>): Promise<Project> {
    return this.repo.save(this.repo.create(data));
  }

  async save(entity: Project): Promise<Project> {
    return this.repo.save(entity);
  }

  async softDelete(id: string): Promise<void> {
    await this.repo.softDelete(id);
  }

  async restore(id: string): Promise<void> {
    await this.repo.restore(id);
  }

  // Project counts per organization for the superadmin's /platform page.
  async countByOrganizationIds(organizationIds: string[]): Promise<Map<string, number>> {
    if (!organizationIds.length) return new Map();
    const ds = this.repo.manager.connection;
    const rows: { organization_id: string; count: number }[] = await ds.query(
      `SELECT organization_id, COUNT(*)::int AS count FROM projects WHERE organization_id = ANY($1::uuid[]) AND deleted_at IS NULL GROUP BY organization_id`,
      [organizationIds]
    );
    return new Map(rows.map((r) => [r.organization_id, r.count]));
  }
}
