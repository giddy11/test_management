// Migration: an owner may save several AI keys for the same provider (two
// Gemini keys, say). The one-per-provider unique indexes become plain lookup
// indexes, and `name` lets people tell their keys apart. Existing keys keep
// working: their sealed value is bound to owner and provider, not to the index.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AllowSeveralAiKeysPerProvider1783890000000 implements MigrationInterface {
  name = "AllowSeveralAiKeysPerProvider1783890000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "ai_credentials" ADD COLUMN IF NOT EXISTS "name" varchar(60)`);
    await q.query(`DROP INDEX IF EXISTS "uq_ai_credentials_org_provider"`);
    await q.query(`DROP INDEX IF EXISTS "uq_ai_credentials_user_provider"`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "idx_ai_credentials_owner" ON "ai_credentials" ("organization_id", "user_id")`
    );
  }

  // Fails if an owner has by then saved two keys for one provider: remove the
  // extra keys first, rather than have the migration pick which to delete.
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_ai_credentials_org_provider" ON "ai_credentials" ("organization_id", "provider") WHERE "user_id" IS NULL AND "deleted_at" IS NULL`
    );
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_ai_credentials_user_provider" ON "ai_credentials" ("user_id", "provider") WHERE "user_id" IS NOT NULL AND "deleted_at" IS NULL`
    );
    await q.query(`DROP INDEX IF EXISTS "idx_ai_credentials_owner"`);
    await q.query(`ALTER TABLE "ai_credentials" DROP COLUMN IF EXISTS "name"`);
  }
}
