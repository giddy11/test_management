// Migration: the user flow written from a flow video's transcript.
//
// flow_videos.user_flow  the AI's cleaned-up version of the transcript: a title,
//                        a summary and ordered steps, plus when and by which model
//                        it was written and a fingerprint of the transcript it
//                        came from (so the page can say the transcript changed
//                        since). jsonb; NULL = none written.
//
// Safe to re-run: IF NOT EXISTS.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoUserFlow1783960000000 implements MigrationInterface {
  name = "AddFlowVideoUserFlow1783960000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "flow_videos" ADD COLUMN IF NOT EXISTS "user_flow" jsonb NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "flow_videos" DROP COLUMN IF EXISTS "user_flow"`);
  }
}
