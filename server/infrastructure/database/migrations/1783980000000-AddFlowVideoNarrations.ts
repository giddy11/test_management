// Migration: AI narration of a flow video: its transcript read aloud in another voice, as an
// audio track that plays with the video in place of its own sound.
//
// flow_video_narrations: one row per voice a video has been narrated in (asking again in the
// same voice replaces it). The row exists as soon as the work starts:
//   status           'working' while the voice is being recorded, then 'ready' or 'failed'
//   lines_total/done how far it has got (the page shows it)
//   error            why it failed, in words for the person
//   note             what to know about a ready track (some lines ran late, were sped up…)
//   audio_url        the stored track (a WAV); audio_public_id is what deleting it needs
//   duration_ms      how long the track is
//   transcript_hash  a fingerprint of the transcript it was read from, so the page can say the
//                    transcript has changed since
//   provider, model  what made the voice
// Deleting the video takes its narrations with it (the service removes the stored audio first).
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoNarrations1783980000000 implements MigrationInterface {
  name = "AddFlowVideoNarrations1783980000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "flow_video_narrations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "flow_video_id" uuid NOT NULL REFERENCES "flow_videos"("id") ON DELETE CASCADE,
        "voice" varchar(40) NOT NULL,
        "status" varchar(12) NOT NULL DEFAULT 'working',
        "error" varchar(300) NULL,
        "note" varchar(300) NULL,
        "lines_total" integer NOT NULL DEFAULT 0,
        "lines_done" integer NOT NULL DEFAULT 0,
        "audio_url" text NULL,
        "audio_public_id" varchar(255) NULL,
        "bytes" integer NOT NULL DEFAULT 0,
        "duration_ms" integer NULL,
        "transcript_hash" varchar(64) NOT NULL,
        "provider" varchar(20) NULL,
        "model" varchar(80) NULL,
        "created_by_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // One narration per voice for a video.
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_flow_video_narrations_video_voice"
        ON "flow_video_narrations" ("flow_video_id", "voice")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "flow_video_narrations"`);
  }
}
