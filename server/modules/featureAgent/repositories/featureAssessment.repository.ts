// modules/featureAgent/repositories/featureAssessment.repository.ts
// Every query leads with an indexed column (feature_request_id / project_id / the PK).
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import type { FitQuadrant, FitVerdict } from "../domain/featureScore";

const { formatReferenceCode } = require("../../../shared/utils/referenceCode");

export interface NewFeatureAssessment {
  featureRequestId: string;
  projectId: string;
  userId: string;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
}

export interface FeatureAssessmentRow {
  id: string;
  featureRequestId: string;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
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

// The latest analysis of each request, for a project's list and matrix.
export interface LatestFeatureAssessmentRow {
  featureRequestId: string;
  referenceCode: string;
  title: string;
  votes: number;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  summary: string;
  impact: number | null;
  ease: number | null;
  size: string | null;
  createdAt: string;
  userName: string | null;
}

export interface OtherRequestRow {
  id: string;
  referenceCode: string;
  title: string;
  status: string;
  votes: number;
}

const COLUMNS = `a."id", a."feature_request_id" AS "featureRequestId", a."score", a."verdict", a."quadrant",
  a."summary", a."report", a."repository", a."branch", a."commit_hash" AS "commitHash",
  a."tool_version" AS "toolVersion", a."duration_ms" AS "durationMs", a."created_at" AS "createdAt",
  CASE WHEN u."id" IS NULL THEN NULL
       ELSE json_build_object('id', u."id", 'name', trim(concat_ws(' ', u."first_name", u."last_name"))) END AS "user"`;

export class FeatureAssessmentRepository {
  static Instance = new FeatureAssessmentRepository();

  async create(row: NewFeatureAssessment): Promise<FeatureAssessmentRow> {
    const inserted: { id: string }[] = await AppDataSource.query(
      `INSERT INTO "feature_assessments" ("feature_request_id", "project_id", "user_id", "score", "verdict", "quadrant",
                                          "summary", "report", "repository", "branch", "commit_hash", "tool_version", "duration_ms")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13)
       RETURNING "id"`,
      [
        row.featureRequestId,
        row.projectId,
        row.userId,
        row.score,
        row.verdict,
        row.quadrant,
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

  findByIds(ids: string[]): Promise<FeatureAssessmentRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "feature_assessments" a
         LEFT JOIN "users" u ON u."id" = a."user_id"
        WHERE a."id" = ANY($1::uuid[])`,
      [ids]
    );
  }

  // Newest first.
  history(featureRequestId: string, limit: number): Promise<FeatureAssessmentRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "feature_assessments" a
         LEFT JOIN "users" u ON u."id" = a."user_id"
        WHERE a."feature_request_id" = $1
        ORDER BY a."created_at" DESC
        LIMIT $2`,
      [featureRequestId, limit]
    );
  }

  // One row per request: the latest. Deleted requests are left out. Carries
  // the request's code, title and votes, so the opportunity matrix can show
  // every analysed request, not only the page of the list on screen.
  async latestForProject(projectId: string): Promise<LatestFeatureAssessmentRow[]> {
    const rows: (Omit<LatestFeatureAssessmentRow, "referenceCode"> & { requestNumber: number; requestCreatedAt: Date })[] = await AppDataSource.query(
      `SELECT DISTINCT ON (a."feature_request_id")
              a."feature_request_id" AS "featureRequestId", f."title", f."upvote_count" AS "votes",
              f."request_number" AS "requestNumber", f."created_at" AS "requestCreatedAt", a."score", a."verdict", a."quadrant", a."summary",
              (a."report"->'fit'->>'impact')::float AS "impact",
              (a."report"->'fit'->>'ease')::float AS "ease",
              a."report"->'agent'->>'size' AS "size",
              a."created_at" AS "createdAt",
              NULLIF(trim(concat_ws(' ', u."first_name", u."last_name")), '') AS "userName"
         FROM "feature_assessments" a
         JOIN "feature_requests" f ON f."id" = a."feature_request_id" AND f."deleted_at" IS NULL
         LEFT JOIN "users" u ON u."id" = a."user_id"
        WHERE a."project_id" = $1
        ORDER BY a."feature_request_id", a."created_at" DESC`,
      [projectId]
    );
    return rows.map(({ requestNumber, requestCreatedAt, ...r }) => ({
      ...r,
      referenceCode: formatReferenceCode("FR", requestNumber, requestCreatedAt),
      votes: r.votes ?? 0,
    }));
  }

  // The project's other requests, for spotting duplicates and links: open
  // ones first, then by votes.
  async otherRequests(projectId: string, excludeId: string, limit = 60): Promise<OtherRequestRow[]> {
    const rows: { id: string; requestNumber: number; createdAt: Date; title: string; status: string; votes: number }[] =
      await AppDataSource.query(
        `SELECT f."id", f."request_number" AS "requestNumber", f."created_at" AS "createdAt", f."title",
                f."status"::text AS "status", f."upvote_count" AS "votes"
           FROM "feature_requests" f
          WHERE f."project_id" = $1 AND f."id" <> $2 AND f."deleted_at" IS NULL
          ORDER BY (f."status"::text IN ('done', 'rejected')), f."upvote_count" DESC, f."created_at" DESC
          LIMIT $3`,
        [projectId, excludeId, limit]
      );
    return rows.map((r) => ({
      id: r.id,
      referenceCode: formatReferenceCode("FR", r.requestNumber, r.createdAt),
      title: r.title,
      status: r.status,
      votes: r.votes ?? 0,
    }));
  }

  // How many of these ids are other live requests in the project.
  async countOtherRequests(projectId: string, excludeId: string, ids: string[]): Promise<number> {
    if (!ids.length) return 0;
    const [row]: { n: number }[] = await AppDataSource.query(
      `SELECT count(*)::int AS "n"
         FROM "feature_requests" f
        WHERE f."id" = ANY($1::uuid[]) AND f."project_id" = $2 AND f."id" <> $3 AND f."deleted_at" IS NULL`,
      [[...new Set(ids)], projectId, excludeId]
    );
    return row?.n ?? 0;
  }
}
