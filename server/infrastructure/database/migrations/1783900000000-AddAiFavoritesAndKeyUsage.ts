// Migration: the models starred on each saved AI key (one-click switches, and
// the backups tried when a model runs out of quota), and which key every AI
// request ran on, so Settings can show what was used today. `superseded` marks
// a failed try that a backup then took over, which the usage report skips.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddAiFavoritesAndKeyUsage1783900000000 implements MigrationInterface {
  name = "AddAiFavoritesAndKeyUsage1783900000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "ai_credentials" ADD COLUMN IF NOT EXISTS "favorite_models" jsonb NOT NULL DEFAULT '[]'::jsonb`
    );
    await q.query(`ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "credential_id" uuid`);
    await q.query(`ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "superseded" boolean NOT NULL DEFAULT false`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "idx_ai_usage_logs_credential_created" ON "ai_usage_logs" ("credential_id", "created_at")`
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "idx_ai_usage_logs_credential_created"`);
    await q.query(`ALTER TABLE "ai_usage_logs" DROP COLUMN IF EXISTS "superseded"`);
    await q.query(`ALTER TABLE "ai_usage_logs" DROP COLUMN IF EXISTS "credential_id"`);
    await q.query(`ALTER TABLE "ai_credentials" DROP COLUMN IF EXISTS "favorite_models"`);
  }
}
