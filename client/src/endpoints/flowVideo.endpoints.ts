// endpoints/flowVideo.endpoints.ts — flow videos (/api/v1/flow-videos).
// They're recorded in the web app (or the browser extension) or uploaded as a
// file; the web app lists, plays, renames and deletes them.
import { BULK_TIMEOUT_MS, uploadWithFields, wrapCall } from "@/transport/http"
import type {
  AddFlowVideoLinkPayload,
  CreateFlowVideoPayload,
  FlowVideo,
  FlowVideoLink,
  MoveFlowVideoPayload,
  UpdateFlowVideoPayload,
} from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"

export const FlowVideoEndpoints = {
  fetchAll: (projectId: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos", { projectId }),
  // The videos linked to one bug, feature request or ticket.
  fetchLinkedTo: (type: TicketType, id: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos/linked", { type, id }),
  // Say a video shows a bug, feature request or ticket of its project, and take that back.
  addLink: (id: string, payload: AddFlowVideoLinkPayload) =>
    wrapCall<FlowVideoLink>("POST", `/api/v1/flow-videos/${id}/links`, payload as unknown as Record<string, unknown>),
  removeLink: (id: string, linkId: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}/links/${linkId}`),
  create: ({ file, durationSeconds, description, ...fields }: CreateFlowVideoPayload, onProgress?: (fraction: number) => void) =>
    uploadWithFields<FlowVideo>(
      "/api/v1/flow-videos",
      file,
      {
        ...fields,
        ...(description ? { description } : {}),
        ...(durationSeconds ? { durationSeconds: String(Math.round(durationSeconds)) } : {}),
      },
      "video",
      // Up to 100 MB on a slow connection.
      { timeoutMs: 15 * 60_000, onProgress }
    ),
  update: (id: string, payload: UpdateFlowVideoPayload) =>
    wrapCall<FlowVideo>("PATCH", `/api/v1/flow-videos/${id}`, payload as Record<string, unknown>),
  // Switch a video to the project it should have been shared to.
  move: (id: string, payload: MoveFlowVideoPayload) =>
    wrapCall<FlowVideo>("POST", `/api/v1/flow-videos/${id}/move`, payload as unknown as Record<string, unknown>),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}`),
  // Several of a project's videos at once; the ones the caller may not delete are skipped.
  removeMany: (projectId: string, ids: string[]) =>
    wrapCall<{ deleted: number; skipped: number }>("POST", "/api/v1/flow-videos/bulk-delete", { projectId, ids }, { timeoutMs: BULK_TIMEOUT_MS }),
}
