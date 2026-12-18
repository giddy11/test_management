// Migration: an optional transcript for a flow video.
//
// flow_videos.transcript  what was said in the video, as text. One line per
//                         stretch of speech, each starting with the time it was
//                         said ("[0:05] Open the cart…"). Written while recording
//                         (the browser's speech recognition) and editable after,
//                         or pasted in for an uploaded file. NULL = none.
//
// Safe to re-run: IF NOT EXISTS.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoTranscript1783950000000 implements MigrationInterface {
  name = "AddFlowVideoTranscript1783950000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "flow_videos" ADD COLUMN IF NOT EXISTS "transcript" text NULL`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "flow_videos" DROP COLUMN IF EXISTS "transcript"`);
  }
}
