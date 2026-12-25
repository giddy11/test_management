import type { CommentMention } from "@/lib/commentThreads"

export type FeedbackType = "feature_request" | "bug" | "complaint" | "compliment"

// Where a ticket came in from — the public form, or a WhatsApp widget that
// logged it just before handing the person off to WhatsApp.
// "extension": a customer's report from the ServiceDesk4u browser extension.
export type FeedbackChannel = "web_form" | "whatsapp" | "extension"

// Logged by a WhatsApp widget just before its wa.me hand-off (see
// WhatsAppTicketPanel). ServiceDesk4u's own in-app widget leaves out name and
// email — the server takes them from the signed-in account. On the embeddable
// widget both are optional.
export interface WhatsAppTicketPayload {
  type: FeedbackType
  message: string
  submitterName?: string
  submitterEmail?: string
  submitterPhone?: string
  pageUrl?: string
  files?: File[]
}

export interface WhatsAppTicketResult {
  id: string
  ticketCode: string
  // How many of the files sent are now on the ticket — can be fewer than were
  // sent, since one that fails to store doesn't stop the ticket.
  savedFiles: number
}

// No submitter-confirmation gate — the ticket's comment thread is how they
// flag a resolution that didn't actually hold.
export type FeedbackStatus =
  | "logged"
  | "acknowledged"
  | "assigned"
  | "investigating"
  | "resolved"
  | "closed"
  // A hold, not a stage: work is paused and can be picked up again. It sits outside
  // the sequence (see FEEDBACK_STATUSES) and remembers where it was paused from.
  | "paused"

// IT-tier lifecycle for items submitted through a client company's form —
// null for direct (project-token) submissions. Strictly sequential through
// the working stages; resolved/escalated are terminal outcomes reached only
// from "investigating". No submitter-confirmation gate — the ticket's
// comment thread is how they flag a fix that didn't actually hold.
export type SupportStatus =
  | "logged"
  | "acknowledged"
  | "investigating"
  | "resolved"
  | "escalated"

// Set by IT support when they escalate an item — tells the product team how
// urgent it is. Null until escalated.
export type FeedbackSeverity = "low" | "medium" | "high" | "critical"

export interface Feedback {
  id: string
  // Human-readable sequential id shown everywhere instead of the uuid.
  ticketNumber: number
  // Formatted "TKT-YYYYMMDD-NNN" code — display this instead of ticketNumber.
  ticketCode: string
  projectId: string
  // Present when the backend loaded the project relation (global view).
  projectName: string | null
  clientCompanyId: string | null
  clientCompanyName: string | null
  supportStatus: SupportStatus | null
  supportResponse: string | null
  supportResolvedAt: string | null
  escalatedAt: string | null
  escalatedByName: string | null
  // Set by an IT support lead to route this item to a specific teammate —
  // independent of supportStatus.
  assignedSupporterId: string | null
  assignedSupporterName: string | null
  severity: FeedbackSeverity | null
  // Set once IT support has told the original end user an escalated item was
  // fixed — a deliberate relay step, not automatic. Null until they do.
  submitterNotifiedAt: string | null
  type: FeedbackType
  channel: FeedbackChannel
  title: string
  description: string
  suiteName: string | null
  submitterName: string
  submitterEmail: string
  submitterPhone: string | null
  status: FeedbackStatus
  // Where a Paused ticket was paused from — the earliest stage it can resume at.
  pausedFrom?: FeedbackStatus | null
  assignees: { id: string; name: string }[]
  adminResponse: string | null
  reopenReason: string | null
  // fileName and mimeType are null on public-form screenshots, always images.
  attachments: { id: string; url: string; fileName: string | null; mimeType: string | null }[]
  // Denormalized — comments live in their own thread, see FeedbackComment below.
  commentCount: number
  statusUpdatedAt: string | null
  // The submitter's one-time satisfaction rating (1-5) — null until rated,
  // and only ratable once the ticket reads as resolved to them.
  rating: number | null
  createdAt: string
  // Set only by the cross-project (global) list: whether the viewer is an
  // admin/superadmin or this ticket's project's team lead — the per-project
  // Tickets tab decides this itself with a page-level prop instead. Null
  // there, since this list spans one project.
  canManage: boolean | null
}

