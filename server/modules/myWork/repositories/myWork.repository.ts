// modules/myWork/repositories/myWork.repository.ts
// One person's own work across the app: what is assigned to them, and what
// they reported, with each item sorted into a state:
//
//   open     still needs work.
//   waiting  done on the other side and now waiting on THIS person: a fixed
//            bug or a finished feature request to confirm, an IT request where
//            IT asked them something, a guide they wrote whose code has since
//            changed. Only on the reported side.
//   paused   put on hold (a Paused bug, feature request or ticket). Neither
//            work to do now nor finished, so it is counted apart from both:
//            not in "open", not in "done".
//   done     finished from this person's point of view. For an assignee that
//            includes "handed back for review" (a fixed bug, a request ready for
//            review): their part is over. A testing guide is done once every
//            step they were given has their result on it; a guide they wrote,
//            once every tester they asked has done the same.
//
// Every source is one SELECT of the same columns, glued with UNION ALL, so
// the counts and the list come from one definition and can't drift apart.
// Project-bound items (tickets, bugs, feature requests, testing guides) only
// count in projects the person can still open, by the same rule as
// ProjectService.assertAccess.
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import { checksOf, FIXED_BUG, needsUpdate, sectionsOf } from "../../testGuide/repositories/guideStepSql";

export const WORK_KINDS = ["ticket", "bug", "feature_request", "it_request", "guide"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];
export const WORK_SIDES = ["assigned", "reported"] as const;
export type WorkSide = (typeof WORK_SIDES)[number];
export const WORK_STATES = ["open", "waiting", "paused", "done"] as const;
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
  // The reference number; none for a testing guide.
  number: number | null;
  title: string;
  status: string;
  projectId: string | null;
  projectName: string | null;
  createdAt: Date;
  touchedAt: Date;
  // Testing guides assigned to this person: the steps they were given, and how
  // many carry their result.
  stepsDone: number | null;
  stepsTotal: number | null;
  // Testing guides: the "finish by" date. For a guide they wrote, the nearest
  // one among the testers who haven't finished.
  dueDate: string | null;
  // Testing guides they wrote: the testers asked, and how many have finished.
  testersDone: number | null;
  testersTotal: number | null;
  // Where a Paused bug, feature request or ticket was paused from — the earliest
  // status it can resume at. Null for everything else.
  pausedFrom: string | null;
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

