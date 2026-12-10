// Migration: a tally of the WhatsApp messages opened from a bug, feature request
// or ticket.
//
// whatsapp_messages: one row each time someone presses "Open WhatsApp" on a
// drafted message. ServiceDesk4u never sends anything itself (WhatsApp opens with
// the text filled in and the person presses send), so this counts messages
// started, not messages delivered. Polymorphic like ticket_links: item_type is
// 'bug' | 'feature_request' | 'feedback' and item_id points at that table, so
// there is no foreign key on it. The row keeps no project: it belongs to the item,
// and the item can be moved to another project.
//
// Safe to re-run: IF NOT EXISTS throughout.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddWhatsappMessages1783910000000 implements MigrationInterface {
  name = "AddWhatsappMessages1783910000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "item_type" varchar(20) NOT NULL,
        "item_id" uuid NOT NULL,
        "sender_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "recipient_user_id" uuid NULL REFERENCES "users"("id") ON DELETE SET NULL,
        "recipient_name" varchar(200) NOT NULL,
        "purpose" varchar(20) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    // One item's messages, newest first.
    await q.query(`
      CREATE INDEX IF NOT EXISTS "idx_whatsapp_messages_item_created"
        ON "whatsapp_messages" ("item_type", "item_id", "created_at")
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "whatsapp_messages"`);
  }
}
