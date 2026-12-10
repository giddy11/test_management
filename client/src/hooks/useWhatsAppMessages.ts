// hooks/useWhatsAppMessages.ts — how many WhatsApp messages have been opened from an item.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { WhatsAppMessageEndpoints } from "@/endpoints/whatsappMessage.endpoints"
import { ApiError } from "@/transport/http"
import type { DraftItemType } from "@/lib/whatsappDraft"
import type { RecordWhatsAppMessagePayload } from "@/types/whatsappMessage.types"

const WHATSAPP_MESSAGES_KEY = ["whatsapp-messages"] as const

export function useWhatsAppMessages(type: DraftItemType, id: string) {
  return useQuery({
    queryKey: [...WHATSAPP_MESSAGES_KEY, type, id],
    queryFn: async () => {
      const res = await WhatsAppMessageEndpoints.history(type, id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(id),
  })
}

// Called as WhatsApp opens, so it must never get in the way: the caller fires it
// and moves on, and a failure just means that one message isn't counted.
export function useRecordWhatsAppMessage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: RecordWhatsAppMessagePayload) => {
      const res = await WhatsAppMessageEndpoints.record(payload)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onSuccess: (_res, payload) =>
      qc.invalidateQueries({ queryKey: [...WHATSAPP_MESSAGES_KEY, payload.type, payload.id] }),
  })
}
