// modules/dashboard/repositories/dashboard.repository.js
// Aggregate analytics, scoped to the requesting user's projects (owner_id),
// optionally narrowed to one project.
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");

// Counting testing-guide steps (shared with the projects list).
const {
  sectionsOf,
  checksOf,
  needsUpdate,
  FIXED_BUG,
} = require("../../testGuide/repositories/guideStepSql");

class DashboardRepository {
  static Instance = new DashboardRepository();

  constructor() {
    this.ds = AppDataSource;
  }

  // Returns [whereSql, params] applying owner scope (+ optional project filter).
  scope(organizationId, projectId, alias = "p") {
    const params = [organizationId];
    let sql = `${alias}.organization_id = $1 AND ${alias}.deleted_at IS NULL`;
    if (projectId) {
      params.push(projectId);
      sql += ` AND ${alias}.id = $${params.length}`;
    }
    return [sql, params];
  }

  // ── Per-user scoping (role 'user') ──────────────────────────────────────────
  // A plain user's dashboard covers only what relates to them:
  //  - projects they're a member of, or have a case assignment in
  //  - cases assigned to them — or ALL cases of projects they lead
  // Each helper appends $n params and returns a SQL fragment.

  // Project (alias p) is visible to the user: member OR has an assignment in it.
  userProjectScope(params, userId, alias = "p") {
    params.push(userId);
    const u = `$${params.length}`;
    return `(
      EXISTS (SELECT 1 FROM project_members upm WHERE upm.project_id = ${alias}.id AND upm.user_id = ${u})
      OR EXISTS (
        SELECT 1 FROM test_suites uvs
        JOIN test_cases uvc ON uvc.suite_id = uvs.id AND uvc.deleted_at IS NULL
        JOIN test_case_assignees uvt ON uvt.test_case_id = uvc.id
        WHERE uvs.project_id = ${alias}.id AND uvs.deleted_at IS NULL AND uvt.user_id = ${u}
      )
    )`;
  }

  // Case (alias tc, inside project alias p) counts for the user: assigned to
  // them, or anything inside a project they lead.
  userCaseScope(params, userId, caseAlias = "tc", projectAlias = "p") {
    params.push(userId);
    const u = `$${params.length}`;
    return `(
      EXISTS (SELECT 1 FROM test_case_assignees uta WHERE uta.test_case_id = ${caseAlias}.id AND uta.user_id = ${u})
      OR EXISTS (SELECT 1 FROM project_members ulm WHERE ulm.project_id = ${projectAlias}.id AND ulm.user_id = ${u} AND ulm.role = 'team_lead')
    )`;
  }

  // A guide (alias g, inside project alias p) the user may see: published, or
  // a draft they wrote, or any draft in a project they lead.
  userGuideScope(params, userId, guideAlias = "g", projectAlias = "p") {
    params.push(userId);
    const u = `$${params.length}`;
    return `(
      ${guideAlias}.status = 'published'
      OR ${guideAlias}.created_by_id = ${u}
      OR EXISTS (SELECT 1 FROM project_members glm WHERE glm.project_id = ${projectAlias}.id AND glm.user_id = ${u} AND glm.role = 'team_lead')
    )`;
  }

  async totals(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const projScope = userId ? ` AND ${this.userProjectScope(params, userId)}` : "";
    const [projects] = await this.ds.query(
      `SELECT count(*)::int n FROM projects p WHERE ${pScope}${projScope}`,
      params
    );
    const [suites] = await this.ds.query(
      `SELECT count(*)::int n FROM test_suites ts
       JOIN projects p ON ts.project_id = p.id
       WHERE ${pScope}${projScope} AND ts.deleted_at IS NULL`,
      params
    );

    const caseParams = [...params.slice(0, projectId ? 2 : 1)];
    const caseScope = userId ? ` AND ${this.userCaseScope(caseParams, userId)}` : "";
    const [cases] = await this.ds.query(
      `SELECT count(*)::int n FROM test_cases tc
       JOIN test_suites ts ON tc.suite_id = ts.id
       JOIN projects p ON ts.project_id = p.id
       WHERE ${pScope} AND ts.deleted_at IS NULL AND tc.deleted_at IS NULL${caseScope}`,
      caseParams
    );
    const [runs] = await this.ds.query(
      `SELECT count(*)::int n FROM test_runs r
       JOIN projects p ON r.project_id = p.id
       WHERE ${pScope}${projScope}`,
      params
    );
    return {
      projects: projects.n,
      suites: suites.n,
      cases: cases.n,
      runs: runs.n,
    };
  }

