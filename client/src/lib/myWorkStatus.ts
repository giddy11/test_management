// lib/myWorkStatus.ts — which statuses the My work list offers for an item.
// The same transition rules as each item's own status menu (lib/enums.ts, the
// ticket stages in types/feedback.types.ts); the server's statusAccess says how
// much of that the person may use, and the API checks again on every change.
import {
  BUG_STATUSES,
  BUG_STATUS_META,
  FEATURE_REQUEST_STATUSES,
  FEATURE_REQUEST_STATUS_META,
  isBugStatusSelectable,
  isFeatureRequestFinal,
  isFeatureRequestStatusSelectable,
  type BugStatus,
  type FeatureRequestStatus,
} from "@/lib/enums"
import { FEEDBACK_STATUSES, FEEDBACK_STATUS_LABELS, type FeedbackStatus } from "@/types/feedback.types"
import type { WorkItem } from "@/types/myWork.types"

export interface StatusChoice {
  value: string
  label: string
  /** Greyed out when false: it isn't a move this item can make from where it is. */
  allowed: boolean
}

// What the assignee who doesn't lead the project may hand it back as.
const REVIEW_STATUS = { bug: "Fixed", feature_request: "ready_for_review" } as const

/** The statuses to offer for an item, or null when its status isn't changed from the list. */
export function statusChoices(item: Pick<WorkItem, "kind" | "status" | "statusAccess">): StatusChoice[] | null {
  const access = item.statusAccess
  if (!access) return null
  switch (item.kind) {
    case "bug": {
      const current = item.status as BugStatus
      if (!BUG_STATUSES.includes(current)) return null
      return BUG_STATUSES.map((s) => ({
        value: s,
        label: BUG_STATUS_META[s].label,
        allowed: s === current || (access === "review" ? s === REVIEW_STATUS.bug : isBugStatusSelectable(current, s)),
      }))
    }
    case "feature_request": {
      const current = item.status as FeatureRequestStatus
      if (!FEATURE_REQUEST_STATUSES.includes(current) || isFeatureRequestFinal(current)) return null
      return FEATURE_REQUEST_STATUSES.map((s) => ({
        value: s,
        label: FEATURE_REQUEST_STATUS_META[s].label,
        allowed:
          s === current ||
          (access === "review" ? s === REVIEW_STATUS.feature_request : isFeatureRequestStatusSelectable(current, s)),
      }))
    }
    case "ticket": {
      // Tickets go one stage at a time, and the last stage is final.
      const at = FEEDBACK_STATUSES.indexOf(item.status as FeedbackStatus)
      if (at < 0 || at === FEEDBACK_STATUSES.length - 1) return null
      return FEEDBACK_STATUSES.map((s, i) => ({
        value: s,
        label: FEEDBACK_STATUS_LABELS[s],
        allowed: i === at || i === at + 1,
      }))
    }
    default:
      return null
  }
}

/** Whether the list lets this item's status be changed (so it can be ticked for a bulk change). */
export const isStatusEditable = (item: Pick<WorkItem, "kind" | "status" | "statusAccess">): boolean =>
  statusChoices(item) !== null

/**
 * Of these items, who can go to `status` and who can't (already there, or not a move
 * from where it is: statuses mostly only go forward). The API still judges each one.
 */
export function bulkPlan(items: WorkItem[], status: string): { movable: WorkItem[]; skipped: WorkItem[] } {
  const movable: WorkItem[] = []
  const skipped: WorkItem[] = []
  for (const item of items) {
    const choice = statusChoices(item)?.find((c) => c.value === status)
    if (choice?.allowed && item.status !== status) movable.push(item)
    else skipped.push(item)
  }
  return { movable, skipped }
}

/** The statuses to offer for a selection of one kind, each with how many of them could move there. */
export function bulkChoices(items: WorkItem[]): (StatusChoice & { count: number })[] {
  const all = items.length ? statusChoices(items[0]) : null
  return (all ?? []).map((c) => ({ ...c, count: bulkPlan(items, c.value).movable.length }))
}

/** The status an assignee hands an item back as, for the "review" level of access. */
export const reviewStatusOf = (kind: WorkItem["kind"]): string | undefined =>
  kind === "bug" || kind === "feature_request" ? REVIEW_STATUS[kind] : undefined
