// modules/whatsappMessage/entities/whatsappMessage.entity.ts
// One WhatsApp message opened from a bug, feature request or feedback ticket. See
// the AddWhatsappMessages migration for what is (and is not) counted.
import { EntitySchema } from "typeorm";

export type WhatsappItemType = "bug" | "feature_request" | "feedback";

export interface WhatsappMessage {
  id: string;
  itemType: WhatsappItemType;
  itemId: string;
  senderId: string | null;
  // Null when the recipient is not a user (the customer on a ticket).
  recipientUserId: string | null;
  recipientName: string;
  purpose: string;
  createdAt: Date;
}

const WhatsappMessage = new EntitySchema<WhatsappMessage>({
  name: "WhatsappMessage",
  tableName: "whatsapp_messages",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    itemType: { name: "item_type", type: "varchar", length: 20 },
    itemId: { name: "item_id", type: "uuid" },
    senderId: { name: "sender_id", type: "uuid", nullable: true },
    recipientUserId: { name: "recipient_user_id", type: "uuid", nullable: true },
    recipientName: { name: "recipient_name", type: "varchar", length: 200 },
    purpose: { type: "varchar", length: 20 },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
  },
  indices: [
    { name: "idx_whatsapp_messages_item_created", columns: ["itemType", "itemId", "createdAt"] },
  ],
});

export { WhatsappMessage };