export interface FeedbackCommentAttachment {
  url: string
  name: string | null
  mimeType: string | null
  bytes: number | null
}

// A message in a ticket's comment thread — either an internal staff member
// (authorId set) or the ticket's submitter (no account — authorId is null,
// authorType is "submitter"). Once a company ticket is escalated, both the
// product team AND the escalating company's IT support post as "staff" on
// the same thread — authorRole (UserRole) is how the UI tells them apart.
export interface FeedbackComment {
  id: string
  feedbackId: string
  // Flat, one-level threading — null for a root message, otherwise the id of
  // the root message it replies to.
  parentId: string | null
  authorType: "staff" | "submitter"
  authorId: string | null
  authorRole: string | null
  authorName: string
  body: string
  attachments: FeedbackCommentAttachment[]
  // Staff-to-staff only — the submitter has no account and can't be mentioned.
  mentions: CommentMention[]
  createdAt: string
}

export interface FetchFeedbackParams {
  // Omitted => cross-project view, scoped by role on the backend.
  projectId?: string
  page?: number
  limit?: number
  status?: FeedbackStatus
  type?: FeedbackType
  search?: string
  // Not yet Closed — the tab-count "pending" figure.
  pending?: boolean
}

export interface SupportQueueParams {
  page?: number
  limit?: number
  supportStatus?: SupportStatus
  type?: FeedbackType
  search?: string
  assignedSupporterId?: string
  unassigned?: boolean
}

export interface ManageFeedbackPayload {
  status?: FeedbackStatus
  assignedToIds?: string[]
  adminResponse?: string | null
}

// Re-files a ticket under another project. Whoever is assigned and isn't on the
// new project is unassigned by the API.
export interface MoveFeedbackPayload {
  projectId: string
}

export interface SubmitPublicFeedbackPayload {
  type: FeedbackType
  title: string
  description: string
  suiteName?: string
  submitterName: string
  submitterEmail: string
  submitterPhone?: string
  images?: File[]
}

export interface PublicFeedbackForm {
  projectName: string
  // Set when the form link belongs to a client company — their IT support
  // triages the submission first.
  clientCompanyName: string | null
  suites: { id: string; name: string }[]
}

// One entry per lifecycle stage entered, oldest first — used to render a
// duration-per-stage timeline. `enteredAt` of the current (last) stage marks
// where an ongoing duration is measured from.
export interface FeedbackStatusHistoryEntry {
  status: FeedbackStatus
  enteredAt: string
}

// A collapsed, customer-facing status returned by the "my tickets" lookup —
// internal triage granularity is hidden (see server's toSubmitterStatus).
export type MyTicketStatus = "received" | "in_progress" | "resolved"

export const MY_TICKET_STATUS_LABELS: Record<MyTicketStatus, string> = {
  received: "Received",
  in_progress: "In progress",
  resolved: "Resolved",
}

// One row in a submitter's own ticket history (no account — email + one-time
// code). Deliberately thinner than Feedback: no internal fields.
export interface MyTicket {
  id: string
  ticketNumber: number
  ticketCode: string
  projectName: string | null
  clientCompanyName: string | null
  type: FeedbackType
  title: string
  status: MyTicketStatus
  // The latest note that was actually emailed to this submitter, if any —
  // never the internal note IT support leaves the product team on escalation.
  note: string | null
  // The same public form this ticket originally came through (project's or
  // client company's) — null if that link has since been disabled. Lets the
  // submitter raise another ticket for the same product from here.
  feedbackToken: string | null
  // The submitter's one-time satisfaction rating (1-5) — null until rated.
  // Only ratable once `status` is "resolved" (see server's SubmitterTicketStatus).
  rating: number | null
  createdAt: string
  updatedAt: string
}

