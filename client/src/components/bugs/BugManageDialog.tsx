import { useEffect, useState } from "react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useManageBug } from "@/hooks/useBugs"
import type { ProjectMember } from "@/types/project.types"
import {
  BUG_STATUSES,
  BUG_STATUS_META,
  BUG_SEVERITIES,
  BUG_PRIORITIES,
  isBugStatusSelectable,
  isBugAssigneeRequired,
  type BugStatus,
  type BugSeverity,
  type BugPriority,
} from "@/lib/enums"
import { ApiError } from "@/transport/http"
import type { Bug } from "@/types/bug.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  bug: Bug | null
  // The assignee must be on this project — same rule the API enforces.
  members: ProjectMember[]
  // The reporter, without the team lead's rights: they may move the status, and
  // the other fields stay as the team lead set them (BugService.manageBug).
  statusOnly?: boolean
}

export function BugManageDialog({ open, onOpenChange, bug, members, statusOnly = false }: Props) {
  const manage = useManageBug()

  const [status, setStatus] = useState<BugStatus>("Open")
  const [severity, setSeverity] = useState<BugSeverity>("Minor")
  const [priority, setPriority] = useState<BugPriority>("Medium")
  const [assignedToId, setAssignedToId] = useState<string>("unassigned")
  const [fixOrder, setFixOrder] = useState("")

  useEffect(() => {
    if (open && bug) {
      setStatus(bug.status)
      setSeverity(bug.severity)
      setPriority(bug.priority)
      setAssignedToId(bug.assignedTo?.id ?? "unassigned")
      setFixOrder(bug.fixOrder != null ? String(bug.fixOrder) : "")
    }
  }, [open, bug])

  const needsAssignee = isBugAssigneeRequired(status) && assignedToId === "unassigned"

  // "" means leave it unset; anything else must be a whole number ≥ 1.
  const trimmedFixOrder = fixOrder.trim()
  const fixOrderValue = trimmedFixOrder === "" ? null : Number(trimmedFixOrder)
  const fixOrderInvalid =
    trimmedFixOrder !== "" && (!Number.isInteger(fixOrderValue) || (fixOrderValue as number) < 1)

  const onSubmit = () => {
    if (!bug || fixOrderInvalid) return
    manage.mutate(
      {
        id: bug.id,
        // Sending the other fields, even unchanged, would make it a triage
        // request the API refuses a reporter.
        payload: statusOnly
          ? { status }
          : {
              status,
              severity,
              priority,
              assignedToId: assignedToId === "unassigned" ? null : assignedToId,
              fixOrder: fixOrderValue,
            },
      },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
        onSuccess: () => {
          toast.success("Bug updated")
          onOpenChange(false)
        },
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Manage bug</DialogTitle>
          <DialogDescription>{bug?.title}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as BugStatus)}>
              <SelectTrigger aria-label="Status" data-cy="bug-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {BUG_STATUSES.map((s) => (
                  <SelectItem
                    key={s}
                    value={s}
                    disabled={Boolean(bug) && !isBugStatusSelectable(bug!.status, s, bug!.pausedFrom)}
                  >
                    {BUG_STATUS_META[s].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Status can only move forward. A fixed bug can be Reopened if it resurfaces.
            </p>
            {statusOnly && (
              <p className="text-xs text-muted-foreground" data-cy="bug-manage-status-only">
                As the reporter, you can change the status. Severity, priority, assignee and fix order are set by
                the project's team lead.
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-1.5">
              <Label>Severity</Label>
              <Select value={severity} onValueChange={(v) => setSeverity(v as BugSeverity)} disabled={statusOnly}>
                <SelectTrigger aria-label="Severity"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BUG_SEVERITIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Priority</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as BugPriority)} disabled={statusOnly}>
                <SelectTrigger aria-label="Priority"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BUG_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Assignee (project members only)</Label>
            <Select value={assignedToId} onValueChange={setAssignedToId} disabled={statusOnly}>
              <SelectTrigger aria-label="Assignee (project members only)" data-cy="bug-assignee"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {/* Carries over a previously valid assignee who has since left the
                    project, so the save button isn't silently stuck on them. */}
                {bug?.assignedTo && !members.some((m) => m.id === bug.assignedTo!.id) && (
                  <SelectItem value={bug.assignedTo.id}>
                    {bug.assignedTo.name}
                    {/* A deactivated name already carries its own marker. */}
                    {!bug.assignedTo.deactivated && " (no longer on this project)"}
                  </SelectItem>
                )}
                {members.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {needsAssignee && (
              <p className="text-xs text-destructive">
                An In Progress bug must be assigned to someone.
                {statusOnly && " Ask the project's team lead to assign it first."}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="fixOrder">Fix order (optional)</Label>
            <Input
              id="fixOrder"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              placeholder="e.g. 1 to fix it first"
              value={fixOrder}
              onChange={(e) => setFixOrder(e.target.value)}
              disabled={statusOnly}
              className="w-28"
            />
            <p className="text-xs text-muted-foreground">
              {fixOrderInvalid
                ? "Must be a whole number, 1 or higher."
                : "Lower numbers come first in the list. Leave blank for no set order."}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onSubmit}
            disabled={manage.isPending || needsAssignee || fixOrderInvalid}
            data-cy="bug-manage-save"
          >
            {manage.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
