// modules/myWork/repositories/myWork.repository.ts
// One person's own work across the app: what is assigned to them, and what
// they reported, with each item sorted into a state:
//
//   open     still needs work.
//   waiting  done on the other side and now waiting on THIS person: a fixed
//            bug or a finished feature request to confirm, an IT request where
//            IT asked them something. Only on the reported side.
//   done     finished from this person's point of view. For an assignee that
//            includes "handed back for review" (a fixed bug, a request ready for
//            review): their part is over.
//
// Every source is one SELECT of the same columns, glued with UNION ALL, so
// the counts and the list come from one definition and can't drift apart.
// Project-bound items (tickets, bugs, feature requests) only count in projects
// the person can still open, by the same rule as ProjectService.assertAccess.
import { AppDataSource } from "../../../infrastructure/database/dataSource";

export const WORK_KINDS = ["ticket", "bug", "feature_request", "it_request"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];
export const WORK_SIDES = ["assigned", "reported"] as const;
export type WorkSide = (typeof WORK_SIDES)[number];
export const WORK_STATES = ["open", "waiting", "done"] as const;
export type WorkState = (typeof WORK_STATES)[number];

// Which sources this person may see at all (decided by the service from their
// permissions). Anything false is left out of the query entirely.
export interface WorkSources {
  projectItems: boolean;
  itAssigned: boolean;
  itReported: boolean;
}

export interface WorkScope {
  userId: string;
  organizationId: string;
  seesAllProjects: boolean;
  sources: WorkSources;
}

export interface WorkCountRow {
  side: WorkSide;
  kind: WorkKind;
  state: WorkState;
  n: number;
}

export interface WorkItemRow {
  side: WorkSide;
  kind: WorkKind;
  state: WorkState;
  id: string;
  number: number;
  title: string;
  status: string;
  projectId: string | null;
  projectName: string | null;
  createdAt: Date;
  touchedAt: Date;
}

// $1 user, $2 organisation, $3 sees every project of the organisation.
const PROJECT_VISIBLE = `
  p.organization_id = $2 AND p.deleted_at IS NULL AND (
    $3::boolean
    OR EXISTS (SELECT 1 FROM project_members wpm WHERE wpm.project_id = p.id AND wpm.user_id = $1)
    OR EXISTS (
      SELECT 1 FROM test_suites wts
      JOIN test_cases wtc ON wtc.suite_id = wts.id AND wtc.deleted_at IS NULL
      JOIN test_case_assignees wta ON wta.test_case_id = wtc.id
      WHERE wts.project_id = p.id AND wts.deleted_at IS NULL AND wta.user_id = $1
    )
  )`;

// Same columns, same order, in every part.
const columns = (o: {
  side: WorkSide;
  kind: WorkKind;
  state: string;
  alias: string;
  number: string;
  project: boolean;
}) => `
  '${o.side}'::text AS side, '${o.kind}'::text AS kind, (${o.state})::text AS state,
  ${o.alias}.id AS id, ${o.alias}.${o.number} AS number, ${o.alias}.title AS title, ${o.alias}.status::text AS status,
  ${o.project ? "p.id" : "NULL::uuid"} AS "projectId", ${o.project ? "p.name" : "NULL::text"} AS "projectName",
  ${o.alias}.created_at AS "createdAt", COALESCE(${o.alias}.status_updated_at, ${o.alias}.created_at) AS "touchedAt"`;

// Bug statuses: Open, In Progress, Reopened still need work (as in BugRepository).
const BUG_OPEN = `b.status IN ('Open', 'In Progress', 'Reopened')`;
// Feature requests: new → in_progress still need work (as in FeatureRequestRepository).
const FR_OPEN = `fr.status IN ('new', 'under_review', 'planned', 'in_progress')`;
// IT requests: rejected, fulfilled and cancelled are final (lifecycle TERMINAL_STATUSES).
const IT_DONE = `sr.status IN ('rejected', 'fulfilled', 'cancelled')`;

type Part = { side: WorkSide; kind: WorkKind; sql: string };

