import { Check, ChevronDown } from "lucide-react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FeatureRequestStatusBadge } from "@/components/shared/StatusBadge"
import {
  FEATURE_REQUESTS_KEY,
  useUpdateFeatureRequestStatus,
} from "@/hooks/useFeatureRequests"
import { ReviewPromptEndpoints } from "@/endpoints/reviewPrompt.endpoints"
import {
  FEATURE_REQUEST_STATUSES,
  FEATURE_REQUEST_STATUS_META,
  isFeatureRequestAssigneeRequired,
  isFeatureRequestFinal,
  isFeatureRequestStatusSelectable,
  type FeatureRequestStatus,
} from "@/lib/enums"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { FeatureRequest } from "@/types/featureRequest.types"

const AWAITING_WORK_STATUSES = new Set<FeatureRequestStatus>([
  "new",
  "under_review",
  "planned",
  "in_progress",
])

export function FeatureRequestStatusSelect({
  request,
  canManage,
  submitterCanMoveStatus = false,
  currentUserId,
}: {
  request: FeatureRequest
  canManage: boolean
  submitterCanMoveStatus?: boolean
  currentUserId?: string
}) {
  const qc = useQueryClient()
  const update = useUpdateFeatureRequestStatus()
  const submitForReview = useMutation({
    mutationFn: async () => {
      const res = await ReviewPromptEndpoints.submitForReview("feature_request", request.id)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })

  if (isFeatureRequestFinal(request.status)) {
    return <FeatureRequestStatusBadge value={request.status} />
  }

  const canMoveAny = canManage || submitterCanMoveStatus
  const isAssigneeOnly =
    !canMoveAny &&
    Boolean(currentUserId) &&
    request.assignedTo?.id === currentUserId &&
    AWAITING_WORK_STATUSES.has(request.status)

  if (!canMoveAny && !isAssigneeOnly) {
    return <FeatureRequestStatusBadge value={request.status} />
  }

  const isPending = update.isPending || submitForReview.isPending
  const meta = FEATURE_REQUEST_STATUS_META[request.status]

  const handleSelect = (next: FeatureRequestStatus) => {
    if (next === request.status) return
    if (isAssigneeOnly && next === "ready_for_review") {
      submitForReview.mutate(undefined, {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () =>
          toast.success(`Moved to ${FEATURE_REQUEST_STATUS_META[next].label}`),
      })
      return
    }
    update.mutate(
      { id: request.id, payload: { status: next } },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () =>
          toast.success(`Moved to ${FEATURE_REQUEST_STATUS_META[next].label}`),
      }
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Badge
          asChild
          className={cn(
            "cursor-pointer border-transparent pr-1.5 transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60",
            meta.badge
          )}
        >
          <button
            type="button"
            disabled={isPending}
            aria-label={`Change status from ${meta.label}`}
            data-cy="fr-inline-status"
          >
            {meta.label}
            <ChevronDown className="size-3 opacity-70" />
          </button>
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {FEATURE_REQUEST_STATUSES.map((s) => {
          const current = s === request.status
          const needsAssignee = isFeatureRequestAssigneeRequired(s) && !request.assignedTo
          const allowed = isAssigneeOnly
            ? current || s === "ready_for_review"
            : isFeatureRequestStatusSelectable(request.status, s, request.pausedFrom) && !needsAssignee
          return (
            <DropdownMenuItem
              key={s}
              disabled={!allowed || isPending}
              onSelect={() => handleSelect(s)}
              data-cy={`fr-inline-status-${s}`}
            >
              <Check className={cn("size-3.5", current ? "opacity-100" : "opacity-0")} />
              <span>{FEATURE_REQUEST_STATUS_META[s].label}</span>
              {!current &&
                needsAssignee &&
                isFeatureRequestStatusSelectable(request.status, s, request.pausedFrom) && (
                  <span className="ml-auto pl-2 text-xs text-muted-foreground">assign first</span>
                )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