  async caseDistribution(organizationId, projectId, column, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const caseScope = userId ? ` AND ${this.userCaseScope(params, userId)}` : "";
    return this.ds.query(
      `SELECT tc.${column} AS key, count(*)::int AS count FROM test_cases tc
       JOIN test_suites ts ON tc.suite_id = ts.id
       JOIN projects p ON ts.project_id = p.id
       WHERE ${pScope} AND ts.deleted_at IS NULL AND tc.deleted_at IS NULL${caseScope}
       GROUP BY tc.${column} ORDER BY count DESC`,
      params
    );
  }

  async resultBreakdown(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    // For a plain user: results on cases assigned to them, or in projects they lead.
    const caseScope = userId
      ? ` AND ${this.userCaseScope(params, userId, "tc")}`
      : "";
    const caseJoin = userId ? `JOIN test_cases tc ON res.test_case_id = tc.id` : "";
    const rows = await this.ds.query(
      `SELECT COALESCE(res.status::text, 'pending') AS key, count(*)::int AS count
       FROM test_run_results res
       JOIN test_runs r ON res.run_id = r.id
       JOIN projects p ON r.project_id = p.id
       ${caseJoin}
       WHERE ${pScope}${caseScope}
         AND EXISTS (SELECT 1 FROM test_cases live_tc
                     WHERE live_tc.id = res.test_case_id AND live_tc.deleted_at IS NULL)
       GROUP BY COALESCE(res.status::text, 'pending')`,
      params
    );
    const base = { pass: 0, fail: 0, blocked: 0, skipped: 0, pending: 0, total: 0 };
    for (const row of rows) {
      base[row.key] = row.count;
      base.total += row.count;
    }
    return base;
  }

  async projectsBreakdown(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const projScope = userId ? ` AND ${this.userProjectScope(params, userId)}` : "";
    const caseScope = userId ? ` AND ${this.userCaseScope(params, userId)}` : "";
    const guideScope = userId ? ` AND ${this.userGuideScope(params, userId, "gg")}` : "";
    return this.ds.query(
      `SELECT p.id, p.name,
        count(DISTINCT ts.id)::int AS "suiteCount",
        count(DISTINCT tc.id)::int AS "caseCount",
        (SELECT count(*)::int FROM test_guides gg
          WHERE gg.project_id = p.id AND gg.deleted_at IS NULL${guideScope}) AS "guideCount"
       FROM projects p
       LEFT JOIN test_suites ts ON ts.project_id = p.id AND ts.deleted_at IS NULL
       LEFT JOIN test_cases tc ON tc.suite_id = ts.id AND tc.deleted_at IS NULL${caseScope}
       WHERE ${pScope}${projScope}
       GROUP BY p.id, p.name
       ORDER BY p.name`,
      params
    );
  }

  async suitesBreakdown(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const projScope = userId ? ` AND ${this.userProjectScope(params, userId)}` : "";
    const caseScope = userId ? ` AND ${this.userCaseScope(params, userId)}` : "";
    // Use LATERAL to get only the latest result per test case so counts reflect
    // current state, not an inflated aggregate across multiple runs.
    return this.ds.query(
      `SELECT ts.id, ts.name, ts.project_id AS "projectId",
        count(DISTINCT tc.id)::int AS "caseCount",
        count(*) FILTER (WHERE latest.status = 'pass')::int AS pass,
        count(*) FILTER (WHERE latest.status = 'fail')::int AS fail,
        count(*) FILTER (WHERE latest.status = 'blocked')::int AS blocked,
        count(*) FILTER (WHERE latest.status = 'skipped')::int AS skipped,
        count(*) FILTER (WHERE latest.run_id IS NOT NULL AND latest.status IS NULL)::int AS pending
       FROM test_suites ts
       JOIN projects p ON ts.project_id = p.id
       LEFT JOIN test_cases tc ON tc.suite_id = ts.id AND tc.deleted_at IS NULL${caseScope}
       LEFT JOIN LATERAL (
         SELECT run_id, status
         FROM test_run_results
         WHERE test_case_id = tc.id
         ORDER BY executed_at DESC NULLS LAST, id DESC
         LIMIT 1
       ) latest ON true
       WHERE ${pScope}${projScope} AND ts.deleted_at IS NULL
       GROUP BY ts.id, ts.name, ts.project_id
       ORDER BY ts.project_id, ts.name`,
      params
    );
  }

