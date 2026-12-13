import { Check, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useManageFeedback } from "@/hooks/useFeedback"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import {
  FEEDBACK_STATUS_OPTIONS,
  FEEDBACK_STATUS_LABELS,
  isFeedbackStatusSelectable,
  type Feedback,
  type FeedbackStatus,
} from "@/types/feedback.types"

const STATUS_VARIANT: Record<FeedbackStatus, "default" | "secondary" | "outline" | "destructive"> = {
  logged: "destructive",
  acknowledged: "secondary",
  assigned: "secondary",
  investigating: "secondary",
  resolved: "default",
  closed: "outline",
  paused: "outline",
}

// A hold reads differently from every stage, so it gets its own colour.
const PAUSED_CLASS = "border-orange-300 text-orange-700 dark:border-orange-800 dark:text-orange-300"

export function FeedbackStatusSelect({
  feedback,
  canChangeStatus,
}: {
  feedback: Feedback
  canChangeStatus: boolean
}) {
  const manage = useManageFeedback()

  // Only the stage the ticket stands at, the next one, or Paused (from a working
  // stage) can be picked; a paused ticket can resume where it was paused from.
  const selectable = (s: FeedbackStatus) => isFeedbackStatusSelectable(feedback.status, s, feedback.pausedFrom)
  const canPick = FEEDBACK_STATUS_OPTIONS.some((s) => s !== feedback.status && selectable(s))

  if (!canChangeStatus || !canPick) {
    return (
      <Badge
        variant={STATUS_VARIANT[feedback.status]}
        className={cn(feedback.status === "paused" && PAUSED_CLASS)}
      >
        {FEEDBACK_STATUS_LABELS[feedback.status]}
      </Badge>
    )
  }

  const handleSelect = (next: FeedbackStatus) => {
    if (next === feedback.status) return
    manage.mutate(
      { id: feedback.id, payload: { status: next } },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () =>
          toast.success(
            next === "paused"
              ? "Ticket paused — the submitter will be emailed"
              : `Ticket moved to ${FEEDBACK_STATUS_LABELS[next]} — the submitter will be emailed`
          ),
      }
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Badge
          asChild
          variant={STATUS_VARIANT[feedback.status]}
          className={cn(
            "cursor-pointer pr-1.5 transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60",
            feedback.status === "paused" && PAUSED_CLASS
          )}
        >
          <button
            type="button"
            disabled={manage.isPending}
            aria-label={`Change ticket status from ${FEEDBACK_STATUS_LABELS[feedback.status]}`}
            data-cy="ticket-inline-status"
          >
            {FEEDBACK_STATUS_LABELS[feedback.status]}
            <ChevronDown className="size-3 opacity-70" />
          </button>
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {FEEDBACK_STATUS_OPTIONS.map((s) => {
          const current = s === feedback.status
          const allowed = current || selectable(s)
          return (
            <DropdownMenuItem
              key={s}
              disabled={!allowed || manage.isPending}
              onSelect={() => handleSelect(s)}
              data-cy={`ticket-inline-status-${s}`}
            >
              <Check className={cn("size-3.5", current ? "opacity-100" : "opacity-0")} />
              <span>{FEEDBACK_STATUS_LABELS[s]}</span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
