import { useState } from "react"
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
import { AssignDialog } from "@/components/shared/AssignDialog"
import { BugStatusBadge } from "@/components/shared/StatusBadge"
import { BUGS_KEY, useManageBug } from "@/hooks/useBugs"
import { ReviewPromptEndpoints } from "@/endpoints/reviewPrompt.endpoints"
import {
  BUG_STATUSES,
  BUG_STATUS_META,
  isBugAssigneeRequired,
  isBugStatusSelectable,
  type BugStatus,
} from "@/lib/enums"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { Bug } from "@/types/bug.types"

const AWAITING_FIX_STATUSES = new Set<BugStatus>(["Open", "In Progress", "Reopened"])

export function BugStatusSelect({
  bug,
  canManage,
  reporterCanMoveStatus = false,
  currentUserId,
}: {
  bug: Bug
  canManage: boolean
  reporterCanMoveStatus?: boolean
  currentUserId?: string
}) {
  const qc = useQueryClient()
  const manage = useManageBug()
  // The status waiting for someone to be picked, while the assign dialog is open.
  const [assignFor, setAssignFor] = useState<BugStatus | null>(null)
  const submitForReview = useMutation({
    mutationFn: async () => {
      const res = await ReviewPromptEndpoints.submitForReview("bug", bug.id)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })

  const canMoveAny = canManage || reporterCanMoveStatus
  const isAssigneeOnly =
    !canMoveAny &&
    Boolean(currentUserId) &&
    bug.assignedTo?.id === currentUserId &&
    AWAITING_FIX_STATUSES.has(bug.status)

  if (!canMoveAny && !isAssigneeOnly) {
    return <BugStatusBadge value={bug.status} />
  }

  const isPending = manage.isPending || submitForReview.isPending
  const meta = BUG_STATUS_META[bug.status]

  const move = (next: BugStatus, assignedToId?: string) =>
    manage.mutate(
      { id: bug.id, payload: { status: next, ...(assignedToId ? { assignedToId } : {}) } },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () => {
          toast.success(`Moved to ${BUG_STATUS_META[next].label}`)
          setAssignFor(null)
        },
      }
    )

  const handleSelect = (next: BugStatus) => {
    if (next === bug.status) return
    if (canManage && isBugAssigneeRequired(next) && !bug.assignedTo) {
      setAssignFor(next)
      return
    }
    if (isAssigneeOnly && next === "Fixed") {
      submitForReview.mutate(undefined, {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to update status"),
        onSuccess: () => toast.success(`Moved to ${BUG_STATUS_META[next].label}`),
      })
      return
    }
    move(next)
  }

  return (
    <>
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
            data-cy="bug-inline-status"
          >
            {meta.label}
            <ChevronDown className="size-3 opacity-70" />
          </button>
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {BUG_STATUSES.map((s) => {
          const current = s === bug.status
          const needsAssignee = isBugAssigneeRequired(s) && !bug.assignedTo
          const allowed = isAssigneeOnly
            ? current || s === "Fixed"
            : isBugStatusSelectable(bug.status, s, bug.pausedFrom) && (!needsAssignee || canManage)
          return (
            <DropdownMenuItem
              key={s}
              disabled={!allowed || isPending}
              onSelect={() => handleSelect(s)}
              data-cy={`bug-inline-status-${s}`}
            >
              <Check className={cn("size-3.5", current ? "opacity-100" : "opacity-0")} />
              <span>{BUG_STATUS_META[s].label}</span>
              {!current && needsAssignee && isBugStatusSelectable(bug.status, s, bug.pausedFrom) && (
                <span className="ml-auto pl-2 text-xs text-muted-foreground">
                  {/* Only admins and team leads can assign; anyone else has to ask them. */}
                  {canManage ? "choose who" : "assign first"}
                </span>
              )}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
    <AssignDialog
      open={assignFor !== null}
      onOpenChange={(o) => !o && setAssignFor(null)}
      noun="bug"
      heading={`${bug.referenceCode} · ${bug.title}`}
      projectId={bug.projectId}
      statusLabel={BUG_STATUS_META[assignFor ?? "In Progress"].label}
      isPending={manage.isPending}
      onAssign={([person]) => assignFor && person && move(assignFor, person.id)}
    />
    </>
  )
}
