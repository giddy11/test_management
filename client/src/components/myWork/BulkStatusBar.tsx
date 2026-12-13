// components/myWork/BulkStatusBar.tsx — the bar that appears once items are ticked
// on My work: move all of them to one status. The selection is always of one
// kind, because each kind has its own statuses. Moving is confirmed first,
// since statuses mostly only go forward.
import { useState } from "react"
import { ChevronDown, ListChecks, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { useChangeWorkStatusMany } from "@/hooks/useWorkStatus"
import { bulkChoices, bulkPlan, type StatusChoice } from "@/lib/myWorkStatus"
import { WORK_KIND_LABELS, type WorkItem } from "@/types/myWork.types"

export function BulkStatusBar({
  items,
  onClear,
  onDone,
}: {
  /** The ticked items, all of one kind. */
  items: WorkItem[]
  onClear: () => void
  /** After a change: the items that didn't move, so they can stay ticked for another try. */
  onDone: (failed: WorkItem[]) => void
}) {
  // The status chosen, kept while the dialog fades out so it doesn't flash empty.
  const [target, setTarget] = useState<StatusChoice | null>(null)
  const [confirming, setConfirming] = useState(false)
  const change = useChangeWorkStatusMany()
  if (items.length === 0) return null

  const kind = items[0].kind
  const label = WORK_KIND_LABELS[kind]
  const noun = (n: number) => (n === 1 ? label.one : label.many).toLowerCase()
  const choices = bulkChoices(items)
  const plan = target ? bulkPlan(items, target.value) : null

  const apply = () => {
    if (!target || !plan) return
    const to = target.label
    change.mutate(
      { items: plan.movable, status: target.value },
      {
        onSuccess: ({ moved, failed }) => {
          const skipped = plan.skipped.length
          const extra = skipped ? `, ${skipped} left as ${skipped === 1 ? "it was" : "they were"}` : ""
          if (failed.length === 0) {
            toast.success(`Moved ${moved} ${noun(moved)} to ${to}${extra}`)
          } else {
            const why = failed[0].message
            const message = `${failed.length} couldn't be moved: ${why}`
            if (moved > 0) toast.warning(`Moved ${moved} to ${to}. ${message}`)
            else toast.error(message)
          }
          setConfirming(false)
          onDone(failed.map((f) => f.item))
        },
        onError: () => {
          toast.error("Failed to update status")
          setConfirming(false)
        },
      }
    )
  }

  return (
    <>
      <div
        data-cy="my-work-bulk-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
      >
        <span className="font-medium tabular-nums" data-cy="my-work-bulk-count">
          {items.length} {noun(items.length)} selected
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" className="h-8" disabled={change.isPending} data-cy="my-work-bulk-status">
                <ListChecks className="mr-1 size-3.5" /> Change status
                <ChevronDown className="ml-1 size-3 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {choices.map((c) => (
                <DropdownMenuItem
                  key={c.value}
                  disabled={c.count === 0}
                  onSelect={() => {
                    setTarget(c)
                    setConfirming(true)
                  }}
                  data-cy={`my-work-bulk-status-${c.value}`}
                >
                  <span>{c.label}</span>
                  <span className="ml-auto pl-4 text-xs tabular-nums text-muted-foreground">
                    {c.count === items.length ? "all" : `${c.count} of ${items.length}`}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2"
            disabled={change.isPending}
            onClick={onClear}
            data-cy="my-work-bulk-clear"
          >
            <X className="mr-1 size-3.5" /> Clear
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => !open && !change.isPending && setConfirming(false)}
        title={target && plan ? `Move ${plan.movable.length} ${noun(plan.movable.length)} to ${target.label}?` : ""}
        description={
          target && plan
            ? [
                plan.skipped.length
                  ? `${plan.skipped.length} can't move there from where ${plan.skipped.length === 1 ? "it is" : "they are"} and will be left as ${plan.skipped.length === 1 ? "it is" : "they are"}.`
                  : null,
                kind === "ticket" ? "Submitters will be emailed." : null,
                // A hold is meant to be lifted; every other move is mostly one-way.
                target.value.toLowerCase() === "paused"
                  ? "Paused items stop their SLA clock and can be resumed later, from where they were or further on."
                  : "Statuses mostly only move forward, so this can't easily be undone.",
              ]
                .filter(Boolean)
                .join(" ")
            : ""
        }
        confirmLabel={target ? `Move to ${target.label}` : "Move"}
        confirmVariant="default"
        loading={change.isPending}
        onConfirm={apply}
      />
    </>
  )
}