  // Testers ranked by what passed: run results they recorded plus guide steps
  // they ticked (Done counts as a pass, an issue as a failure).
  async topPerformers(organizationId, projectId, limit = 8) {
    const [pScope, params] = this.scope(organizationId, projectId);
    params.push(limit);
    return this.ds.query(
      `WITH work AS (
         SELECT res.executed_by_id AS user_id, 'run' AS kind,
                res.status = 'pass' AS passed, res.status = 'fail' AS failed
         FROM test_run_results res
         JOIN test_runs r ON res.run_id = r.id
         JOIN projects p ON r.project_id = p.id
         WHERE ${pScope} AND res.executed_by_id IS NOT NULL AND res.status IS NOT NULL
         UNION ALL
         SELECT c.user_id, 'guide' AS kind, c.status = 'done' AS passed, c.status = 'issue' AS failed
         FROM test_guide_checks c
         JOIN test_guides g ON g.id = c.guide_id AND g.deleted_at IS NULL
         JOIN projects p ON g.project_id = p.id
         WHERE ${pScope}
       )
       SELECT u.id,
        u.first_name AS "firstName",
        u.last_name AS "lastName",
        count(*)::int AS total,
        count(*) FILTER (WHERE w.kind = 'run')::int AS "runResults",
        count(*) FILTER (WHERE w.kind = 'guide')::int AS "guideSteps",
        count(*) FILTER (WHERE w.passed)::int AS passes,
        count(*) FILTER (WHERE w.failed)::int AS failures,
        ROUND(
          CASE WHEN count(*) > 0
            THEN count(*) FILTER (WHERE w.passed)::numeric / count(*)::numeric * 100
            ELSE 0
          END, 1
        )::float AS "passRate"
       FROM work w
       JOIN users u ON w.user_id = u.id
       GROUP BY u.id, u.first_name, u.last_name
       ORDER BY passes DESC, "passRate" DESC
       LIMIT $${params.length}`,
      params
    );
  }

  // How many guides there are, published and in draft, and how many published
  // ones the code has moved on from.
  async guideTotals(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const visible = userId
      ? ` AND ${this.userProjectScope(params, userId)} AND ${this.userGuideScope(params, userId)}`
      : "";
    const [row] = await this.ds.query(
      `SELECT count(*)::int AS total,
        count(*) FILTER (WHERE g.status = 'published')::int AS published,
        count(*) FILTER (WHERE g.status = 'draft')::int AS drafts,
        count(*) FILTER (WHERE g.status = 'published' AND ${needsUpdate("g")})::int AS "needsUpdate"
       FROM test_guides g
       JOIN projects p ON g.project_id = p.id
       WHERE ${pScope} AND g.deleted_at IS NULL${visible}`,
      params
    );
    return row;
  }

  // Every published guide with where its steps stand. A step's state is its
  // LATEST mark from anyone (as in release readiness): Done = passed; an issue
  // = failing, or "retest" once the bug filed from it is fixed; no mark =
  // untested (worked out by the caller). Only steps still in the guide count.
  async guideProgress(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const projScope = userId ? ` AND ${this.userProjectScope(params, userId)}` : "";
    return this.ds.query(
      `WITH guides AS (
         SELECT g.id, g.title, g.feature, g.project_id, p.name AS project_name,
                g.content, g.drift, g.published_at
         FROM test_guides g
         JOIN projects p ON g.project_id = p.id
         WHERE ${pScope}${projScope} AND g.deleted_at IS NULL AND g.status = 'published'
       ),
       steps AS (
         SELECT DISTINCT gd.id AS guide_id, ch->>'id' AS check_id
         FROM guides gd
         CROSS JOIN LATERAL ${sectionsOf("gd")} s
         CROSS JOIN LATERAL ${checksOf("s")} ch
         WHERE ch->>'id' IS NOT NULL
       ),
       latest AS (
         SELECT DISTINCT ON (c.guide_id, c.check_id) c.guide_id, c.check_id, c.status, c.bug_id
         FROM test_guide_checks c
         JOIN steps st ON st.guide_id = c.guide_id AND st.check_id = c.check_id
         ORDER BY c.guide_id, c.check_id, c.updated_at DESC
       ),
       tally AS (
         SELECT st.guide_id,
           count(*)::int AS checks,
           count(l.check_id) FILTER (WHERE l.status = 'done')::int AS passed,
           count(l.check_id) FILTER (WHERE l.status = 'issue' AND (b.id IS NULL OR b.status::text NOT IN ${FIXED_BUG}))::int AS failing,
           count(l.check_id) FILTER (WHERE l.status = 'issue' AND b.status::text IN ${FIXED_BUG})::int AS retest
         FROM steps st
         LEFT JOIN latest l ON l.guide_id = st.guide_id AND l.check_id = st.check_id
         LEFT JOIN bugs b ON b.id = l.bug_id AND b.deleted_at IS NULL
         GROUP BY st.guide_id
       )
       SELECT gd.id, gd.title, gd.feature,
         gd.project_id AS "projectId", gd.project_name AS "projectName",
         COALESCE(t.checks, 0) AS checks,
         COALESCE(t.passed, 0) AS passed,
         COALESCE(t.failing, 0) AS failing,
         COALESCE(t.retest, 0) AS retest,
         (SELECT count(DISTINCT c.user_id)::int FROM test_guide_checks c WHERE c.guide_id = gd.id) AS testers,
         (SELECT count(*)::int FROM test_guide_assignees a WHERE a.guide_id = gd.id) AS assignees,
         (SELECT max(c.updated_at) FROM test_guide_checks c WHERE c.guide_id = gd.id) AS "lastActivityAt",
         ${needsUpdate("gd")} AS "needsUpdate",
         gd.published_at AS "publishedAt"
       FROM guides gd
       LEFT JOIN tally t ON t.guide_id = gd.id`,
      params
    );
  }

