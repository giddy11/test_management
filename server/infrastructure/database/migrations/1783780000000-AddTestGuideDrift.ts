// Migration: testing-guide drift.
//
// test_guides.drift: the last "has the code changed since this guide was
// written?" check, reported by the VS Code extension — the commit checked,
// the changed files that matter to the guide and the steps that point at
// them. NULL until checked; cleared when the guide's content is replaced.
//
// Safe to re-run: IF NOT EXISTS.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTestGuideDrift1783780000000 implements MigrationInterface {
  name = "AddTestGuideDrift1783780000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "test_guides" ADD COLUMN IF NOT EXISTS "drift" jsonb NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "test_guides" DROP COLUMN IF EXISTS "drift"`);
  }
}
