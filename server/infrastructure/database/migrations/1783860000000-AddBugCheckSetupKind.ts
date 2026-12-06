// Migration: a new kind of bug check, "setup" — the VS Code extension's
// "Set up tests", where the bug agent adds a test runner to code that had none
// and writes the bug's first test (modules/bugAgent/entities/bugCheck.entity.ts).
// Its outcomes are ones the table already allows.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddBugCheckSetupKind1783860000000 implements MigrationInterface {
  name = "AddBugCheckSetupKind1783860000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "bug_checks" DROP CONSTRAINT IF EXISTS "chk_bug_checks_kind"`);
    await q.query(
      `ALTER TABLE "bug_checks" ADD CONSTRAINT "chk_bug_checks_kind" CHECK ("kind" IN ('investigate', 'test', 'regression', 'fix', 'verify', 'setup'))`
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "bug_checks" WHERE "kind" = 'setup'`);
    await q.query(`ALTER TABLE "bug_checks" DROP CONSTRAINT IF EXISTS "chk_bug_checks_kind"`);
    await q.query(
      `ALTER TABLE "bug_checks" ADD CONSTRAINT "chk_bug_checks_kind" CHECK ("kind" IN ('investigate', 'test', 'regression', 'fix', 'verify'))`
    );
  }
}
