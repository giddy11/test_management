// Migration: an organisation's access settings.
//
// - access_settings: one row per organisation, written the first time an
//   administrator saves the Roles & access tab's settings. No row means the
//   defaults, so existing organisations need nothing backfilled:
//   reporters_change_status defaults to on.
//
// Safe to re-run: IF NOT EXISTS.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddAccessSettings1783750000000 implements MigrationInterface {
  name = "AddAccessSettings1783750000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "access_settings" (
        "organization_id" uuid PRIMARY KEY,
        "reporters_change_status" boolean NOT NULL DEFAULT true,
        "updated_by_id" uuid NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "access_settings"`);
  }
}
