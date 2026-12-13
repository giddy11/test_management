// Migration: a "Paused" status for bugs, feature requests and tickets (feedback).
//
// Two parts:
//
//  1. `paused_from` on each of the three tables. It remembers the status an item
//     was paused from, so resuming can put it back there or later but never
//     earlier (the lifecycles are forward-only). Null whenever the item isn't
//     paused.
//
//  2. Widen the native enum types for the new value. bugs.status and
//     feature_requests.status are declared `type: "enum"` on the entities, so on
//     any database where TypeORM has ever synchronised them they are real
//     Postgres enums, and writing 'Paused' / 'paused' fails at the DB layer until
//     the type is widened (same story as AddReadyForReviewStatus). Where the
//     column is plain varchar there is no such type and nothing to widen, so each
//     step first checks the type exists. feedback.status is a varchar.
//
// A value can only be added to an enum, never removed, without rebuilding the
// type — see down().
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddPausedStatus1783930000000 implements MigrationInterface {
  name = "AddPausedStatus1783930000000";

  async up(q: QueryRunner): Promise<void> {
    for (const table of ["bugs", "feature_requests", "feedback"]) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "paused_from" varchar(30)`);
    }

    const widen = async (type: string, value: string) => {
      const [{ exists }] = await q.query(`SELECT EXISTS (SELECT 1 FROM pg_type WHERE typname = $1) AS "exists"`, [type]);
      if (exists) await q.query(`ALTER TYPE "${type}" ADD VALUE IF NOT EXISTS '${value}'`);
    };
    await widen("bugs_status_enum", "Paused");
    await widen("feature_requests_status_enum", "paused");
  }

  // Not reversed: dropping an enum value means rebuilding the type, and any row
  // already Paused would have nowhere to go. The extra column is harmless.
  async down(): Promise<void> {}
}
