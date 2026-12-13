// types/myWork.types.ts — the signed-in person's own work (mirrors
// server/modules/myWork): what is assigned to them and what they reported.

export const WORK_KINDS = ["ticket", "bug", "feature_request", "it_request", "guide"] as const
export type WorkKind = (typeof WORK_KINDS)[number]
export type WorkSide = "assigned" | "reported"
/**
 * open: still needs work. waiting: waiting on YOU (reported side only). paused: put on hold, so
 * neither open nor done. done: finished.
 */
export type WorkState = "open" | "waiting" | "paused" | "done"
export type StatusAccess = "any" | "review" | null

export interface KindCounts {
  kind: WorkKind
  open: number
  waiting: number
  done: number
  /** Put on hold. Only sent for a kind that has something paused, so read it as `?? 0`. */
  paused?: number
}

/** Only kinds with at least one item are listed. */
export interface WorkSummary {
  assigned: KindCounts[]
  reported: KindCounts[]
}

export interface WorkItem {
  kind: WorkKind
  state: WorkState
  id: string
  /** "BF-20261128-014", "SR-000123"…; null for a testing guide. */
  code: string | null
  title: string
  /**
   * The item's own status. A testing guide's is worked out: not_started | in_progress | retest | done
   * for one assigned to you; not_started | testing | needs_update | done for one you wrote.
   */
  status: string
  /**
   * What you may do to its status from the list: "any" moves it through its lifecycle, "review" only
   * hands it back for review (an assignee who doesn't lead the project), none leaves it to its own page.
   */
  statusAccess?: StatusAccess
  // Where a Paused bug, feature request or ticket was paused from — the earliest
  // status it can resume at. Null for everything else.
  pausedFrom?: string | null
  projectId: string | null
  projectName: string | null
  createdAt: string
  updatedAt: string
  /** Testing guides assigned to you: the steps given to you, and how many carry your result. */
  steps: { done: number; total: number } | null
  /** Testing guides you wrote: the testers you asked, and how many have finished. */
  testers?: { done: number; total: number } | null
  /** Testing guides: "finish by", YYYY-MM-DD; for one you wrote, the nearest among testers still going. */
  dueDate: string | null
}

export interface WorkListParams {
  side: WorkSide
  kind?: WorkKind
  state?: WorkState
  page?: number
  limit?: number
}

export const WORK_KIND_LABELS: Record<WorkKind, { one: string; many: string }> = {
  ticket: { one: "Ticket", many: "Tickets" },
  bug: { one: "Bug", many: "Bugs" },
  feature_request: { one: "Feature request", many: "Feature requests" },
  it_request: { one: "IT request", many: "IT requests" },
  guide: { one: "Testing guide", many: "Testing guides" },
}