  // People who ticked guide steps in scope (for "N testers").
  async guideTesterCount(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const projScope = userId ? ` AND ${this.userProjectScope(params, userId)}` : "";
    const [row] = await this.ds.query(
      `SELECT count(DISTINCT c.user_id)::int AS n
       FROM test_guide_checks c
       JOIN test_guides g ON g.id = c.guide_id AND g.deleted_at IS NULL AND g.status = 'published'
       JOIN projects p ON g.project_id = p.id
       WHERE ${pScope}${projScope}`,
      params
    );
    return row.n;
  }

  // The published guides this user was asked to test, with how far they've got
  // through the steps they were given (the whole guide or some sections).
  async myGuides(organizationId, projectId, userId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    params.push(userId);
    const u = `$${params.length}`;
    return this.ds.query(
      `WITH mine AS (
         SELECT g.id, g.title, g.project_id, p.name AS project_name, g.content,
                a.section_ids, a.due_date
         FROM test_guide_assignees a
         JOIN test_guides g ON g.id = a.guide_id AND g.deleted_at IS NULL AND g.status = 'published'
         JOIN projects p ON g.project_id = p.id
         WHERE ${pScope} AND a.user_id = ${u}
       ),
       given AS (
         SELECT DISTINCT m.id AS guide_id, ch->>'id' AS check_id
         FROM mine m
         CROSS JOIN LATERAL ${sectionsOf("m")} s
         CROSS JOIN LATERAL ${checksOf("s")} ch
         WHERE ch->>'id' IS NOT NULL
           AND (m.section_ids IS NULL OR jsonb_typeof(m.section_ids) <> 'array' OR m.section_ids ? (s->>'id'))
       )
       SELECT m.id, m.title, m.project_id AS "projectId", m.project_name AS "projectName",
         m.due_date::text AS "dueDate",
         (m.section_ids IS NOT NULL AND jsonb_typeof(m.section_ids) = 'array') AS "someSections",
         count(gv.check_id)::int AS total,
         count(c.check_id) FILTER (WHERE c.status = 'done')::int AS done,
         count(c.check_id) FILTER (WHERE c.status = 'issue')::int AS issues
       FROM mine m
       LEFT JOIN given gv ON gv.guide_id = m.id
       LEFT JOIN test_guide_checks c ON c.guide_id = gv.guide_id AND c.check_id = gv.check_id AND c.user_id = ${u}
       GROUP BY m.id, m.title, m.project_id, m.project_name, m.due_date, m.section_ids
       ORDER BY m.due_date ASC NULLS LAST, m.title`,
      params
    );
  }

  // Feature requests per status, and per project+status (so the dashboard can show
  // which project each one belongs to) — admin-only dashboard card.
  async featureRequestBreakdown(organizationId, projectId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const rows = await this.ds.query(
      `SELECT p.id AS "projectId", p.name AS "projectName", fr.status AS key, count(*)::int AS count
       FROM feature_requests fr
       JOIN projects p ON fr.project_id = p.id
       WHERE ${pScope} AND fr.deleted_at IS NULL
       GROUP BY p.id, p.name, fr.status
       ORDER BY p.name, count DESC`,
      params
    );
    return rows;
  }

