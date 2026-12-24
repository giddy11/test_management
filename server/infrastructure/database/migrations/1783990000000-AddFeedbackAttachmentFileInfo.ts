// Migration: what a ticket's own attachment is called and what kind of file it is.
//
// These rows used to be screenshots only (from the public ticket form), so a link
// was enough. The WhatsApp widgets also accept PDF, Word and Excel files, which
// need a name to show and a type to know how to open them.
//
// All nullable: rows from before this (and screenshots from the public form, which
// still don't record a name) are images.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddFeedbackAttachmentFileInfo1783990000000 implements MigrationInterface {
  name = "AddFeedbackAttachmentFileInfo1783990000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "feedback_attachments" ADD COLUMN IF NOT EXISTS "file_name" varchar(255)`);
    await q.query(`ALTER TABLE "feedback_attachments" ADD COLUMN IF NOT EXISTS "mime_type" varchar(100)`);
    await q.query(`ALTER TABLE "feedback_attachments" ADD COLUMN IF NOT EXISTS "file_size_bytes" integer`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "feedback_attachments" DROP COLUMN IF EXISTS "file_size_bytes"`);
    await q.query(`ALTER TABLE "feedback_attachments" DROP COLUMN IF EXISTS "mime_type"`);
    await q.query(`ALTER TABLE "feedback_attachments" DROP COLUMN IF EXISTS "file_name"`);
  }
}
