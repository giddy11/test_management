// Migration: the screenshots taken at each click while a flow video was recorded
// (the browser extension does it, like Scribe), shown as steps beside the video.
//
// flow_video_shots: one row per click. at_ms is where in the video it happened.
// click_x / click_y are where the pointer was, as a fraction (0..1) of the picture,
// so the page can draw the marker itself and the stored image stays clean. label is
// what was clicked ("Click “New project”"), which a person can reword. The picture
// is a Cloudinary image: image_public_id is what deleting it needs. page_url keeps
// no query string or fragment (they can hold tokens).
// Deleting the video, or its project, takes its screenshots with it (the service
// removes the stored images first).
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoShots1783970000000 implements MigrationInterface {
  name = "AddFlowVideoShots1783970000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "flow_video_shots" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "flow_video_id" uuid NOT NULL REFERENCES "flow_videos"("id") ON DELETE CASCADE,
        "at_ms" integer NOT NULL DEFAULT 0,
        "image_url" text NOT NULL,
        "image_public_id" varchar(255) NOT NULL,
        "width" integer NOT NULL DEFAULT 0,
        "height" integer NOT NULL DEFAULT 0,
        "bytes" integer NOT NULL DEFAULT 0,
        "click_x" real NULL,
        "click_y" real NULL,
        "label" varchar(200) NOT NULL DEFAULT '',
        "page_url" varchar(500) NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // A video's screenshots, in the order they happened.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_flow_video_shots_video"
        ON "flow_video_shots" ("flow_video_id", "at_ms")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "flow_video_shots"`);
  }
}
