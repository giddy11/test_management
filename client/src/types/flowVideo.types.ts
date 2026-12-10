// types/flowVideo.types.ts — mirrors server/modules/flowVideo (dto/flowVideo.dto.js).

// A screen recording of someone doing a flow, shared to the project from the
// Chrome/Edge extension, so anyone on it can watch how something is done.
export interface FlowVideo {
  id: string
  projectId: string
  title: string
  description: string | null
  pageUrl: string | null
  durationSeconds: number | null
  fileName: string
  fileUrl: string
  mimeType: string
  fileSizeBytes: number
  createdById: string | null
  createdByName: string | null
  createdAt: string
}

export interface CreateFlowVideoPayload {
  projectId: string
  title: string
  description?: string
  durationSeconds?: number
  file: File
}

export interface MoveFlowVideoPayload {
  projectId: string
}

export interface UpdateFlowVideoPayload {
  title?: string
  description?: string | null
}
