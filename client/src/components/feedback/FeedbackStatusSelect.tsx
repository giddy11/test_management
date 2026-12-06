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
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABELS,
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
}

export function FeedbackStatusSelect({
  feedback,
  canChangeStatus,
}: {
  feedback: Feedback
  canChangeStatus: boolean
}) {
  const manage = useManageFeedback()

  const currentIndex = FEEDBACK_STATUSES.indexOf(feedback.status)
  const nextStatus = currentIndex >= 0 ? FEEDBACK_STATUSES[currentIndex + 1] : undefined

  if (!canChangeStatus || !nextStatus) {
    return (
      <Badge variant={STATUS_VARIANT[feedback.status]}>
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
            `Ticket moved to ${FEEDBACK_STATUS_LABELS[next]} — the submitter will be emailed`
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
          className="cursor-pointer pr-1.5 transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60"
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
        {FEEDBACK_STATUSES.map((s) => {
          const current = s === feedback.status
          const allowed = current || s === nextStatus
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
