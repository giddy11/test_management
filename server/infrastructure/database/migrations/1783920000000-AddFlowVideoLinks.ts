// Migration: link a flow video to the bugs, feature requests and tickets it shows.
//
// flow_video_links: one row per (video, item). A video can be linked to several
// items and an item can have several videos. Polymorphic like ticket_links and
// whatsapp_messages: item_type is 'bug' | 'feature_request' | 'feedback' and
// item_id points at that table, so there is no foreign key on it. The row keeps
// no project: a link only counts while the video and the item are in the same
// project (the service checks that when it reads them), so moving either one
// away simply hides the link instead of leaving a cross-project one behind.
// Deleting the video, or its project, takes its links with it.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideoLinks1783920000000 implements MigrationInterface {
  name = "AddFlowVideoLinks1783920000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "flow_video_links" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "flow_video_id" uuid NOT NULL REFERENCES "flow_videos"("id") ON DELETE CASCADE,
        "item_type" varchar(20) NOT NULL,
        "item_id" uuid NOT NULL,
        "created_by_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // A video is linked to an item once.
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_flow_video_links_pair"
        ON "flow_video_links" ("flow_video_id", "item_type", "item_id")
    `);
    // The videos on one bug, feature request or ticket.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_flow_video_links_item"
        ON "flow_video_links" ("item_type", "item_id")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "flow_video_links"`);
  }
}
