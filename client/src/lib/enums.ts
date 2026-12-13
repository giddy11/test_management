// lib/enums.ts — domain enums mirrored from the backend, with display metadata.

export const TC_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const
export type TcPriority = (typeof TC_PRIORITIES)[number]

export const TC_STATUSES = ["Draft", "Active", "Deprecated"] as const
export type TcStatus = (typeof TC_STATUSES)[number]

export const RUN_STATUSES = ["in_progress", "completed"] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

export const RESULT_STATUSES = ["pass", "fail", "blocked", "skipped"] as const
export type ResultStatus = (typeof RESULT_STATUSES)[number]

// Tailwind badge classes per status — used across cards, tables and charts legends.
export const PRIORITY_BADGE: Record<TcPriority, string> = {
  Low: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  Medium: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  High: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  Critical: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
}

export const STATUS_BADGE: Record<TcStatus, string> = {
  Draft: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  Active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  Deprecated: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 line-through",
}

export const RESULT_META: Record<
  ResultStatus | "pending",
  { label: string; color: string; badge: string }
> = {
  pass: { label: "Pass", color: "#22c55e", badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  fail: { label: "Fail", color: "#ef4444", badge: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" },
  blocked: { label: "Blocked", color: "#f59e0b", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  skipped: { label: "Skipped", color: "#94a3b8", badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
  pending: { label: "Not Run", color: "#64748b", badge: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" },
}

export const FEATURE_REQUEST_STATUSES = [
  "new",
  "under_review",
  "planned",
  "in_progress",
  "paused",
  "ready_for_review",
  "done",
  "rejected",
] as const
export type FeatureRequestStatus = (typeof FEATURE_REQUEST_STATUSES)[number]

export const FEATURE_REQUEST_STATUS_META: Record<FeatureRequestStatus, { label: string; badge: string }> = {
  new: { label: "New", badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  under_review: { label: "Under Review", badge: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  planned: { label: "Planned", badge: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  in_progress: { label: "In Progress", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  ready_for_review: { label: "Ready For Review", badge: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300" },
  done: { label: "Done", badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  rejected: { label: "Rejected", badge: "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400 line-through" },
  paused: { label: "Paused", badge: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300" },
}

// Feature requests only move forward through these stages. "rejected" is an exit
// from any open stage rather than a step in the sequence. Done is final; a
// Rejected request can be reopened to any open stage (not straight to Done).
// "paused" is a hold rather than a stage: it is entered from a stage still being
// worked and left again for the stage it was paused from (`pausedFrom`) or later.
// Mirrors assertValidStatusTransition in the API's featureRequest.service.js.
const FEATURE_REQUEST_STAGES: readonly FeatureRequestStatus[] = ["new", "under_review", "planned", "in_progress", "ready_for_review", "done"]

// Only Done can't be undone — Rejected can be reopened (see below).
export const isFeatureRequestFinal = (s: FeatureRequestStatus) => s === "done"

// A request can be put on hold while it is still being worked: not once it waits
// on its submitter's review, and not when it is Done or Rejected.
export const isFeatureRequestPausable = (s: FeatureRequestStatus) =>
  s === "new" || s === "under_review" || s === "planned" || s === "in_progress"

// The stage a request stands at for what it may do: a paused one stands where it
// was paused from. Mirrors stageOf in the API's featureRequest.service.js.
export const featureRequestStage = (s: FeatureRequestStatus, pausedFrom?: FeatureRequestStatus | null): FeatureRequestStatus =>
  s === "paused" ? pausedFrom ?? "new" : s

// Whether `candidate` may be chosen for a request currently at `current`. `pausedFrom`
// is where a paused request was paused from — the earliest stage it can resume at.
export function isFeatureRequestStatusSelectable(
  current: FeatureRequestStatus,
  candidate: FeatureRequestStatus,
  pausedFrom?: FeatureRequestStatus | null
): boolean {
  if (candidate === current) return true
  if (candidate === "paused") return isFeatureRequestPausable(current)
  if (current === "paused") {
    const from = featureRequestStage(current, pausedFrom)
    return candidate === from || candidate === "rejected" || FEATURE_REQUEST_STAGES.indexOf(candidate) > FEATURE_REQUEST_STAGES.indexOf(from)
  }
  if (current === "rejected") return candidate !== "done"
  if (isFeatureRequestFinal(current)) return false
  if (candidate === "rejected") return true
  return FEATURE_REQUEST_STAGES.indexOf(candidate) > FEATURE_REQUEST_STAGES.indexOf(current)
}

// Assigning someone only makes sense once the request is past "new" and hasn't
// been rejected. Mirrors assertCanAssignFeatureRequest in the API's featureRequest.service.js.
export function isFeatureRequestAssignable(status: FeatureRequestStatus, pausedFrom?: FeatureRequestStatus | null): boolean {
  return FEATURE_REQUEST_STAGES.indexOf(featureRequestStage(status, pausedFrom)) >= FEATURE_REQUEST_STAGES.indexOf("under_review")
}

// Work can't be tracked against nobody — a request being reviewed, built, or
// ready for someone to review must have someone on it. Mirrors
// assertFeatureRequestHasAssignee in the API's featureRequest.service.js.
export function isFeatureRequestAssigneeRequired(status: FeatureRequestStatus): boolean {
  return status === "under_review" || status === "in_progress" || status === "ready_for_review"
}

// The write-up (title, description, category, module, reference links) can
// only be corrected before work on it starts; once it's In Progress — or past
// it: Done/Rejected — it's locked for everyone. Status/response/assignee are
// unaffected. Mirrors assertFeatureRequestContentEditable in the API's
// featureRequest.service.js.
export function isFeatureRequestEditable(status: FeatureRequestStatus, pausedFrom?: FeatureRequestStatus | null): boolean {
  const stage = featureRequestStage(status, pausedFrom)
  return stage === "new" || stage === "under_review" || stage === "planned"
}

export const BUG_SEVERITIES = ["Trivial", "Minor", "Major", "Critical"] as const
export type BugSeverity = (typeof BUG_SEVERITIES)[number]

export const BUG_PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const
export type BugPriority = (typeof BUG_PRIORITIES)[number]

export const BUG_STATUSES = ["Open", "In Progress", "Paused", "Fixed", "Verified", "Closed", "Reopened"] as const
export type BugStatus = (typeof BUG_STATUSES)[number]

export const BUG_SEVERITY_BADGE: Record<BugSeverity, string> = {
  Trivial: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  Minor: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  Major: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  Critical: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
}

export const BUG_PRIORITY_BADGE: Record<BugPriority, string> = {
  Low: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  Medium: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  High: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  Urgent: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
}

export const BUG_STATUS_META: Record<BugStatus, { label: string; badge: string }> = {
  Open: { label: "Open", badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  "In Progress": { label: "In Progress", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  Fixed: { label: "Fixed", badge: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  Verified: { label: "Verified", badge: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300" },
  Closed: { label: "Closed", badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  Reopened: { label: "Reopened", badge: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" },
  Paused: { label: "Paused", badge: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300" },
}

// Bugs only move forward through these stages. "Reopened" is the one way back —
// a fixed bug resurfaces — and re-enters the sequence just before In Progress.
// "Paused" is a hold rather than a stage: it is entered from a status still waiting
// on a fix and left again for the status it was paused from (`pausedFrom`) or later.
// Mirrors assertValidStatusTransition in the API's bug.service.js.
const BUG_STAGES: readonly BugStatus[] = ["Open", "In Progress", "Fixed", "Verified", "Closed"]
const bugRank = (s: BugStatus) => (s === "Reopened" ? 0.5 : BUG_STAGES.indexOf(s))

// A bug can be put on hold while it still waits on a fix; once it is declared
// fixed it waits on someone's review, which is not a hold.
export const isBugPausable = (s: BugStatus) => s === "Open" || s === "In Progress" || s === "Reopened"

// The status a bug stands at for what it may do: a paused one stands where it was
// paused from. Mirrors stageOf in the API's bug.service.js.
export const bugStage = (s: BugStatus, pausedFrom?: BugStatus | null): BugStatus => (s === "Paused" ? pausedFrom ?? "Open" : s)

// Whether `candidate` may be chosen for a bug currently at `current`. `pausedFrom` is
// where a paused bug was paused from — the earliest status it can resume at.
export function isBugStatusSelectable(current: BugStatus, candidate: BugStatus, pausedFrom?: BugStatus | null): boolean {
  if (candidate === current) return true
  if (candidate === "Paused") return isBugPausable(current)
  if (current === "Paused") {
    const from = bugStage(current, pausedFrom)
    if (candidate === from) return true
    return candidate !== "Reopened" && bugRank(candidate) > bugRank(from)
  }
  if (candidate === "Reopened") return current === "Fixed" || current === "Verified" || current === "Closed"
  return bugRank(candidate) > bugRank(current)
}

// A bug's report (title, description, steps, …) can only be corrected while the
// bug is Open or Reopened; once work starts it is locked for everyone. Triage —
// status, severity, priority, assignee — is unaffected. Mirrors assertReportEditable
// in the API's bug.service.js.
export function isBugReportEditable(status: BugStatus, pausedFrom?: BugStatus | null): boolean {
  const stage = bugStage(status, pausedFrom)
  return stage === "Open" || stage === "Reopened"
}

// Work can't be tracked against nobody — a bug being worked on must have someone
// on it. Mirrors assertBugHasAssignee in the API's bug.service.js.
export function isBugAssigneeRequired(status: BugStatus): boolean {
  return status === "In Progress"
}

// ── Activity log ─────────────────────────────────────────────────────────────

export const AUDIT_SEVERITIES = ["critical", "warning", "info"] as const
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number]

// Mirrors severity.catalog.js on the API: info is routine, warning is sensitive
// or hard to reverse, critical changes who can do what or destroys something.
export const AUDIT_SEVERITY_META: Record<AuditSeverity, { label: string; badge: string }> = {
  critical: { label: "Critical", badge: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" },
  warning: { label: "Warning", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  info: { label: "Info", badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
}

// The entity types the services instrument, as the record-type filter offers
// them. Keep in step with the `entityType` values passed to ActivityService.log.
export const AUDIT_RECORD_TYPES: { value: string; label: string }[] = [
  { value: "project", label: "Projects" },
  { value: "suite", label: "Test suites" },
  { value: "test_case", label: "Test cases" },
  { value: "test_run", label: "Test runs" },
  { value: "test_run_result", label: "Test results" },
  { value: "bug", label: "Bugs" },
  { value: "feature_request", label: "Feature requests" },
  { value: "feedback", label: "Support tickets" },
  { value: "client_company", label: "Client companies" },
  { value: "role", label: "Roles" },
  { value: "user", label: "Team members" },
]

// The app-wide role recorded on each entry at the time it was written.
export const AUDIT_ACTOR_ROLE_LABELS: Record<string, string> = {
  superadmin: "Platform owner",
  admin: "Administrator",
  user: "Team member",
  it_support: "IT support",
}
