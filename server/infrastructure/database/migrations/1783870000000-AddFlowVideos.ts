// Migration: flow videos.
//
// flow_videos: a screen recording of someone doing a flow (signing up, paying,
// reporting a bug), shared from the Chrome/Edge extension to a project so
// anyone on it can watch how something is done. Shown on the project's "Flow
// videos" tab. The file itself lives in Cloudinary (file_url, file_public_id);
// the row holds what the tab shows: a title, what the flow is, the page it
// starts on and how long it runs.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFlowVideos1783870000000 implements MigrationInterface {
  name = "AddFlowVideos1783870000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "flow_videos" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
        "title" varchar(200) NOT NULL,
        "description" text NULL,
        "page_url" varchar(500) NULL,
        "duration_seconds" int NULL,
        "file_name" varchar(255) NOT NULL,
        "file_url" text NOT NULL,
        "file_public_id" varchar(255) NULL,
        "mime_type" varchar(100) NOT NULL,
        "file_size_bytes" int NOT NULL,
        "created_by_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // A project's videos, newest first.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_flow_videos_project_created" ON "flow_videos" ("project_id", "created_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "flow_videos"`);
  }
}
