// modules/ticketAgent/repositories/ticketDiagnosis.repository.ts
// Every query leads with an indexed column (feedback_id / project_id / the PK).
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import type { TicketConfidence, TicketDiagnosis, TicketNextStep } from "../domain/ticketAgentPrompt";

const { formatReferenceCode } = require("../../../shared/utils/referenceCode");

export interface NewTicketDiagnosis {
  feedbackId: string;
  projectId: string;
  userId: string;
  diagnosis: TicketDiagnosis;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
}

export interface TicketDiagnosisRow {
  id: string;
  feedbackId: string;
  diagnosis: TicketDiagnosis;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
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

// A bug or feature request the diagnosis matched, as the server resolved it.
export interface MatchedTicket {
  type: "bug" | "feature_request";
  id: string;
  referenceCode: string;
  title: string;
  status: string;
}

// The latest diagnosis of each ticket, for a project's ticket list.
export interface LatestTicketDiagnosisRow {
  feedbackId: string;
  diagnosis: TicketDiagnosis;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
  summary: string;
  match: { type: "bug" | "feature_request"; id: string; referenceCode: string } | null;
  createdAt: string;
  userName: string | null;
}

// A bug or feature request in the project, for spotting known problems.
export interface KnownTicketRow extends MatchedTicket {}

const COLUMNS = `d."id", d."feedback_id" AS "feedbackId", d."diagnosis", d."confidence", d."next_step" AS "nextStep",
  d."summary", d."report", d."repository", d."branch", d."commit_hash" AS "commitHash",
  d."tool_version" AS "toolVersion", d."duration_ms" AS "durationMs", d."created_at" AS "createdAt",
  CASE WHEN u."id" IS NULL THEN NULL
       ELSE json_build_object('id', u."id", 'name', trim(concat_ws(' ', u."first_name", u."last_name"))) END AS "user"`;

const CLOSED_BUG = ["Closed", "Verified"];
const CLOSED_REQUEST = ["done", "rejected"];

export class TicketDiagnosisRepository {
  static Instance = new TicketDiagnosisRepository();

  async create(row: NewTicketDiagnosis): Promise<TicketDiagnosisRow> {
    const inserted: { id: string }[] = await AppDataSource.query(
      `INSERT INTO "ticket_diagnoses" ("feedback_id", "project_id", "user_id", "diagnosis", "confidence", "next_step",
                                       "summary", "report", "repository", "branch", "commit_hash", "tool_version", "duration_ms")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13)
       RETURNING "id"`,
      [
        row.feedbackId,
        row.projectId,
        row.userId,
        row.diagnosis,
        row.confidence,
        row.nextStep,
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

  findByIds(ids: string[]): Promise<TicketDiagnosisRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "ticket_diagnoses" d
         LEFT JOIN "users" u ON u."id" = d."user_id"
        WHERE d."id" = ANY($1::uuid[])`,
      [ids]
    );
  }

  // Newest first.
  history(feedbackId: string, limit: number): Promise<TicketDiagnosisRow[]> {
    return AppDataSource.query(
      `SELECT ${COLUMNS}
         FROM "ticket_diagnoses" d
         LEFT JOIN "users" u ON u."id" = d."user_id"
        WHERE d."feedback_id" = $1
        ORDER BY d."created_at" DESC
        LIMIT $2`,
      [feedbackId, limit]
    );
  }

  // One row per ticket: the latest. Deleted tickets, and ones back in (or never
  // out of) a client company's IT queue, are left out — the product org can't
  // see those.
  latestForProject(projectId: string): Promise<LatestTicketDiagnosisRow[]> {
    return AppDataSource.query(
      `SELECT DISTINCT ON (d."feedback_id")
              d."feedback_id" AS "feedbackId", d."diagnosis", d."confidence", d."next_step" AS "nextStep", d."summary",
              d."report"->'matched'->0 AS "match",
              d."created_at" AS "createdAt",
              NULLIF(trim(concat_ws(' ', u."first_name", u."last_name")), '') AS "userName"
         FROM "ticket_diagnoses" d
         JOIN "feedback" f ON f."id" = d."feedback_id" AND f."deleted_at" IS NULL
                          AND (f."client_company_id" IS NULL OR f."support_status" = 'escalated')
         LEFT JOIN "users" u ON u."id" = d."user_id"
        WHERE d."project_id" = $1
        ORDER BY d."feedback_id", d."created_at" DESC`,
      [projectId]
    ).then((rows: (Omit<LatestTicketDiagnosisRow, "match"> & { match: MatchedTicket | null })[]) =>
      rows.map((r) => ({ ...r, match: r.match ? { type: r.match.type, id: r.match.id, referenceCode: r.match.referenceCode } : null }))
    );
  }

  // The project's bugs and feature requests, for spotting a problem the team
  // already knows about: open ones first, newest first, up to `limit` of each.
  async knownTickets(projectId: string, limit = 40): Promise<KnownTicketRow[]> {
    const [bugs, requests]: { id: string; number: number; createdAt: Date; title: string; status: string }[][] = await Promise.all([
      AppDataSource.query(
        `SELECT b."id", b."bug_number" AS "number", b."created_at" AS "createdAt", b."title", b."status"::text AS "status"
           FROM "bugs" b
          WHERE b."project_id" = $1 AND b."deleted_at" IS NULL
          ORDER BY (b."status"::text = ANY($2::text[])), b."created_at" DESC
          LIMIT $3`,
        [projectId, CLOSED_BUG, limit]
      ),
      AppDataSource.query(
        `SELECT f."id", f."request_number" AS "number", f."created_at" AS "createdAt", f."title", f."status"::text AS "status"
           FROM "feature_requests" f
          WHERE f."project_id" = $1 AND f."deleted_at" IS NULL
          ORDER BY (f."status"::text = ANY($2::text[])), f."upvote_count" DESC, f."created_at" DESC
          LIMIT $3`,
        [projectId, CLOSED_REQUEST, limit]
      ),
    ]);
    return [
      ...bugs.map((b) => ({ type: "bug" as const, id: b.id, referenceCode: formatReferenceCode("BF", b.number, b.createdAt), title: b.title, status: b.status })),
      ...requests.map((f) => ({
        type: "feature_request" as const,
        id: f.id,
        referenceCode: formatReferenceCode("FR", f.number, f.createdAt),
        title: f.title,
        status: f.status,
      })),
    ];
  }
}
