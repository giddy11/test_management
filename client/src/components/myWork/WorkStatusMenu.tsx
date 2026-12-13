// components/myWork/WorkStatusMenu.tsx — an item's status on the My work list,
// as a menu: move a bug, feature request or ticket on without opening it.
//
// Uses the same calls as each item's own status menu, so the same things happen
// (history, notifications, the submitter's email). An assignee who doesn't lead
// the project may only hand the item back for review, which is its own call.
import { Check, ChevronDown } from "lucide-react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ReviewPromptEndpoints } from "@/endpoints/reviewPrompt.endpoints"
import { BUGS_KEY, useManageBug } from "@/hooks/useBugs"
import { FEATURE_REQUESTS_KEY, useUpdateFeatureRequestStatus } from "@/hooks/useFeatureRequests"
import { useManageFeedback } from "@/hooks/useFeedback"
import { MY_WORK_KEY } from "@/hooks/useMyWork"
import { reviewStatusOf, type StatusChoice } from "@/lib/myWorkStatus"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { BugStatus, FeatureRequestStatus } from "@/lib/enums"
import type { FeedbackStatus } from "@/types/feedback.types"
import type { ReviewItemType } from "@/types/reviewPrompt.types"
import type { WorkItem } from "@/types/myWork.types"

export function WorkStatusMenu({
  item,
  choices,
  label,
  badge,
}: {
  item: WorkItem
  choices: StatusChoice[]
  /** The current status, as the list shows it. */
  label: string
  /** Its colours. */
  badge?: string
}) {
  const qc = useQueryClient()
  const manageBug = useManageBug()
  const updateRequest = useUpdateFeatureRequestStatus()
  const manageTicket = useManageFeedback()
  const submitForReview = useMutation({
    mutationFn: async (type: ReviewItemType) => {
      const res = await ReviewPromptEndpoints.submitForReview(type, item.id)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [BUGS_KEY] })
      void qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] })
    },
  })

  const pending = manageBug.isPending || updateRequest.isPending || manageTicket.isPending || submitForReview.isPending

  const choose = (next: StatusChoice) => {
    if (next.value === item.status) return
    const handlers = {
      onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
      onSuccess: () => {
        // The list, the progress bar and the header strip all count by status.
        void qc.invalidateQueries({ queryKey: MY_WORK_KEY })
        toast.success(
          item.kind === "ticket"
            ? `Ticket moved to ${next.label} — the submitter will be emailed`
            : `Moved to ${next.label}`
        )
      },
    }
    if (item.statusAccess === "review" && next.value === reviewStatusOf(item.kind)) {
      submitForReview.mutate(item.kind as ReviewItemType, handlers)
      return
    }
    switch (item.kind) {
      case "bug":
        manageBug.mutate({ id: item.id, payload: { status: next.value as BugStatus } }, handlers)
        break
      case "feature_request":
        updateRequest.mutate({ id: item.id, payload: { status: next.value as FeatureRequestStatus } }, handlers)
        break
      case "ticket":
        manageTicket.mutate({ id: item.id, payload: { status: next.value as FeedbackStatus } }, handlers)
        break
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={pending}
          aria-label={`Change status from ${label}`}
          data-cy="my-work-status"
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md py-0.5 pl-2 pr-1.5 text-xs font-medium transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60",
            badge ?? "bg-secondary text-secondary-foreground"
          )}
        >
          {label}
          <ChevronDown className="size-3 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {choices.map((c) => {
          const current = c.value === item.status
          return (
            <DropdownMenuItem
              key={c.value}
              disabled={!c.allowed || pending}
              onSelect={() => choose(c)}
              data-cy={`my-work-status-${c.value}`}
            >
              <Check className={cn("size-3.5", current ? "opacity-100" : "opacity-0")} />
              <span>{c.label}</span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
