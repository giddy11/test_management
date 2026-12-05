// types/myWork.types.ts — the signed-in person's own work (mirrors
// server/modules/myWork): what is assigned to them and what they reported.

export const WORK_KINDS = ["ticket", "bug", "feature_request", "it_request"] as const
export type WorkKind = (typeof WORK_KINDS)[number]
export type WorkSide = "assigned" | "reported"
/** open: still needs work. waiting: waiting on YOU (reported side only). done: finished. */
export type WorkState = "open" | "waiting" | "done"

export interface KindCounts {
  kind: WorkKind
  open: number
  waiting: number
  done: number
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
  code: string
  title: string
  status: string
  projectId: string | null
  projectName: string | null
  createdAt: string
  updatedAt: string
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
}
