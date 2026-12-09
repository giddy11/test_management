// modules/testGuide/repositories/testGuide.repository.ts
// Data access for testing guides and testers' ticks. Every list is paginated;
// every WHERE leads with an indexed column (project_id / guide_id / the PK).
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import { TestGuide, TestGuideCheck } from "../entities/testGuide.entity";
import type { TestGuide as TestGuideFields, TestGuideCheckStatus, TestGuideStatus } from "../entities/testGuide.entity";

const { getOffset } = require("../../../shared/pagination/paginate");

export interface GuideRow {
  id: string;
  projectId: string;
  title: string;
  feature: string | null;
  status: TestGuideStatus;
  content: object;
  source: object | null;
  drift: GuideDrift | null;
  // From source: the commit and repository a generated guide was written from.
  sourceCommit: string | null;
  sourceRepository: string | null;
  checkCount: number;
  createdById: string;
  createdByName: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// What a person was asked to test: the whole guide (sectionIds null) or some sections.
export interface MyAssignmentRow {
  sectionIds: string[] | null;
  dueDate: string | null; // YYYY-MM-DD
}

export type GuideListRow = Omit<GuideRow, "content" | "source"> & {
  assigneeCount: number;
  // Set when the caller is one of the guide's testers.
  myAssignment: MyAssignmentRow | null;
};

export interface AssigneeRow {
  userId: string;
  name: string;
  sectionIds: string[] | null;
  dueDate: string | null;
}

export interface NewAssignee {
  userId: string;
  sectionIds: string[] | null;
  dueDate: string | null;
}

export interface MarkRow {
  guideId: string;
  userId: string;
  checkId: string;
  status: TestGuideCheckStatus;
}

export interface CheckRow {
  checkId: string;
  status: TestGuideCheckStatus;
  note: string | null;
  bugId: string | null;
  featureRequestId: string | null;
  updatedAt: Date;
}

export interface ProgressRow extends CheckRow {
  userId: string;
  userName: string;
}

export interface NewGuide {
  projectId: string;
  title: string;
  feature: string | null;
  content: object;
  source: object | null;
  checkCount: number;
  createdById: string;
}

// The last check for code changes since the guide was written (see
// TestGuideService.reportDrift).
export interface GuideDrift {
  checkedAt: string;
  baseCommit: string | null; // the commit the guide was written from
  headCommit: string; // the commit that was checked
  branch: string | null;
  changedFiles: string[]; // changed files the guide was written from or points at
  affectedChecks: string[]; // check ids whose code references changed
}

export interface GuidePatch {
  title?: string;
  feature?: string | null;
  content?: object;
  source?: object | null;
  drift?: GuideDrift | null;
  checkCount?: number;
  status?: TestGuideStatus;
  publishedAt?: Date | null;
  updatedById: string;
}

const LIST_COLUMNS = `
  g."id", g."project_id" AS "projectId", g."title", g."feature", g."status",
  g."check_count" AS "checkCount", g."created_by_id" AS "createdById",
  TRIM(CONCAT(u."first_name", ' ', u."last_name")) AS "createdByName",
  g."published_at" AS "publishedAt", g."created_at" AS "createdAt", g."updated_at" AS "updatedAt",
  g."drift", g."source"->>'commitHash' AS "sourceCommit", g."source"->>'repository' AS "sourceRepository"`;

export class TestGuideRepository {
  static Instance = new TestGuideRepository();

  private get guides() {
    return AppDataSource.getRepository(TestGuide);
  }

  private get checks() {
    return AppDataSource.getRepository(TestGuideCheck);
  }

  async findById(id: string): Promise<GuideRow | null> {
    const rows = await AppDataSource.query(
      `SELECT ${LIST_COLUMNS}, g."content", g."source"
         FROM "test_guides" g
         LEFT JOIN "users" u ON u."id" = g."created_by_id"
        WHERE g."id" = $1 AND g."deleted_at" IS NULL`,
      [id]
    );
    return rows[0] ?? null;
  }