// The workflow's stages, in order. "paused" is deliberately not one of them: it is a
// hold that can be entered from a working stage and left again for the stage it was
// paused from (or the next), so it has no place in the sequence. Anything that
// walks the sequence (next stage, timeline) uses this list; anything that lists
// every status a ticket can have (filters, pickers) uses FEEDBACK_STATUS_OPTIONS.
export const FEEDBACK_STATUSES: FeedbackStatus[] = [
  "logged",
  "acknowledged",
  "assigned",
  "investigating",
  "resolved",
  "closed",
]

// Every status a ticket can have, for filters and pickers. Paused sits after the
// working stages it can be entered from.
export const FEEDBACK_STATUS_OPTIONS: FeedbackStatus[] = [
  "logged",
  "acknowledged",
  "assigned",
  "investigating",
  "paused",
  "resolved",
  "closed",
]

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  logged: "Logged",
  acknowledged: "Acknowledged",
  assigned: "Assigned",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
  paused: "Paused",
}

// A ticket can be put on hold while it is still being worked; once Resolved it is
// only waiting to be closed. Mirrors PAUSABLE_STATUSES in the API's feedback.service.ts.
export const isFeedbackPausable = (s: FeedbackStatus) =>
  s === "logged" || s === "acknowledged" || s === "assigned" || s === "investigating"

// Work can't be tracked against nobody — a ticket that is Assigned or being
// investigated must have someone on it. Mirrors ASSIGNEE_REQUIRED_STATUSES in the
// API's feedback.service.ts.
export const isFeedbackAssigneeRequired = (s: FeedbackStatus) => s === "assigned" || s === "investigating"

// The stage a ticket stands at: a paused one stands where it was paused from.
export const feedbackStage = (s: FeedbackStatus, pausedFrom?: FeedbackStatus | null): FeedbackStatus =>
  s === "paused" ? pausedFrom ?? "logged" : s

// The stage after the one the ticket stands at, if any.
export function nextFeedbackStage(s: FeedbackStatus, pausedFrom?: FeedbackStatus | null): FeedbackStatus | undefined {
  const at = FEEDBACK_STATUSES.indexOf(feedbackStage(s, pausedFrom))
  return at >= 0 ? FEEDBACK_STATUSES[at + 1] : undefined
}

// Whether `candidate` may be chosen for a ticket currently at `current`: the
// workflow is strictly sequential, so only the current stage or the very next one —
// or Paused, from a working stage. A paused ticket can resume at the stage it was
// paused from, or take the next one. Mirrors assertValidStatusTransition in the
// API's feedback.service.ts.
export function isFeedbackStatusSelectable(
  current: FeedbackStatus,
  candidate: FeedbackStatus,
  pausedFrom?: FeedbackStatus | null
): boolean {
  if (candidate === current) return true
  if (candidate === "paused") return isFeedbackPausable(current)
  return candidate === feedbackStage(current, pausedFrom) || candidate === nextFeedbackStage(current, pausedFrom)
}

export const FEEDBACK_TYPE_LABELS: Record<FeedbackType, string> = {
  feature_request: "Feature request",
  bug: "Bug",
  complaint: "Complaint",
  compliment: "Compliment",
}

export const SUPPORT_STATUSES: SupportStatus[] = [
  "logged",
  "acknowledged",
  "investigating",
  "resolved",
  "escalated",
]

// The stages a supporter advances through manually — the two terminal
// outcomes are reached via the resolve/escalate actions instead.
export const SUPPORT_PROGRESSION: SupportStatus[] = ["logged", "acknowledged", "investigating"]

export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  logged: "Logged",
  acknowledged: "Acknowledged",
  investigating: "Investigating",
  resolved: "Resolved locally",
  escalated: "Escalated",
}

export const FEEDBACK_SEVERITIES: FeedbackSeverity[] = ["low", "medium", "high", "critical"]

export const FEEDBACK_SEVERITY_LABELS: Record<FeedbackSeverity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
}
