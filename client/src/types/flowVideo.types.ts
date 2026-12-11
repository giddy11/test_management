// types/flowVideo.types.ts — mirrors server/modules/flowVideo (dto/flowVideo.dto.js).
import type { TicketRef, TicketType } from "@/types/ticketLink.types"

// A bug, feature request or ticket that a video shows.
export interface FlowVideoLink {
  linkId: string
  // The item on the other end: "BF-…", "FR-…" or "TKT-…", with its title and status.
  ticket: TicketRef
  linkedAt: string
  linkedById: string | null
  linkedBy: string | null
}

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
  // What it is linked to. On the project's list; a video that was just changed
  // or moved comes back without, so read it as `links ?? []`.
  links?: FlowVideoLink[]
}

export interface AddFlowVideoLinkPayload {
  itemType: TicketType
  itemId: string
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
