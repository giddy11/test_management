// modules/testGuide/repositories/readiness.repository.ts
// Raw reads for release readiness: the latest mark on every check of a
// project's published guides, the bugs filed from them, and who has tested.
import { AppDataSource } from "../../../infrastructure/database/dataSource";

export interface LatestMarkRow {
  guideId: string;
  checkId: string;
  status: "done" | "issue";
  note: string | null;
  bugId: string | null;
  updatedAt: Date;
}

export interface PublishedGuideRow {
  id: string;
  title: string;
  content: object;
}

export interface LinkedBugRow {
  id: string;
  bugNumber: number;
  createdAt: Date;
  title: string;
  status: string;
  severity: string;
}

export interface TesterActivityRow {
  userId: string;
  name: string;
  marks: number;
  issues: number;
  lastAt: Date;
}

export class ReadinessRepository {
  static Instance = new ReadinessRepository();

  publishedGuides(projectId: string): Promise<PublishedGuideRow[]> {
    return AppDataSource.query(
      `SELECT "id", "title", "content"
         FROM "test_guides"
        WHERE "project_id" = $1 AND "status" = 'published' AND "deleted_at" IS NULL
        ORDER BY "published_at" DESC NULLS LAST
        LIMIT 50`,
      [projectId]
    );
  }

  // Whoever marked a check last decides where it stands.
  latestMarks(guideIds: string[]): Promise<LatestMarkRow[]> {
    if (!guideIds.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT DISTINCT ON ("guide_id", "check_id")
              "guide_id" AS "guideId", "check_id" AS "checkId", "status", "note",
              "bug_id" AS "bugId", "updated_at" AS "updatedAt"
         FROM "test_guide_checks"
        WHERE "guide_id" = ANY($1::uuid[])
        ORDER BY "guide_id", "check_id", "updated_at" DESC`,
      [guideIds]
    );
  }

  bugs(ids: string[]): Promise<LinkedBugRow[]> {
    if (!ids.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT "id", "bug_number" AS "bugNumber", "created_at" AS "createdAt", "title", "status", "severity"
         FROM "bugs"
        WHERE "id" = ANY($1::uuid[]) AND "deleted_at" IS NULL`,
      [ids]
    );
  }

  // How many of these guides each person was asked to test.
  assignedCounts(guideIds: string[]): Promise<{ userId: string; guides: number }[]> {
    if (!guideIds.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT "user_id" AS "userId", COUNT(*)::int AS "guides"
         FROM "test_guide_assignees"
        WHERE "guide_id" = ANY($1::uuid[])
        GROUP BY "user_id"`,
      [guideIds]
    );
  }

  testerActivity(guideIds: string[]): Promise<TesterActivityRow[]> {
    if (!guideIds.length) return Promise.resolve([]);
    return AppDataSource.query(
      `SELECT c."user_id" AS "userId", TRIM(CONCAT(u."first_name", ' ', u."last_name")) AS "name",
              COUNT(*)::int AS "marks", COUNT(*) FILTER (WHERE c."status" = 'issue')::int AS "issues",
              MAX(c."updated_at") AS "lastAt"
         FROM "test_guide_checks" c
         JOIN "users" u ON u."id" = c."user_id"
        WHERE c."guide_id" = ANY($1::uuid[])
        GROUP BY c."user_id", u."first_name", u."last_name"`,
      [guideIds]
    );
  }
}
