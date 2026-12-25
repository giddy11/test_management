import { useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AssignDialog } from "@/components/shared/AssignDialog"
import { useManageFeedback } from "@/hooks/useFeedback"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import {
  FEEDBACK_STATUS_OPTIONS,
  FEEDBACK_STATUS_LABELS,
  isFeedbackAssigneeRequired,
  isFeedbackStatusSelectable,
  type Feedback,
  type FeedbackStatus,
} from "@/types/feedback.types"
import type { ProjectMember } from "@/types/project.types"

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
  // The status waiting for someone to be picked, while the assign dialog is open.
  const [assignFor, setAssignFor] = useState<FeedbackStatus | null>(null)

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

  // Whoever can change an unassigned ticket's status can assign it too: an assignee
  // can only reach this control on a ticket that already has someone.
  const needsAssignee = (s: FeedbackStatus) => isFeedbackAssigneeRequired(s) && feedback.assignees.length === 0
  // A WhatsApp-widget ticket can come in without an email. Stage emails for an
  // escalated ticket go to the IT supporter instead, so that one is still reachable.
  const noEmail = !feedback.submitterEmail && !feedback.escalatedAt

  const move = (next: FeedbackStatus, people?: ProjectMember[]) =>
    manage.mutate(
      {
        id: feedback.id,
        payload: { status: next, ...(people ? { assignedToIds: people.map((p) => p.id) } : {}) },
      },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () => {
          const assigned = people ? `Ticket assigned to ${people.map((p) => p.name).join(", ")}` : null
          const done =
            next === "paused"
              ? "Ticket paused"
              : assigned && (next === "assigned" || next === feedback.status)
                ? assigned
                : assigned
                  ? `${assigned} and moved to ${FEEDBACK_STATUS_LABELS[next]}`
                  : `Ticket moved to ${FEEDBACK_STATUS_LABELS[next]}`
          // Only a change of stage is emailed.
          toast.success(noEmail || next === feedback.status ? done : `${done} — the submitter will be emailed`)
          setAssignFor(null)
        },
      }
    )

  const handleSelect = (next: FeedbackStatus) => {
    // Checked first, so a ticket already at Assigned with nobody on it can be given someone.
    if (needsAssignee(next)) {
      setAssignFor(next)
      return
    }
    if (next !== feedback.status) move(next)
  }

  return (
    <>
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
              {allowed && needsAssignee(s) && (
                <span className="ml-auto pl-2 text-xs text-muted-foreground">choose who</span>
              )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
    <AssignDialog
      open={assignFor !== null}
      onOpenChange={(o) => !o && setAssignFor(null)}
      noun="ticket"
      heading={`${feedback.ticketCode} · ${feedback.title}`}
      projectId={feedback.projectId}
      statusLabel={FEEDBACK_STATUS_LABELS[assignFor ?? "assigned"]}
      multiple
      isPending={manage.isPending}
      onAssign={(people) => assignFor && move(assignFor, people)}
    />
    </>
  )
}
