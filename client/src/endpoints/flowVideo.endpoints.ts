// endpoints/flowVideo.endpoints.ts — flow videos (/api/v1/flow-videos).
// They're shared from the browser extension; the web app lists, plays,
// renames and deletes them.
import { wrapCall } from "@/transport/http"
import type { FlowVideo, UpdateFlowVideoPayload } from "@/types/flowVideo.types"

export const FlowVideoEndpoints = {
  fetchAll: (projectId: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos", { projectId }),
  update: (id: string, payload: UpdateFlowVideoPayload) =>
    wrapCall<FlowVideo>("PATCH", `/api/v1/flow-videos/${id}`, payload as Record<string, unknown>),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}`),
}
