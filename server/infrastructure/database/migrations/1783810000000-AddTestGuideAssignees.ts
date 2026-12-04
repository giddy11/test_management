// Migration: assign testing guides to testers.
//
// test_guide_assignees: who has been asked to test a guide. One row per person.
//   - section_ids NULL      → the whole guide.
//   - section_ids ['s1',…]  → only those sections (split one guide between testers).
//   - due_date              → optional "finish by".
// Progress is not stored: it is worked out from the person's ticks in
// test_guide_checks over the steps they were given.
//
// No new notification type: the in-app notice reuses "test_assigned" and
// carries a link to the guide.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddTestGuideAssignees1783810000000 implements MigrationInterface {
  name = "AddTestGuideAssignees1783810000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "test_guide_assignees" (
        "guide_id" uuid NOT NULL REFERENCES "test_guides"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "section_ids" jsonb NULL,
        "due_date" date NULL,
        "assigned_by_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("guide_id", "user_id")
      )
    `);
    // "Guides assigned to me" starts from the user.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_test_guide_assignees_user"
        ON "test_guide_assignees" ("user_id")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "test_guide_assignees"`);
  }
}
