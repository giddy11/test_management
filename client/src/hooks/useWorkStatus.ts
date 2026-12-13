// hooks/useWorkStatus.ts — change the status of items from the My work list:
// one at a time (the menu on a row) or several at once (the bulk bar).
//
// Both go through applyWorkStatus, which makes the same calls as each item's own
// status menu, so history, notifications and the submitter's email still happen.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { BugEndpoints } from "@/endpoints/bug.endpoints"
import { FeatureRequestEndpoints } from "@/endpoints/featureRequest.endpoints"
import { FeedbackEndpoints } from "@/endpoints/feedback.endpoints"
import { ReviewPromptEndpoints } from "@/endpoints/reviewPrompt.endpoints"
import { BUGS_KEY } from "@/hooks/useBugs"
import { FEATURE_REQUESTS_KEY } from "@/hooks/useFeatureRequests"
import { FEEDBACK_KEY } from "@/hooks/useFeedback"
import { MY_WORK_KEY } from "@/hooks/useMyWork"
import { reviewStatusOf } from "@/lib/myWorkStatus"
import { ApiError } from "@/transport/http"
import type { BugStatus, FeatureRequestStatus } from "@/lib/enums"
import type { FeedbackStatus } from "@/types/feedback.types"
import type { WorkItem } from "@/types/myWork.types"
import type { ReviewItemType } from "@/types/reviewPrompt.types"

type Target = Pick<WorkItem, "kind" | "id" | "statusAccess">

// How many go out at once. The API keeps a small pool of database connections
// (DB_POOL_MAX), and a long list shouldn't crowd out everyone else's requests.
const AT_ONCE = 3

const ensure = (res: { success: boolean; message: string; statusCode: number; errors?: unknown }) => {
  if (!res.success) throw new ApiError(res.message, res.statusCode)
}

async function applyWorkStatus(item: Target, status: string): Promise<void> {
  // An assignee who doesn't lead the project hands it back for review instead.
  if (item.statusAccess === "review" && status === reviewStatusOf(item.kind)) {
    ensure(await ReviewPromptEndpoints.submitForReview(item.kind as ReviewItemType, item.id))
    return
  }
  switch (item.kind) {
    case "bug":
      return ensure(await BugEndpoints.manage(item.id, { status: status as BugStatus }))
    case "feature_request":
      return ensure(await FeatureRequestEndpoints.updateStatus(item.id, { status: status as FeatureRequestStatus }))
    case "ticket":
      return ensure(await FeedbackEndpoints.manage(item.id, { status: status as FeedbackStatus }))
    default:
      throw new Error("This kind of item is changed on its own page")
  }
}

// What every list that counts by status needs to hear about.
function refreshAfter(qc: QueryClient) {
  for (const key of [BUGS_KEY, FEATURE_REQUESTS_KEY, FEEDBACK_KEY]) void qc.invalidateQueries({ queryKey: [key] })
  void qc.invalidateQueries({ queryKey: MY_WORK_KEY })
}

export const messageOf = (e: unknown, fallback = "Failed to update status") =>
  e instanceof ApiError ? e.message : fallback

export function useChangeWorkStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ item, status }: { item: Target; status: string }) => applyWorkStatus(item, status),
    onSettled: () => refreshAfter(qc),
  })
}

export interface BulkStatusResult {
  moved: number
  failed: { item: WorkItem; message: string }[]
}

// Each item is judged by the API on its own, so one that can't move (someone got
// there first, an assignee is needed) fails alone and the rest still go through.
export function useChangeWorkStatusMany() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ items, status }: { items: WorkItem[]; status: string }): Promise<BulkStatusResult> => {
      const result: BulkStatusResult = { moved: 0, failed: [] }
      for (let i = 0; i < items.length; i += AT_ONCE) {
        const batch = items.slice(i, i + AT_ONCE)
        const settled = await Promise.allSettled(batch.map((item) => applyWorkStatus(item, status)))
        settled.forEach((s, j) => {
          if (s.status === "fulfilled") result.moved += 1
          else result.failed.push({ item: batch[j], message: messageOf(s.reason) })
        })
      }
      return result
    },
    // Once for the whole batch, not once per item.
    onSettled: () => refreshAfter(qc),
  })
}
