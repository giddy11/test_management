import { useQuery } from "@tanstack/react-query"
import { TicketAgentEndpoints } from "@/endpoints/ticketAgent.endpoints"
import { ApiError } from "@/transport/http"
import type { LatestTicketDiagnosis } from "@/types/ticketDiagnosis.types"

const KEY = "ticket-diagnoses"

// Every code diagnosis of this ticket, newest first.
export function useTicketDiagnoses(feedbackId: string) {
  return useQuery({
    queryKey: [KEY, "history", feedbackId],
    queryFn: async () => {
      const res = await TicketAgentEndpoints.history(feedbackId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(feedbackId),
    // An older server without code diagnosis: just show nothing.
    retry: false,
  })
}

// The latest diagnosis of every ticket in the project, by ticket id.
export function useLatestTicketDiagnoses(projectId: string) {
  return useQuery({
    queryKey: [KEY, "latest", projectId],
    queryFn: async () => {
      const res = await TicketAgentEndpoints.latest(projectId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      const byTicket: Record<string, LatestTicketDiagnosis> = {}
      for (const d of res.data ?? []) byTicket[d.feedbackId] = d
      return byTicket
    },
    enabled: Boolean(projectId),
    retry: false,
  })
}
