// modules/whatsappMessage/repositories/whatsappMessage.repository.ts
import { AppDataSource } from "../../../infrastructure/database/dataSource";
import type { WhatsappItemType } from "../entities/whatsappMessage.entity";

export interface NewWhatsappMessage {
  itemType: WhatsappItemType;
  itemId: string;
  senderId: string;
  recipientUserId: string | null;
  recipientName: string;
  purpose: string;
}

export interface WhatsappMessageRow {
  id: string;
  recipientUserId: string | null;
  recipientName: string;
  purpose: string;
  senderId: string | null;
  senderName: string | null;
  createdAt: Date;
}

export class WhatsappMessageRepository {
  static Instance = new WhatsappMessageRepository();

  constructor(private ds: typeof AppDataSource = AppDataSource) {}

  async record(m: NewWhatsappMessage): Promise<void> {
    await this.ds.query(
      `INSERT INTO whatsapp_messages (item_type, item_id, sender_id, recipient_user_id, recipient_name, purpose)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [m.itemType, m.itemId, m.senderId, m.recipientUserId, m.recipientName, m.purpose]
    );
  }

  async count(itemType: WhatsappItemType, itemId: string): Promise<number> {
    const [row] = await this.ds.query(
      `SELECT COUNT(*)::int AS count FROM whatsapp_messages WHERE item_type = $1 AND item_id = $2`,
      [itemType, itemId]
    );
    return row?.count ?? 0;
  }

  // Newest first. The sender's name is read live (not copied onto the row), so a
  // renamed teammate shows under their current name.
  async recent(itemType: WhatsappItemType, itemId: string, limit: number): Promise<WhatsappMessageRow[]> {
    const rows = await this.ds.query(
      `SELECT m.id, m.recipient_user_id, m.recipient_name, m.purpose, m.sender_id, m.created_at,
              NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), '') AS sender_name
         FROM whatsapp_messages m
         LEFT JOIN users u ON u.id = m.sender_id
        WHERE m.item_type = $1 AND m.item_id = $2
        ORDER BY m.created_at DESC
        LIMIT $3`,
      [itemType, itemId, limit]
    );
    return rows.map((r: any) => ({
      id: r.id,
      recipientUserId: r.recipient_user_id,
      recipientName: r.recipient_name,
      purpose: r.purpose,
      senderId: r.sender_id,
      senderName: r.sender_name,
      createdAt: r.created_at,
    }));
  }
}