function parts(sources: WorkSources): Part[] {
  const list: Part[] = [];
  if (sources.projectItems) {
    list.push(
      {
        side: "assigned",
        kind: "ticket",
        sql: `SELECT ${columns({
          side: "assigned",
          kind: "ticket",
          alias: "f",
          number: "ticket_number",
          project: true,
          state: `CASE WHEN f.status IN ('resolved', 'closed') THEN 'done' ELSE 'open' END`,
        })}
          FROM feedback f
          JOIN feedback_assignees fa ON fa.feedback_id = f.id AND fa.user_id = $1
          JOIN projects p ON p.id = f.project_id
         WHERE f.deleted_at IS NULL
           -- Still in a client company's own IT queue: not the product team's yet
           -- (the same rule as the All tickets list).
           AND (f.client_company_id IS NULL OR f.support_status = 'escalated')
           AND ${PROJECT_VISIBLE}`,
      },
      {
        side: "assigned",
        kind: "bug",
        sql: `SELECT ${columns({
          side: "assigned",
          kind: "bug",
          alias: "b",
          number: "bug_number",
          project: true,
          state: `CASE WHEN ${BUG_OPEN} THEN 'open' ELSE 'done' END`,
        })}
          FROM bugs b
          JOIN projects p ON p.id = b.project_id
         WHERE b.assigned_to_id = $1 AND b.deleted_at IS NULL AND ${PROJECT_VISIBLE}`,
      },
      {
        side: "reported",
        kind: "bug",
        sql: `SELECT ${columns({
          side: "reported",
          kind: "bug",
          alias: "b",
          number: "bug_number",
          project: true,
          state: `CASE WHEN ${BUG_OPEN} THEN 'open' WHEN b.status = 'Fixed' THEN 'waiting' ELSE 'done' END`,
        })}
          FROM bugs b
          JOIN projects p ON p.id = b.project_id
         WHERE b.reported_by_id = $1 AND b.deleted_at IS NULL AND ${PROJECT_VISIBLE}`,
      },
      {
        side: "assigned",
        kind: "feature_request",
        sql: `SELECT ${columns({
          side: "assigned",
          kind: "feature_request",
          alias: "fr",
          number: "request_number",
          project: true,
          state: `CASE WHEN ${FR_OPEN} THEN 'open' ELSE 'done' END`,
        })}
          FROM feature_requests fr
          JOIN projects p ON p.id = fr.project_id
         WHERE fr.assigned_to_id = $1 AND fr.deleted_at IS NULL AND ${PROJECT_VISIBLE}`,
      },
      {
        side: "reported",
        kind: "feature_request",
        sql: `SELECT ${columns({
          side: "reported",
          kind: "feature_request",
          alias: "fr",
          number: "request_number",
          project: true,
          state: `CASE WHEN ${FR_OPEN} THEN 'open' WHEN fr.status = 'ready_for_review' THEN 'waiting' ELSE 'done' END`,
        })}
          FROM feature_requests fr
          JOIN projects p ON p.id = fr.project_id
         WHERE fr.submitted_by_id = $1 AND fr.deleted_at IS NULL AND ${PROJECT_VISIBLE}`,
      }
    );
  }
  if (sources.itAssigned) {
    list.push({
      side: "assigned",
      kind: "it_request",
      sql: `SELECT ${columns({
        side: "assigned",
        kind: "it_request",
        alias: "sr",
        number: "request_number",
        project: false,
        state: `CASE WHEN ${IT_DONE} THEN 'done' ELSE 'open' END`,
      })}
        FROM service_requests sr
       WHERE sr.assignee_id = $1 AND sr.organization_id = $2`,
    });
  }
  if (sources.itReported) {
    list.push({
      side: "reported",
      kind: "it_request",
      sql: `SELECT ${columns({
        side: "reported",
        kind: "it_request",
        alias: "sr",
        number: "request_number",
        project: false,
        state: `CASE WHEN ${IT_DONE} THEN 'done' WHEN sr.status = 'info_requested' THEN 'waiting' ELSE 'open' END`,
      })}
        FROM service_requests sr
       -- A draft hasn't been sent yet, so there is nothing to track.
       WHERE sr.requester_id = $1 AND sr.organization_id = $2 AND sr.status <> 'draft'`,
    });
  }
  return list;
}

export class MyWorkRepository {
  static Instance = new MyWorkRepository();

  private baseParams(scope: WorkScope): unknown[] {
    return [scope.userId, scope.organizationId, scope.seesAllProjects];
  }

  async counts(scope: WorkScope): Promise<WorkCountRow[]> {
    const selected = parts(scope.sources);
    if (!selected.length) return [];
    return AppDataSource.query(
      `WITH items AS (${selected.map((p) => p.sql).join("\nUNION ALL\n")})
       SELECT side, kind, state, COUNT(*)::int AS n FROM items GROUP BY side, kind, state`,
      this.baseParams(scope)
    );
  }

  // One page of one side, newest activity first. Without a state filter,
  // what waits on the person comes first, then open work, then the finished.
  async list(
    scope: WorkScope,
    f: { side: WorkSide; kind?: WorkKind; state?: WorkState; page: number; limit: number }
  ): Promise<{ rows: WorkItemRow[]; total: number }> {
    const selected = parts(scope.sources).filter((p) => p.side === f.side && (!f.kind || p.kind === f.kind));
    if (!selected.length) return { rows: [], total: 0 };
    const params = [...this.baseParams(scope), f.state ?? null, f.limit, (f.page - 1) * f.limit];
    const rows: (WorkItemRow & { total: number })[] = await AppDataSource.query(
      `WITH items AS (${selected.map((p) => p.sql).join("\nUNION ALL\n")})
       SELECT *, COUNT(*) OVER ()::int AS total FROM items
        WHERE ($4::text IS NULL OR state = $4)
        ORDER BY CASE state WHEN 'waiting' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, "touchedAt" DESC, id
        LIMIT $5 OFFSET $6`,
      params
    );
    return { rows: rows.map(({ total: _total, ...row }) => row), total: rows[0]?.total ?? 0 };
  }
}
