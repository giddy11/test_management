// modules/bugAgent/repositories/bugCheck.repository.ts
// Every query leads with an indexed column (bug_id / project_id / the PK).
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import type { BugCheckKind, BugCheckOutcome } from "../entities/bugCheck.entity";

export interface NewBugCheck {
  bugId: string;
  projectId: string;
  userId: string;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
}

export interface BugCheckRow {
  id: string;
  bugId: string;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

// The latest check of each kind on one bug, for a project's bug list.
export interface LatestBugCheckRow {
  bugId: string;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  createdAt: string;
  userName: string | null;
}

const COLUMNS = `c."id", c."bug_id" AS "bugId", c."kind", c."outcome", c."summary", c."report",
  c."repository", c."branch", c."commit_hash" AS "commitHash", c."tool_version" AS "toolVersion",
  c."duration_ms" AS "durationMs", c."created_at" AS "createdAt",
  CASE WHEN u."id" IS NULL THEN NULL
       ELSE json_build_object('id', u."id", 'name', trim(concat_ws(' ', u."first_name", u."last_name"))) END AS "user"`;

export class BugCheckRepository {
  static Instance = new BugCheckRepository();

  async create(row: NewBugCheck): Promise<BugCheckRow> {
    const inserted: { id: string }[] = await AppDataSource.query(
      `INSERT INTO "bug_checks" ("bug_id", "project_id", "user_id", "kind", "outcome", "summary", "report",
                                 "repository", "branch", "commit_hash", "tool_version", "duration_ms")
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)
       RETURNING "id"`,
      [
        row.bugId,
        row.projectId,
        row.userId,
        row.kind,
        row.outcome,
        row.summary,
        JSON.stringify(row.report),
        row.repository,
        row.branch,
        row.commitHash,
        row.toolVersion,
        row.durationMs,
      ]
    );
    const [saved] = await this.findByIds([inserted[0].id]);
    return saved;
  }

  findByIds(ids: string[]): Promise<BugCheckRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "bug_checks" c
         LEFT JOIN "users" u ON u."id" = c."user_id"
        WHERE c."id" = ANY($1::uuid[])`,
      [ids]
    );
  }

  // Newest first.
  history(bugId: string, limit: number): Promise<BugCheckRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "bug_checks" c
         LEFT JOIN "users" u ON u."id" = c."user_id"
        WHERE c."bug_id" = $1
        ORDER BY c."created_at" DESC
        LIMIT $2`,
      [bugId, limit]
    );
  }

  // One row per (bug, kind): the latest. Bugs that were deleted are left out.
  latestForProject(projectId: string): Promise<LatestBugCheckRow[]> {
    return AppDataSource.query(
      `SELECT DISTINCT ON (c."bug_id", c."kind")
              c."bug_id" AS "bugId", c."kind", c."outcome", c."summary", c."created_at" AS "createdAt",
              NULLIF(trim(concat_ws(' ', u."first_name", u."last_name")), '') AS "userName"
         FROM "bug_checks" c
         JOIN "bugs" b ON b."id" = c."bug_id" AND b."deleted_at" IS NULL
         LEFT JOIN "users" u ON u."id" = c."user_id"
        WHERE c."project_id" = $1
        ORDER BY c."bug_id", c."kind", c."created_at" DESC`,
      [projectId]
    );
  }
}
