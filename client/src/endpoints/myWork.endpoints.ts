// endpoints/myWork.endpoints.ts
import { wrapCall } from "@/transport/http"
import type { WorkItem, WorkListParams, WorkSummary } from "@/types/myWork.types"

export const MyWorkEndpoints = {
  summary: () => wrapCall<WorkSummary>("GET", "/api/v1/my-work/summary"),
  list: (params: WorkListParams) =>
    wrapCall<WorkItem[]>("GET", "/api/v1/my-work", params as unknown as Record<string, unknown>),
}
