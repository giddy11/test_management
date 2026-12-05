// lib/myWorkLinks.ts — where the "your work" strip and the My work page point.
import type { WorkItem, WorkKind, WorkSide, WorkState } from "@/types/myWork.types"

// The My work page, already filtered.
export function myWorkHref(filters: { side?: WorkSide; state?: WorkState; kind?: WorkKind } = {}): string {
  const params = new URLSearchParams()
  if (filters.side) params.set("side", filters.side)
  if (filters.state) params.set("state", filters.state)
  if (filters.kind) params.set("kind", filters.kind)
  const query = params.toString()
  return query ? `/my-work?${query}` : "/my-work"
}

// Where one item opens. Tickets have no page of their own: the All tickets
// list finds one by its code.
export function workItemHref(item: Pick<WorkItem, "kind" | "id" | "code" | "projectId">): string {
  switch (item.kind) {
    case "ticket":
      return `/all-feedback?q=${encodeURIComponent(item.code ?? "")}`
    case "bug":
      return `/projects/${item.projectId}/bugs/${item.id}`
    case "feature_request":
      return `/projects/${item.projectId}/feature-requests/${item.id}`
    case "it_request":
      return `/requests/${item.id}`
    case "guide":
      return `/projects/${item.projectId}/guides/${item.id}`
  }
}
