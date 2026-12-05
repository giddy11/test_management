// endpoints/ticketAgent.endpoints.ts — code diagnoses the VS Code extension
// recorded on customer tickets (/api/v1/ticket-agent). The web app only reads these.
import { wrapCall } from "@/transport/http"
import type { LatestTicketDiagnosis, TicketDiagnosis } from "@/types/ticketDiagnosis.types"

export const TicketAgentEndpoints = {
  history: (feedbackId: string, limit = 20) =>
    wrapCall<TicketDiagnosis[]>("GET", `/api/v1/ticket-agent/tickets/${feedbackId}/diagnoses?limit=${limit}`),
  latest: (projectId: string) =>
    wrapCall<LatestTicketDiagnosis[]>("GET", `/api/v1/ticket-agent/diagnoses?projectId=${encodeURIComponent(projectId)}`),
}
