// Migration: link a tester's issue on a testing-guide step to the bug or
// feature request that was filed from it.
//
// ON DELETE SET NULL: deleting the bug just drops the link, the tester's note stays.
// Safe to re-run: IF NOT EXISTS.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTestGuideCheckLinks1783770000000 implements MigrationInterface {
  name = "AddTestGuideCheckLinks1783770000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "test_guide_checks"
        ADD COLUMN IF NOT EXISTS "bug_id" uuid NULL REFERENCES "bugs"("id") ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS "feature_request_id" uuid NULL REFERENCES "feature_requests"("id") ON DELETE SET NULL
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "test_guide_checks"
        DROP COLUMN IF EXISTS "bug_id",
        DROP COLUMN IF EXISTS "feature_request_id"
    `);
  }
}
