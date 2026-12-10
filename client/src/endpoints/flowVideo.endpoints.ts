// endpoints/flowVideo.endpoints.ts — flow videos (/api/v1/flow-videos).
// They're recorded in the web app (or the browser extension) or uploaded as a
// file; the web app lists, plays, renames and deletes them.
import { uploadWithFields, wrapCall } from "@/transport/http"
import type { CreateFlowVideoPayload, FlowVideo, MoveFlowVideoPayload, UpdateFlowVideoPayload } from "@/types/flowVideo.types"

export const FlowVideoEndpoints = {
  fetchAll: (projectId: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos", { projectId }),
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
}
