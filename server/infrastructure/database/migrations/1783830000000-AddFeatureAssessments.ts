// Migration: Feature Fit analyses from the VS Code extension.
//
// feature_assessments: one row per analysis of a feature request against the
// developer's code — a 0–100 score, a verdict ("build it", "worth it", "maybe
// later", "not now", "needs more detail") and a value/effort quadrant, with
// the analysis as JSON. Shown on the request in the web app, and as the
// project's opportunity matrix.
//
// Recording one never changes the feature request.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFeatureAssessments1783830000000 implements MigrationInterface {
  name = "AddFeatureAssessments1783830000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "feature_assessments" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "feature_request_id" uuid NOT NULL REFERENCES "feature_requests"("id") ON DELETE CASCADE,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "user_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "score" smallint NOT NULL,
        "verdict" varchar(20) NOT NULL,
        "quadrant" varchar(20) NOT NULL,
        "summary" text NOT NULL DEFAULT '',
        "report" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "repository" varchar(200) NULL,
        "branch" varchar(200) NULL,
        "commit_hash" varchar(40) NULL,
        "tool_version" varchar(60) NULL,
        "duration_ms" int NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_feature_assessments_score" CHECK ("score" BETWEEN 0 AND 100),
        CONSTRAINT "chk_feature_assessments_verdict" CHECK ("verdict" IN ('build_now', 'worth_it', 'maybe_later', 'not_now', 'needs_info')),
        CONSTRAINT "chk_feature_assessments_quadrant" CHECK ("quadrant" IN ('quick_win', 'big_bet', 'fill_in', 'money_pit'))
      )
    `);
    // A request's history, newest first.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_feature_assessments_request_created" ON "feature_assessments" ("feature_request_id", "created_at")
    `);
    // The latest analysis per request, for a project's list and matrix.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_feature_assessments_project_created" ON "feature_assessments" ("project_id", "created_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "feature_assessments"`);
  }
}
