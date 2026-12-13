// components/myWork/WorkStatusMenu.tsx — an item's status on the My work list,
// as a menu: move a bug, feature request or ticket on without opening it.
//
// The call is the same as the one behind each item's own status menu (see
// hooks/useWorkStatus), so the same things happen: history, notifications, the
// submitter's email. An assignee who doesn't lead the project may only hand the
// item back for review, which that hook sends as its own call.
import { Check, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { messageOf, useChangeWorkStatus } from "@/hooks/useWorkStatus"
import type { StatusChoice } from "@/lib/myWorkStatus"
import { cn } from "@/lib/utils"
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
  const change = useChangeWorkStatus()

  const choose = (next: StatusChoice) => {
    if (next.value === item.status) return
    change.mutate(
      { item, status: next.value },
      {
        onError: (e) => toast.error(messageOf(e)),
        onSuccess: () =>
          toast.success(
            item.kind === "ticket"
              ? `Ticket moved to ${next.label} — the submitter will be emailed`
              : `Moved to ${next.label}`
          ),
      }
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={change.isPending}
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
              disabled={!c.allowed || change.isPending}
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
