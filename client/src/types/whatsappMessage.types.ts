// types/whatsappMessage.types.ts — the tally of WhatsApp messages opened from an item.
import type { DraftItemType, DraftPurpose } from "@/lib/whatsappDraft"

export interface WhatsAppMessageEntry {
  id: string
  recipientName: string
  /** Null for a customer on a ticket, who has no account here. */
  recipientUserId: string | null
  purpose: DraftPurpose
  /** Null when the sender's account has since been removed. */
  senderName: string | null
  createdAt: string
}

export interface WhatsAppHistory {
  /** Every time someone opened WhatsApp with a draft about this item. */
  count: number
  /** The latest few, newest first. */
  recent: WhatsAppMessageEntry[]
}

// Someone an admin or lead can message about an item: the project's members plus
// administrators, who reach every project without being listed as members.
export interface WhatsAppRecipient {
  id: string
  name: string
  phoneNumber: string | null
  role: "admin" | "team_lead" | "member" | "viewer"
}

// POST /whatsapp-messages — the recipient is a teammate (recipientUserId) or, on a
// ticket, the customer (recipientName).
export interface RecordWhatsAppMessagePayload {
  type: DraftItemType
  id: string
  recipientUserId?: string | null
  recipientName?: string | null
  purpose: DraftPurpose
}
