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
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useUpdateFeatureRequestStatus } from "@/hooks/useFeatureRequests"
import type { ProjectMember } from "@/types/project.types"
import {
  FEATURE_REQUEST_STATUSES,
  FEATURE_REQUEST_STATUS_META,
  isFeatureRequestFinal,
  isFeatureRequestStatusSelectable,
  isFeatureRequestAssignable,
  isFeatureRequestAssigneeRequired,
  type FeatureRequestStatus,
} from "@/lib/enums"
import { ApiError } from "@/transport/http"
import type { FeatureRequest } from "@/types/featureRequest.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  request: FeatureRequest | null
  // The assignee must be on this project — same rule the API enforces.
  members: ProjectMember[]
  // The submitter, without the team lead's rights: they may move the status,
  // and the other fields stay as the team lead set them
  // (FeatureRequestService.updateStatus).
  statusOnly?: boolean
}

export function StatusUpdateDialog({ open, onOpenChange, request, members, statusOnly = false }: Props) {
  const update = useUpdateFeatureRequestStatus()
  const [status, setStatus] = useState<FeatureRequestStatus>("new")
  const [adminResponse, setAdminResponse] = useState("")
  const [assignedToId, setAssignedToId] = useState<string>("unassigned")
  const [priority, setPriority] = useState("")

  useEffect(() => {
    if (open && request) {
      setStatus(request.status)
      setAdminResponse(request.adminResponse ?? "")
      setAssignedToId(request.assignedTo?.id ?? "unassigned")
      setPriority(request.priority != null ? String(request.priority) : "")
    }
  }, [open, request])

  const needsAssignee = isFeatureRequestAssigneeRequired(status) && assignedToId === "unassigned"

  // A paused request stands at the stage it was paused from — which, for one being
  // paused right now, is the stage it is at. Decides whether the assignee picker shows.
  const assignable = isFeatureRequestAssignable(
    status,
    status === "paused" && request ? (request.status === "paused" ? request.pausedFrom : request.status) : null
  )

  // "" means leave it unset; anything else must be a whole number ≥ 1.
  const trimmedPriority = priority.trim()
  const priorityValue = trimmedPriority === "" ? null : Number(trimmedPriority)
  const priorityInvalid =
    trimmedPriority !== "" && (!Number.isInteger(priorityValue) || (priorityValue as number) < 1)

  const onSubmit = () => {
    if (!request || priorityInvalid) return
    update.mutate(
      {
        id: request.id,
        // Sending the other fields, even unchanged, would make it a triage
        // request the API refuses a submitter.
        payload: statusOnly
          ? { status }
          : {
              status,
              adminResponse: adminResponse || null,
              // Only send assignedToId when the chosen status actually exposes the
              // assignee picker — otherwise rejecting an assigned request (or editing
              // a rejected/new request's response or priority) resends a hidden value.
              ...(assignable
                ? { assignedToId: assignedToId === "unassigned" ? null : assignedToId }
                : {}),
              priority: priorityValue,
            },
      },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
        onSuccess: () => {
          toast.success("Feature request updated")
          onOpenChange(false)
        },
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Update status</DialogTitle>
          <DialogDescription>{request?.title}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as FeatureRequestStatus)}>
              <SelectTrigger aria-label="Status" data-cy="fr-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {FEATURE_REQUEST_STATUSES.map((s) => (
                  <SelectItem
                    key={s}
                    value={s}
                    disabled={Boolean(request) && !isFeatureRequestStatusSelectable(request!.status, s, request!.pausedFrom)}
                  >
                    {FEATURE_REQUEST_STATUS_META[s].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {request && isFeatureRequestFinal(request.status)
                ? `${FEATURE_REQUEST_STATUS_META[request.status].label} is final — the status can't change any more.`
                : request?.status === "rejected"
                  ? "Rejected — to have someone take it on, reopen it by picking a stage (Under Review or later), then choose an assignee."
                  : "Status can only move forward — earlier stages can't be selected."}
            </p>
            {statusOnly && (
              <p className="text-xs text-muted-foreground" data-cy="fr-status-only">
                As the submitter, you can change the status. The assignee, priority and response are set by the
                project's team lead.
              </p>
            )}
          </div>
          {assignable && (
            <div className="grid gap-1.5">
              <Label>Assignee (project members only)</Label>
              <Select value={assignedToId} onValueChange={setAssignedToId} disabled={statusOnly}>
                <SelectTrigger aria-label="Assignee (project members only)" data-cy="fr-assignee"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">Unassigned</SelectItem>
                  {/* Carries over a previously valid assignee who has since left
                      the project, so the save button isn't silently stuck on them. */}
                  {request?.assignedTo && !members.some((m) => m.id === request.assignedTo!.id) && (
                    <SelectItem value={request.assignedTo.id}>
                      {request.assignedTo.name}
                      {/* A deactivated name already carries its own marker. */}
                      {!request.assignedTo.deactivated && " (no longer on this project)"}
                    </SelectItem>
                  )}
                  {members.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {needsAssignee && (
                <p className="text-xs text-destructive">
                  {FEATURE_REQUEST_STATUS_META[status].label} requests must be assigned to someone.
                  {statusOnly && " Ask the project's team lead to assign it first."}
                </p>
              )}
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="priority">Priority (optional)</Label>
            <Input
              id="priority"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              placeholder="e.g. 1 to build it first"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              disabled={statusOnly}
              className="w-28"
            />
            <p className="text-xs text-muted-foreground">
              {priorityInvalid
                ? "Must be a whole number, 1 or higher."
                : "Lower numbers come first in the list. Leave blank for no set order."}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="adminResponse">Response (optional)</Label>
            <Textarea
              id="adminResponse"
              rows={3}
              placeholder="Let the submitter know what's happening with this request…"
              value={adminResponse}
              onChange={(e) => setAdminResponse(e.target.value)}
              disabled={statusOnly}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onSubmit}
            disabled={update.isPending || needsAssignee || priorityInvalid}
            data-cy="fr-status-save"
          >
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
