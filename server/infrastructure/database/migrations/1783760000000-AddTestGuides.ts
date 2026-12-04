// Migration: testing guides.
//
// - test_guides: a step-by-step walkthrough for testers, generated from the
//   codebase (ServiceDesk4u VS Code extension) or written by hand. Draft until the
//   project lead publishes it.
// - test_guide_checks: each tester's progress — one row per check they marked
//   "done" or "issue".
//
// No new permission: guides live inside a project, so access is project.read
// plus the caller's role in that project, like test cases and bugs.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTestGuides1783760000000 implements MigrationInterface {
  name = "AddTestGuides1783760000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "test_guides" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "title" varchar(200) NOT NULL,
        "feature" varchar(200) NULL,
        "status" varchar(20) NOT NULL DEFAULT 'draft',
        "content" jsonb NOT NULL,
        "source" jsonb NULL,
        "check_count" int NOT NULL DEFAULT 0,
        "created_by_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "updated_by_id" uuid NULL,
        "published_at" timestamptz NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "chk_test_guides_status" CHECK ("status" IN ('draft', 'published'))
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_test_guides_project_status_created"
        ON "test_guides" ("project_id", "status", "created_at")
    `);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "test_guide_checks" (
        "guide_id" uuid NOT NULL REFERENCES "test_guides"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "check_id" varchar(64) NOT NULL,
        "status" varchar(10) NOT NULL,
        "note" varchar(2000) NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("guide_id", "user_id", "check_id"),
        CONSTRAINT "chk_test_guide_checks_status" CHECK ("status" IN ('done', 'issue'))
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_test_guide_checks_guide_updated"
        ON "test_guide_checks" ("guide_id", "updated_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "test_guide_checks"`);
    await q.query(`DROP TABLE IF EXISTS "test_guides"`);
  }
}
