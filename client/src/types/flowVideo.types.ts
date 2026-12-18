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
  // Whether it is shared outside the organisation: "anyone" = whoever has the
  // link, and how many people were invited by email. On the project's list only.
  shareAccess?: FlowVideoLinkAccess
  inviteCount?: number
}

// Who can open a video through its link, with no account: only the people invited
// by email ("restricted"), or everyone who has the link ("anyone").
export type FlowVideoLinkAccess = "restricted" | "anyone"

// One person a video was shared with by email. `url` is their own link.
export interface FlowVideoInvite {
  id: string
  email: string
  url: string
  invitedAt: string
  invitedBy: string | null
  // When their email was last sent (null: it never went out) and when they last watched.
  lastSentAt: string | null
  lastViewedAt: string | null
  viewCount: number
}

// The Share dialog's state for one video. `linkUrl` is set while access is "anyone".
export interface FlowVideoSharing {
  linkAccess: FlowVideoLinkAccess
  linkUrl: string | null
  invites: FlowVideoInvite[]
}

export interface InviteToFlowVideoPayload {
  emails: string[]
  message?: string
}

// The sharing state, and for each address whether its email went out.
export interface InviteToFlowVideoResult extends FlowVideoSharing {
  results: { email: string; emailed: boolean }[]
}

// What a share link opens, for someone with no account (the public watch page).
export interface PublicFlowVideo {
  title: string
  description: string | null
  durationSeconds: number | null
  fileUrl: string
  mimeType: string
  sharedBy: string | null
  createdAt: string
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