  // Published guides, plus drafts when `includeDraftsFor` says whose:
  // "all" for the project's managers, a user id for everyone else (their own).
  // `viewerId` is the caller: it fills in myAssignment, and assignedToMe keeps
  // only the guides they were asked to test.
  async list(params: {
    projectId: string;
    status?: TestGuideStatus;
    includeDraftsFor: "all" | string;
    viewerId: string;
    assignedToMe?: boolean;
    page: number;
    limit: number;
  }): Promise<{ rows: GuideListRow[]; total: number }> {
    const args: unknown[] = [params.projectId];
    let filter = `g."project_id" = $1 AND g."deleted_at" IS NULL`;
    if (params.status) {
      args.push(params.status);
      filter += ` AND g."status" = $${args.length}`;
    }
    if (params.includeDraftsFor !== "all") {
      args.push(params.includeDraftsFor);
      filter += ` AND (g."status" = 'published' OR g."created_by_id" = $${args.length})`;
    }
    // The viewer is a parameter only where the SQL uses it: Postgres refuses a
    // parameter that nothing references.
    const withViewer = [...args, params.viewerId];
    const viewer = `$${withViewer.length}`;
    if (params.assignedToMe) {
      filter += ` AND EXISTS (SELECT 1 FROM "test_guide_assignees" m WHERE m."guide_id" = g."id" AND m."user_id" = ${viewer})`;
    }
    const countArgs = params.assignedToMe ? withViewer : args;
    const [rows, count] = await Promise.all([
      AppDataSource.query(
        `SELECT ${LIST_COLUMNS},
                (SELECT COUNT(*)::int FROM "test_guide_assignees" n WHERE n."guide_id" = g."id") AS "assigneeCount",
                (SELECT json_build_object('sectionIds', a."section_ids", 'dueDate', a."due_date"::text)
                   FROM "test_guide_assignees" a WHERE a."guide_id" = g."id" AND a."user_id" = ${viewer}) AS "myAssignment"
           FROM "test_guides" g
           LEFT JOIN "users" u ON u."id" = g."created_by_id"
          WHERE ${filter}
          ORDER BY g."created_at" DESC
          LIMIT $${withViewer.length + 1} OFFSET $${withViewer.length + 2}`,
        [...withViewer, params.limit, getOffset(params.page, params.limit)]
      ),
      AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "test_guides" g WHERE ${filter}`, countArgs),
    ]);
    return { rows, total: Number(count[0]?.n ?? 0) };
  }

  async create(data: NewGuide): Promise<string> {
    const saved = await this.guides.save(this.guides.create({ ...data, status: "draft" }));
    return saved.id;
  }

  async update(id: string, patch: GuidePatch): Promise<void> {
    const fields = patch as Partial<TestGuideFields>;
    await this.guides.update({ id }, fields);
  }

  async softDelete(id: string): Promise<void> {
    await this.guides.softDelete({ id });
  }

  // Which of these guides are in the project (and not deleted).
  findInProject(
    projectId: string,
    ids: string[]
  ): Promise<{ id: string; title: string; status: TestGuideStatus; createdById: string }[]> {
    return AppDataSource.query(
      `SELECT "id", "title", "status", "created_by_id" AS "createdById"
         FROM "test_guides"
        WHERE "project_id" = $1 AND "id" = ANY($2::uuid[]) AND "deleted_at" IS NULL`,
      [projectId, ids]
    );
  }

  async softDeleteMany(ids: string[]): Promise<void> {
    await AppDataSource.query(`UPDATE "test_guides" SET "deleted_at" = now() WHERE "id" = ANY($1::uuid[])`, [ids]);
  }

  // Publishes these guides (or moves them back to draft), as setStatus does one
  // at a time. Returns the ids that actually changed.
  async setStatusMany(ids: string[], status: TestGuideStatus, actorId: string): Promise<string[]> {
    // TypeORM answers an UPDATE with [rows, rowCount].
    const [rows]: [{ id: string }[], number] = await AppDataSource.query(
      `UPDATE "test_guides"
          SET "status" = $2::varchar,
              "published_at" = CASE WHEN $2::varchar = 'published' THEN now() ELSE NULL END,
              "updated_by_id" = $3, "updated_at" = now()
        WHERE "id" = ANY($1::uuid[]) AND "status" <> $2::varchar AND "deleted_at" IS NULL
        RETURNING "id"`,
      [ids, status, actorId]
    );
    return rows.map((r) => r.id);
  }

  // One person's ticks on one guide. Bounded by the guide's check count.
  findChecksForUser(guideId: string, userId: string): Promise<CheckRow[]> {
    return AppDataSource.query(
      `SELECT "check_id" AS "checkId", "status", "note", "bug_id" AS "bugId",
              "feature_request_id" AS "featureRequestId", "updated_at" AS "updatedAt"
         FROM "test_guide_checks"
        WHERE "guide_id" = $1 AND "user_id" = $2
        LIMIT 2000`,
      [guideId, userId]
    );
  }

  async upsertCheck(row: {
    guideId: string;
    userId: string;
    checkId: string;
    status: TestGuideCheckStatus;
    note: string | null;
  }): Promise<CheckRow> {
    const rows = await AppDataSource.query(
      `INSERT INTO "test_guide_checks" ("guide_id", "user_id", "check_id", "status", "note", "updated_at")
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT ("guide_id", "user_id", "check_id")
         DO UPDATE SET "status" = EXCLUDED."status", "note" = EXCLUDED."note", "updated_at" = now()
       RETURNING "check_id" AS "checkId", "status", "note", "bug_id" AS "bugId",
                 "feature_request_id" AS "featureRequestId", "updated_at" AS "updatedAt"`,
      [row.guideId, row.userId, row.checkId, row.status, row.note]
    );
    return rows[0];
  }

  // Records the bug / feature request filed from an issue. Only an existing
  // row (the tester's issue) can be linked. Undefined leaves a link as it is.
  async linkCheck(
    guideId: string,
    userId: string,
    checkId: string,
    links: { bugId?: string; featureRequestId?: string }
  ): Promise<CheckRow | null> {
    const rows = await AppDataSource.query(
      `UPDATE "test_guide_checks"
          SET "bug_id" = COALESCE($4::uuid, "bug_id"),
              "feature_request_id" = COALESCE($5::uuid, "feature_request_id"),
              "updated_at" = now()
        WHERE "guide_id" = $1 AND "user_id" = $2 AND "check_id" = $3
        RETURNING "check_id" AS "checkId", "status", "note", "bug_id" AS "bugId",
                  "feature_request_id" AS "featureRequestId", "updated_at" AS "updatedAt"`,
      [guideId, userId, checkId, links.bugId ?? null, links.featureRequestId ?? null]
    );
    return rows[0] ?? null;
  }

  // Guides with a step a bug was filed from. includeDraftsFor: "all" for
  // managers, else the caller's id (they see their own drafts).
  async findGuidesForBug(
    projectId: string,
    bugId: string,
    includeDraftsFor: "all" | string
  ): Promise<{ guideId: string; title: string; status: string; checkId: string }[]> {
    return AppDataSource.query(
      `SELECT DISTINCT g."id" AS "guideId", g."title", g."status", c."check_id" AS "checkId"
         FROM "test_guide_checks" c
         JOIN "test_guides" g ON g."id" = c."guide_id" AND g."deleted_at" IS NULL
        WHERE c."bug_id" = $1 AND g."project_id" = $2
          AND ($3::text = 'all' OR g."status" = 'published' OR g."created_by_id"::text = $3)
        LIMIT 50`,
      [bugId, projectId, includeDraftsFor]
    );
  }

  // The guide's testers, oldest assignment first. A guide has at most 50.
  findAssignees(guideId: string): Promise<AssigneeRow[]> {
    return AppDataSource.query(
      `SELECT a."user_id" AS "userId", TRIM(CONCAT(u."first_name", ' ', u."last_name")) AS "name",
              a."section_ids" AS "sectionIds", a."due_date"::text AS "dueDate"
         FROM "test_guide_assignees" a
         JOIN "users" u ON u."id" = a."user_id"
        WHERE a."guide_id" = $1
        ORDER BY a."created_at", a."user_id"
        LIMIT 50`,
      [guideId]
    );
  }

  // Makes `rows` the guide's whole set of testers: drops everyone else, keeps
  // (and updates) the rest, adds the new ones. One transaction, and one statement
  // for all the testers — a statement per tester cost a database round-trip each,
  // which added up to a timeout on a guide with many testers.
  async replaceAssignees(guideId: string, rows: NewAssignee[], assignedById: string): Promise<void> {
    await AppDataSource.transaction(async (m) => {
      await m.query(`DELETE FROM "test_guide_assignees" WHERE "guide_id" = $1 AND NOT ("user_id" = ANY($2::uuid[]))`, [
        guideId,
        rows.map((r) => r.userId),
      ]);
      if (rows.length === 0) return;
      await m.query(
        `INSERT INTO "test_guide_assignees" ("guide_id", "user_id", "section_ids", "due_date", "assigned_by_id")
         SELECT $1::uuid, t."user_id", t."section_ids"::jsonb, t."due_date", $5::uuid
           FROM unnest($2::uuid[], $3::text[], $4::date[]) AS t("user_id", "section_ids", "due_date")
         ON CONFLICT ("guide_id", "user_id")
           DO UPDATE SET "section_ids" = EXCLUDED."section_ids", "due_date" = EXCLUDED."due_date", "updated_at" = now()`,
        [
          guideId,
          rows.map((r) => r.userId),
          rows.map((r) => (r.sectionIds ? JSON.stringify(r.sectionIds) : null)),
          rows.map((r) => r.dueDate),
          assignedById,
        ]
      );
    });
  }

  // These people's ticks on one guide: progress per tester. Bounded by
  // testers × the guide's check count.
  marksForUsers(guideId: string, userIds: string[]): Promise<MarkRow[]> {
    if (!userIds.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT "guide_id" AS "guideId", "user_id" AS "userId", "check_id" AS "checkId", "status"
         FROM "test_guide_checks"
        WHERE "guide_id" = $1 AND "user_id" = ANY($2::uuid[])
        LIMIT 20000`,
      [guideId, userIds]
    );
  }

  // One person's ticks across several guides: their "assigned to me" progress.
  marksForGuides(guideIds: string[], userId: string): Promise<MarkRow[]> {
    if (!guideIds.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT "guide_id" AS "guideId", "user_id" AS "userId", "check_id" AS "checkId", "status"
         FROM "test_guide_checks"
        WHERE "guide_id" = ANY($1::uuid[]) AND "user_id" = $2
        LIMIT 20000`,
      [guideIds, userId]
    );
  }

  // Just the bodies of some guides, to work out progress on a list page.
  contentsByIds(ids: string[]): Promise<{ id: string; content: object }[]> {
    if (!ids.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT "id", "content" FROM "test_guides" WHERE "id" = ANY($1::uuid[]) AND "deleted_at" IS NULL`,
      [ids]
    );
  }

  async deleteCheck(guideId: string, userId: string, checkId: string): Promise<void> {
    await this.checks.delete({ guideId, userId, checkId });
  }

  // Everyone's ticks on a guide, newest first — the lead's progress view.
  async progress(guideId: string, page: number, limit: number): Promise<{ rows: ProgressRow[]; total: number }> {
    const [rows, count] = await Promise.all([
      AppDataSource.query(
        `SELECT c."user_id" AS "userId", TRIM(CONCAT(u."first_name", ' ', u."last_name")) AS "userName",
                c."check_id" AS "checkId", c."status", c."note", c."bug_id" AS "bugId",
                c."feature_request_id" AS "featureRequestId", c."updated_at" AS "updatedAt"
           FROM "test_guide_checks" c
           JOIN "users" u ON u."id" = c."user_id"
          WHERE c."guide_id" = $1
          ORDER BY c."updated_at" DESC
          LIMIT $2 OFFSET $3`,
        [guideId, limit, getOffset(page, limit)]
      ),
      AppDataSource.query(`SELECT COUNT(*)::int AS n FROM "test_guide_checks" WHERE "guide_id" = $1`, [guideId]),
    ]);
    return { rows, total: Number(count[0]?.n ?? 0) };
  }
}
