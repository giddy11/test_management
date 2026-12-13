// types/bug.types.ts
import type { BugSeverity, BugPriority, BugStatus } from "@/lib/enums"
import type { CommentMention, CommentReactionSummary } from "@/lib/commentThreads"

export interface Bug {
  id: string
  referenceCode: string
  projectId: string
  title: string
  description: string
  stepsToReproduce: string[]
  expectedBehavior: string | null
  actualBehavior: string | null
  environment: string | null
  severity: BugSeverity
  priority: BugPriority
  status: BugStatus
  testCaseId: string | null
  testRunId: string | null
  reportedBy: { id: string; name: string } | null
  assignedTo: { id: string; name: string; deactivated?: boolean } | null
  resolvedAt: string | null
  closedAt: string | null
  statusUpdatedAt: string | null
  // Where a Paused bug was paused from — the earliest status it can resume at.
  pausedFrom?: BugStatus | null
  commentCount: number
  // Explicit fix order — 1 is tackled first, then 2, 3, ... Null means no
  // order set, and those bugs sort after every ordered one. Not the same as
  // `priority` above (Low/Medium/High/Urgent urgency). Team leads/admins only.
  fixOrder: number | null
  createdAt: string
}

// Which field the bug list's search box is matched against.
export type BugSearchField = "title" | "reporter" | "assignee" | "suite"

// One status the bug has entered, oldest first (a reopened bug repeats stages).
export interface BugStatusHistoryEntry {
  status: BugStatus
  enteredAt: string
  // Who made the move — null for entries from before that was tracked.
  actor: { id: string; name: string } | null
}

export interface BugComment {
  id: string
  bugId: string
  // Flat, one-level threading — null for a root comment, otherwise the id of
  // the root comment it replies to.
  parentId: string | null
  author: { id: string; name: string } | null
  body: string
  editedAt: string | null
  reactions: CommentReactionSummary
  mentions: CommentMention[]
  createdAt: string
}

export interface BugAttachment {
  id: string
  bugId: string
  fileName: string
  fileUrl: string
  mimeType: string
  fileSizeBytes: number
  createdAt: string
}

export interface CreateBugPayload {
  projectId: string
  title: string
  description: string
  stepsToReproduce?: string[]
  expectedBehavior?: string
  actualBehavior?: string
  environment?: string
  severity?: BugSeverity
  priority?: BugPriority
  testCaseId?: string
  testRunId?: string
}

// POST /bugs/:id/move — re-files a bug under another project. assignedToId is the
// assignee on the NEW project: left out, the current one stays when they are on it
// (otherwise the bug is unassigned); null unassigns on purpose.
export interface MoveBugPayload {
  projectId: string
  assignedToId?: string | null
}

// PATCH /bugs/:id takes triage fields (managers only) and/or corrections to the
// report itself (reporter or manager). Optional text is nullable so it can be cleared.
export interface ManageBugPayload {
  status?: BugStatus
  severity?: BugSeverity
  priority?: BugPriority
  assignedToId?: string | null
  title?: string
  description?: string
  stepsToReproduce?: string[]
  expectedBehavior?: string | null
  actualBehavior?: string | null
  environment?: string | null
  testCaseId?: string | null
  fixOrder?: number | null
}
