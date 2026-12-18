// Migration: share a flow video with people outside the organisation.
//
// Two ways, like a shared file: "restricted" (the people invited by email, each
// with a link of their own) and "anyone" (everyone who has the video's link).
// Neither needs an account: the link IS the key, so the tokens are long and random.
//
// flow_videos.share_access  'restricted' (default) | 'anyone'
// flow_videos.share_token   the link anyone with it can open; set while share_access
//                           is 'anyone', cleared when it goes back to 'restricted'
//                           (so an old link stays dead if sharing is turned on again)
// flow_video_invites        one row per (video, email): the person's own link, when
//                           it was last emailed, and when they last watched. Removing
//                           the row takes the access away. Deleting the video (or its
//                           project) takes the rows with it.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoSharing1783940000000 implements MigrationInterface {
  name = "AddFlowVideoSharing1783940000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "flow_videos" ADD COLUMN IF NOT EXISTS "share_access" varchar(20) NOT NULL DEFAULT 'restricted'`);
    await q.query(`ALTER TABLE "flow_videos" ADD COLUMN IF NOT EXISTS "share_token" varchar(64) NULL`);
    // Looked up on every open of an "anyone with the link" address; only the shared rows are indexed.
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_flow_videos_share_token"
        ON "flow_videos" ("share_token") WHERE "share_token" IS NOT NULL
    `);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "flow_video_invites" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "flow_video_id" uuid NOT NULL REFERENCES "flow_videos"("id") ON DELETE CASCADE,
        "email" varchar(254) NOT NULL,
        "token" varchar(64) NOT NULL,
        "invited_by_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "last_sent_at" timestamptz NULL,
        "last_viewed_at" timestamptz NULL,
        "view_count" int NOT NULL DEFAULT 0
      )
    `);
    // A person is invited to a video once (emails are stored lower-cased).
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_flow_video_invites_email"
        ON "flow_video_invites" ("flow_video_id", "email")
    `);
    // The address in their email.
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_flow_video_invites_token"
        ON "flow_video_invites" ("token")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "flow_video_invites"`);
    await q.query(`DROP INDEX IF EXISTS "uq_flow_videos_share_token"`);
    await q.query(`ALTER TABLE "flow_videos" DROP COLUMN IF EXISTS "share_token"`);
    await q.query(`ALTER TABLE "flow_videos" DROP COLUMN IF EXISTS "share_access"`);
  }
}