  // Bugs per status, and per project+status — admin-only dashboard card.
  async bugBreakdown(organizationId, projectId) {
    const [pScope, params] = this.scope(organizationId, projectId);
    const rows = await this.ds.query(
      `SELECT p.id AS "projectId", p.name AS "projectName", b.status AS key, count(*)::int AS count
       FROM bugs b
       JOIN projects p ON b.project_id = p.id
       WHERE ${pScope} AND b.deleted_at IS NULL
       GROUP BY p.id, p.name, b.status
       ORDER BY p.name, count DESC`,
      params
    );
    return rows;
  }

  // Filterable, paginated recent-runs feed for the dashboard card.
  // Count only runs on page 1, matching the shared pagination convention.
  // assigneeId set => the per-run result counts (the progress bar) cover ONLY the
  // cases assigned to that user, so e.g. 10/10 of their own cases reads as 100%.
  async recentRuns(
    organizationId,
    { projectId, suiteId, status, assigneeId, page = 1, limit = 10 } = {}
  ) {
    const [pScope, scopeParams] = this.scope(organizationId, projectId);

    // Run-level filters — referenced by both the data and count queries (same indices).
    const filterParams = [...scopeParams];
    let runFilters = "";
    // Plain users only see runs in projects visible to them (member or assigned).
    if (assigneeId) {
      runFilters += ` AND ${this.userProjectScope(filterParams, assigneeId)}`;
    }
    if (suiteId) {
      filterParams.push(suiteId);
      runFilters += ` AND r.suite_id = $${filterParams.length}`;
    }
    if (status) {
      filterParams.push(status);
      runFilters += ` AND r.status = $${filterParams.length}`;
    }

    // Results whose test case was deleted can't be executed or labelled any
    // more, so they're excluded here too — otherwise a run's totals here would
    // disagree with the run detail page (see TestRunResultRepository.LIVE_CASE).
    // In the JOIN, not the WHERE, so a run with no live results still lists.
    const liveCaseJoin = ` AND EXISTS (SELECT 1 FROM test_cases live_tc WHERE live_tc.id = res.test_case_id AND live_tc.deleted_at IS NULL)`;

    // Optional assignee scope for the counts — applied in the results JOIN so
    // unassigned results become NULL and fall out of the aggregates.
    const dataParams = [...filterParams];
    let assigneeJoin = "";
    if (assigneeId) {
      dataParams.push(assigneeId);
      assigneeJoin = ` AND EXISTS (SELECT 1 FROM test_case_assignees tca WHERE tca.test_case_id = res.test_case_id AND tca.user_id = $${dataParams.length})`;
    }

    const limitIdx = dataParams.push(limit);
    const offsetIdx = dataParams.push(getOffset(page, limit));

    const data = await this.ds.query(
      `SELECT r.id, r.name, r.status, r.created_at AS "createdAt",
        r.project_id AS "projectId", p.name AS "projectName",
        r.suite_id AS "suiteId", ts.name AS "suiteName",
        trim(concat(u.first_name, ' ', u.last_name)) AS "createdByName",
        count(res.id)::int AS total,
        count(*) FILTER (WHERE res.status = 'pass')::int AS pass,
        count(*) FILTER (WHERE res.status = 'fail')::int AS fail,
        count(*) FILTER (WHERE res.status = 'blocked')::int AS blocked,
        count(*) FILTER (WHERE res.status = 'skipped')::int AS skipped,
        (
          SELECT array_agg(name ORDER BY name)
          FROM (
            SELECT DISTINCT trim(concat(ut.first_name, ' ', ut.last_name)) AS name
            FROM test_run_results res2
            JOIN users ut ON res2.executed_by_id = ut.id
            WHERE res2.run_id = r.id AND res2.status IS NOT NULL
          ) tnames
        ) AS testers
       FROM test_runs r
       JOIN projects p ON r.project_id = p.id
       LEFT JOIN test_suites ts ON ts.id = r.suite_id
       LEFT JOIN users u ON r.created_by_id = u.id
       LEFT JOIN test_run_results res ON res.run_id = r.id${liveCaseJoin}${assigneeJoin}
       WHERE ${pScope}${runFilters}
       GROUP BY r.id, p.name, ts.name, u.first_name, u.last_name
       ORDER BY r.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      dataParams
    );

    let total = 0;
    if (page === 1) {
      const [row] = await this.ds.query(
        `SELECT count(*)::int n FROM test_runs r
         JOIN projects p ON r.project_id = p.id
         WHERE ${pScope}${runFilters}`,
        filterParams
      );
      total = row.n;
    }

    return { data, meta: buildMeta(page, limit, total, data.length) };
  }
}

module.exports = { DashboardRepository };
