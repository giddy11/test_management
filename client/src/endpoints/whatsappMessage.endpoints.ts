// endpoints/whatsappMessage.endpoints.ts
import { wrapCall } from "@/transport/http"
import type { DraftItemType } from "@/lib/whatsappDraft"
import type {
  RecordWhatsAppMessagePayload,
  WhatsAppHistory,
  WhatsAppRecipient,
} from "@/types/whatsappMessage.types"

export const WhatsAppMessageEndpoints = {
  history: (type: DraftItemType, id: string) =>
    wrapCall<WhatsAppHistory>("GET", "/api/v1/whatsapp-messages", { type, id }),
  recipients: (type: DraftItemType, id: string) =>
    wrapCall<WhatsAppRecipient[]>("GET", "/api/v1/whatsapp-messages/recipients", { type, id }),
  record: (payload: RecordWhatsAppMessagePayload) =>
    wrapCall<null>("POST", "/api/v1/whatsapp-messages", payload as unknown as Record<string, unknown>),
}
