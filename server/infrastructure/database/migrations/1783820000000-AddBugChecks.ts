// Migration: bug checks from the VS Code extension.
//
// bug_checks: one row per run of the bug agent on a bug — an investigation, a
// test run, a regression test, a fix or a verification — with its outcome and
// the details as JSON (files, test results, changes made). Shown on the bug in
// the web app so the team can see whether a developer has looked at it in the
// code, and what the tests said.
//
// Recording a check never changes the bug's status.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddBugChecks1783820000000 implements MigrationInterface {
  name = "AddBugChecks1783820000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "bug_checks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "bug_id" uuid NOT NULL REFERENCES "bugs"("id") ON DELETE CASCADE,
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "user_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "kind" varchar(20) NOT NULL,
        "outcome" varchar(30) NOT NULL,
        "summary" text NOT NULL DEFAULT '',
        "report" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "repository" varchar(200) NULL,
        "branch" varchar(200) NULL,
        "commit_hash" varchar(40) NULL,
        "tool_version" varchar(60) NULL,
        "duration_ms" int NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_bug_checks_kind" CHECK ("kind" IN ('investigate', 'test', 'regression', 'fix', 'verify')),
        CONSTRAINT "chk_bug_checks_outcome" CHECK ("outcome" IN (
          'reproduced', 'suspected', 'not_reproduced', 'inconclusive',
          'test_passed', 'test_failed', 'no_tests', 'error',
          'fix_applied', 'fix_verified', 'fix_failed', 'fix_rejected', 'no_change',
          'verified', 'not_verified'
        ))
      )
    `);
    // A bug's history, newest first.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_bug_checks_bug_created" ON "bug_checks" ("bug_id", "created_at")
    `);
    // The latest check per bug, for a project's bug list.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_bug_checks_project_created" ON "bug_checks" ("project_id", "created_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "bug_checks"`);
  }
}