// The kinds whose table can be put on hold (they carry paused_from).
const PAUSABLE_KINDS: WorkKind[] = ["ticket", "bug", "feature_request"];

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
  ${o.alias}.created_at AS "createdAt", COALESCE(${o.alias}.status_updated_at, ${o.alias}.created_at) AS "touchedAt",
  NULL::int AS "stepsDone", NULL::int AS "stepsTotal", NULL::text AS "dueDate",
  NULL::int AS "testersDone", NULL::int AS "testersTotal",
  ${PAUSABLE_KINDS.includes(o.kind) ? `${o.alias}.paused_from::text` : "NULL::text"} AS "pausedFrom"`;

// The steps one assignment covers (alias a, on guide g): the whole guide, or
// only the sections it names. One row per step id.
const ASSIGNED_STEPS = `
  LATERAL (
    SELECT DISTINCT ch->>'id' AS check_id
    FROM ${sectionsOf("g")} s
    CROSS JOIN LATERAL ${checksOf("s")} ch
    WHERE ch->>'id' IS NOT NULL
      AND (a.section_ids IS NULL OR jsonb_typeof(a.section_ids) <> 'array' OR a.section_ids ? (s->>'id'))
  )`;

// Of those steps (st), the ones the assignee's own latest result (c, with the
// bug filed from it as b) settles: passed, or an issue whose bug isn't fixed
// yet. An issue whose bug has since been fixed needs a retest.
const FINISHED_STEP = `c.status = 'done' OR (c.status = 'issue' AND (b.id IS NULL OR b.status::text NOT IN ${FIXED_BUG}))`;

// Testing guides assigned to the person ($1). Its own shape (an aggregate over
// the guide's steps), but the same columns in the same order as columns().
//
// The steps given to them are the whole guide, or only the sections named in
// their assignment (as on the dashboard's "Your testing guides"). A step is
// finished once THEIR latest result is on it: passed, or an issue raised whose
// bug isn't fixed yet. An issue whose bug has since been fixed needs a retest,
// so the guide is back to open until they test that step again.
const GUIDES_ASSIGNED = `
  SELECT 'assigned'::text AS side, 'guide'::text AS kind,
    (CASE WHEN gp.finished >= gp.total THEN 'done' ELSE 'open' END)::text AS state,
    gp.id AS id, NULL::int AS number, gp.title AS title,
    (CASE
       WHEN gp.finished >= gp.total THEN 'done'
       WHEN gp.retest > 0 THEN 'retest'
       WHEN gp.marked = 0 THEN 'not_started'
       ELSE 'in_progress'
     END)::text AS status,
    gp.project_id AS "projectId", gp.project_name::text AS "projectName",
    gp.assigned_at AS "createdAt", COALESCE(gp.last_mark_at, gp.assigned_at) AS "touchedAt",
    gp.finished AS "stepsDone", gp.total AS "stepsTotal", gp.due_date AS "dueDate",
    NULL::int AS "testersDone", NULL::int AS "testersTotal", NULL::text AS "pausedFrom"
  FROM (
    SELECT g.id, g.title, g.project_id, p.name AS project_name,
      a.created_at AS assigned_at, a.due_date::text AS due_date,
      count(st.check_id)::int AS total,
      count(c.check_id)::int AS marked,
      count(c.check_id) FILTER (WHERE ${FINISHED_STEP})::int AS finished,
      count(c.check_id) FILTER (WHERE c.status = 'issue' AND b.status::text IN ${FIXED_BUG})::int AS retest,
      max(c.updated_at) AS last_mark_at
    FROM test_guide_assignees a
    JOIN test_guides g ON g.id = a.guide_id AND g.deleted_at IS NULL AND g.status = 'published'
    JOIN projects p ON p.id = g.project_id
    LEFT JOIN ${ASSIGNED_STEPS} st ON true
    LEFT JOIN test_guide_checks c ON c.guide_id = g.id AND c.check_id = st.check_id AND c.user_id = $1
    LEFT JOIN bugs b ON b.id = c.bug_id AND b.deleted_at IS NULL
    WHERE a.user_id = $1 AND ${PROJECT_VISIBLE}
    GROUP BY g.id, g.title, g.project_id, p.name, a.created_at, a.due_date
  ) gp`;

// Testing guides the person ($1) wrote, once they've asked someone to test
// them: how many of those testers have finished their steps (by the rule
// above, from each tester's own results). Done when all of them have; waiting
// on the author when the code changed since the guide was written (the guides
// list's "Code changed" badge), since the steps may no longer match the app.
// The due date shown is the nearest among the testers still going.
const GUIDES_CREATED = `
  SELECT 'reported'::text AS side, 'guide'::text AS kind,
    (CASE
       WHEN gc.needs_update THEN 'waiting'
       WHEN gc.testers_done >= gc.testers THEN 'done'
       ELSE 'open'
     END)::text AS state,
    gc.id AS id, NULL::int AS number, gc.title AS title,
    (CASE
       WHEN gc.needs_update THEN 'needs_update'
       WHEN gc.testers_done >= gc.testers THEN 'done'
       WHEN gc.marked = 0 THEN 'not_started'
       ELSE 'testing'
     END)::text AS status,
    gc.project_id AS "projectId", gc.project_name::text AS "projectName",
    gc.created_at AS "createdAt", COALESCE(gc.last_mark_at, gc.published_at, gc.created_at) AS "touchedAt",
    NULL::int AS "stepsDone", NULL::int AS "stepsTotal", gc.next_due AS "dueDate",
    gc.testers_done AS "testersDone", gc.testers AS "testersTotal", NULL::text AS "pausedFrom"
  FROM (
    SELECT t.id, t.title, t.project_id, t.project_name, t.created_at, t.published_at, t.needs_update,
      count(*)::int AS testers,
      count(*) FILTER (WHERE t.finished >= t.total)::int AS testers_done,
      sum(t.marked)::int AS marked,
      (min(t.due_date) FILTER (WHERE t.finished < t.total))::text AS next_due,
      max(t.last_mark_at) AS last_mark_at
    FROM (
      -- One row per tester asked.
      SELECT g.id, g.title, g.project_id, p.name AS project_name, g.created_at, g.published_at,
        ${needsUpdate("g")} AS needs_update,
        a.due_date,
        count(st.check_id)::int AS total,
        count(c.check_id)::int AS marked,
        count(c.check_id) FILTER (WHERE ${FINISHED_STEP})::int AS finished,
        max(c.updated_at) AS last_mark_at
      FROM test_guides g
      JOIN projects p ON p.id = g.project_id
      JOIN test_guide_assignees a ON a.guide_id = g.id
      LEFT JOIN ${ASSIGNED_STEPS} st ON true
      LEFT JOIN test_guide_checks c ON c.guide_id = g.id AND c.check_id = st.check_id AND c.user_id = a.user_id
      LEFT JOIN bugs b ON b.id = c.bug_id AND b.deleted_at IS NULL
      WHERE g.created_by_id = $1 AND g.deleted_at IS NULL AND g.status = 'published' AND ${PROJECT_VISIBLE}
      GROUP BY g.id, g.title, g.project_id, p.name, g.created_at, g.published_at, g.drift, a.user_id, a.due_date
    ) t
    GROUP BY t.id, t.title, t.project_id, t.project_name, t.created_at, t.published_at, t.needs_update
  ) gc`;

// Bug statuses: Open, In Progress, Reopened still need work (as in BugRepository). Paused
// is on hold: not work to do now and not finished, so it has its own state ('paused')
// rather than counting as open or done.
const BUG_OPEN = `b.status IN ('Open', 'In Progress', 'Reopened')`;
const BUG_PAUSED = `b.status = 'Paused'`;
// Feature requests: new → in_progress still need work (as in FeatureRequestRepository);
// a paused one is on hold, likewise its own state.
const FR_OPEN = `fr.status IN ('new', 'under_review', 'planned', 'in_progress')`;
const FR_PAUSED = `fr.status = 'paused'`;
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
          state: `CASE WHEN f.status IN ('resolved', 'closed') THEN 'done' WHEN f.status = 'paused' THEN 'paused' ELSE 'open' END`,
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
          state: `CASE WHEN ${BUG_OPEN} THEN 'open' WHEN ${BUG_PAUSED} THEN 'paused' ELSE 'done' END`,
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
          state: `CASE WHEN ${BUG_OPEN} THEN 'open' WHEN ${BUG_PAUSED} THEN 'paused' WHEN b.status = 'Fixed' THEN 'waiting' ELSE 'done' END`,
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
          state: `CASE WHEN ${FR_OPEN} THEN 'open' WHEN ${FR_PAUSED} THEN 'paused' ELSE 'done' END`,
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
          state: `CASE WHEN ${FR_OPEN} THEN 'open' WHEN ${FR_PAUSED} THEN 'paused' WHEN fr.status = 'ready_for_review' THEN 'waiting' ELSE 'done' END`,
        })}
          FROM feature_requests fr
          JOIN projects p ON p.id = fr.project_id
         WHERE fr.submitted_by_id = $1 AND fr.deleted_at IS NULL AND ${PROJECT_VISIBLE}`,
      },
      { side: "assigned", kind: "guide", sql: GUIDES_ASSIGNED },
      { side: "reported", kind: "guide", sql: GUIDES_CREATED }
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
  // what waits on the person comes first, then open work, then what is on hold,
  // then the finished.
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
        ORDER BY CASE state WHEN 'waiting' THEN 0 WHEN 'open' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, "touchedAt" DESC, id
        LIMIT $5 OFFSET $6`,
      params
    );
    return { rows: rows.map(({ total: _total, ...row }) => row), total: rows[0]?.total ?? 0 };
  }
}
