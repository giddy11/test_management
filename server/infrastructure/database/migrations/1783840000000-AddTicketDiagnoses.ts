// Migration: code diagnoses of customer tickets, from the VS Code extension.
//
// ticket_diagnoses: one row per diagnosis of a feedback ticket against the
// developer's code — what it really is ("bug", "works_as_designed",
// "configuration", "feature_gap", "needs_info"), the agent's confidence, the
// suggested next step, and the report as JSON (evidence, the drafted reply,
// a drafted bug or feature request, matching tickets). Shown on the ticket in
// the web app.
//
// Recording one never changes the ticket or emails anyone.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTicketDiagnoses1783840000000 implements MigrationInterface {
  name = "AddTicketDiagnoses1783840000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "ticket_diagnoses" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "feedback_id" uuid NOT NULL REFERENCES "feedback"("id") ON DELETE CASCADE,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "user_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "diagnosis" varchar(30) NOT NULL,
        "confidence" varchar(10) NOT NULL,
        "next_step" varchar(30) NOT NULL,
        "summary" text NOT NULL DEFAULT '',
        "report" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "repository" varchar(200) NULL,
        "branch" varchar(200) NULL,
        "commit_hash" varchar(40) NULL,
        "tool_version" varchar(60) NULL,
        "duration_ms" int NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_ticket_diagnoses_diagnosis" CHECK ("diagnosis" IN ('bug', 'works_as_designed', 'configuration', 'feature_gap', 'needs_info')),
        CONSTRAINT "chk_ticket_diagnoses_confidence" CHECK ("confidence" IN ('low', 'medium', 'high')),
        CONSTRAINT "chk_ticket_diagnoses_next_step" CHECK ("next_step" IN ('create_bug', 'link_existing', 'create_feature_request', 'reply', 'ask_customer'))
      )
    `);
    // A ticket's history, newest first.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_ticket_diagnoses_feedback_created" ON "ticket_diagnoses" ("feedback_id", "created_at")
    `);
    // The latest diagnosis per ticket, for a project's ticket list.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_ticket_diagnoses_project_created" ON "ticket_diagnoses" ("project_id", "created_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "ticket_diagnoses"`);
  }
}
