// types/featureRequest.types.ts
import type { FeatureRequestStatus } from "@/lib/enums"
import type { CommentMention, CommentReactionSummary } from "@/lib/commentThreads"

export interface FeatureRequest {
  id: string
  referenceCode: string
  projectId: string
  title: string
  description: string
  status: FeatureRequestStatus
  category: string | null
  module: string | null
  referenceLinks: string[]
  submittedBy: { id: string; name: string } | null
  assignedTo: { id: string; name: string; deactivated?: boolean } | null
  upvoteCount: number
  hasVoted: boolean
  commentCount: number
  adminResponse: string | null
  statusUpdatedAt: string | null
  // Where a Paused request was paused from — the earliest stage it can resume at.
  pausedFrom?: FeatureRequestStatus | null
  // Explicit work order — 1 is tackled first, then 2, 3, ... Null means no
  // priority set, and those requests sort after every prioritized one.
  // Team leads/admins only.
  priority: number | null
  createdAt: string
}

// Which field the request list's search box is matched against.
export type FeatureRequestSearchField = "title" | "reporter" | "assignee"

// One status the request has entered, oldest first.
export interface FeatureRequestStatusHistoryEntry {
  status: FeatureRequestStatus
  enteredAt: string
  // Who made the move — null for entries from before that was tracked.
  actor: { id: string; name: string } | null
}

export interface FeatureRequestComment {
  id: string
  featureRequestId: string
  parentId: string | null
  author: { id: string; name: string } | null
  body: string
  editedAt: string | null
  reactions: CommentReactionSummary
  mentions: CommentMention[]
  createdAt: string
}

export interface CreateFeatureRequestPayload {
  projectId: string
  title: string
  description: string
  category?: string
  module?: string
  referenceLinks?: string[]
}

export interface FeatureRequestAttachment {
  id: string
  featureRequestId: string
  fileName: string
  fileUrl: string
  mimeType: string
  fileSizeBytes: number
  createdAt: string
}

// PATCH /feature-requests/:id takes triage fields (status/response/assignee —
// managers only) and/or corrections to the write-up itself (submitter or a
// manager). Optional text is nullable so a mistaken value can be cleared.
export interface UpdateFeatureRequestStatusPayload {
  status?: FeatureRequestStatus
  adminResponse?: string | null
  assignedToId?: string | null
  title?: string
  description?: string
  category?: string | null
  module?: string | null
  referenceLinks?: string[] | null
  priority?: number | null
}

// Re-files a request under the project it should have been submitted to.
// assignedToId is the assignee on the NEW project: left out, the current assignee
// stays if they are on it (otherwise it is unassigned); null unassigns on purpose.
export interface MoveFeatureRequestPayload {
  projectId: string
  assignedToId?: string | null
}

export interface VoteResult {
  voted: boolean
  upvoteCount: number
}
