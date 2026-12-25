// The triage dialog for a feedback item — status (strictly sequential),
// assignees (managers only), and the note emailed to the external contact.
// Used by the project Feedback tab and the global All-feedback page.
import { useState } from "react"
import { ArrowRightLeft } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useFeedbackHistory, useManageFeedback } from "@/hooks/useFeedback"
import { useProject } from "@/hooks/useProjects"
import { useAuth } from "@/contexts/AuthContext"
import { memberPhone, withSelfAssignable } from "@/lib/projectAssignees"
import { ticketDraftItem } from "@/lib/whatsappDraft"
import { WhatsAppContact, WhatsAppTeammate } from "@/components/shared/WhatsAppContact"
import { WhatsAppCount } from "@/components/shared/WhatsAppCount"
import { ProjectBadge } from "@/components/shared/ProjectBadge"
import { FeedbackMoveDialog } from "@/components/feedback/FeedbackMoveDialog"
import { FeedbackTimeline } from "@/components/feedback/FeedbackTimeline"
import { TicketAttachments } from "@/components/feedback/TicketAttachments"
import { TicketCommentThread } from "@/components/feedback/TicketCommentThread"
import { RelatedTickets } from "@/components/tickets/RelatedTickets"
import { LinkedFlowVideos } from "@/components/flowVideos/LinkedFlowVideos"
import { TicketDiagnosisPanel } from "@/components/feedback/TicketDiagnosis"
import { ApiError } from "@/transport/http"
import type { ProjectMember } from "@/types/project.types"
import {
  FEEDBACK_SEVERITY_LABELS,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_OPTIONS,
  FEEDBACK_STATUS_LABELS,
  feedbackStage,
  isFeedbackAssigneeRequired,
  isFeedbackStatusSelectable,
  nextFeedbackStage,
  type Feedback,
  type FeedbackStatus,
} from "@/types/feedback.types"
import { LinkedText } from "@/components/shared/LinkedText"

export function FeedbackManageDialog({
  feedback,
  projectName,
  members: projectMembers,
  canReassign,
  onOpenChange,
}: {
  feedback: Feedback | null
  projectName?: string | null
  members: ProjectMember[]
  canReassign: boolean
  onOpenChange: (open: boolean) => void
}) {
  const manage = useManageFeedback()
  const { user, can } = useAuth()
  const members = withSelfAssignable(projectMembers, user, can("project.manageall"))
  const { data: fallbackProject } = useProject(
    feedback && !projectName && !feedback.projectName ? feedback.projectId : ""
  )
  const resolvedProjectName = projectName ?? feedback?.projectName ?? fallbackProject?.name ?? null
  // What a WhatsApp message to the submitter or an assignee is drafted from.
  const draftItem = feedback ? ticketDraftItem(feedback, resolvedProjectName) : null
  const assigneeContact = (a: { id: string; name: string }) =>
    draftItem ? (
      <WhatsAppContact name={a.name} userId={a.id} phone={memberPhone(projectMembers, a.id)} role="assignee" item={draftItem} />
    ) : (
      a.name
    )
  const { data: history = [] } = useFeedbackHistory(feedback?.id ?? "", Boolean(feedback))
  const [status, setStatus] = useState<FeedbackStatus | "">("")
  const [assigneeIds, setAssigneeIds] = useState<Set<string>>(new Set())
  // Once an item already has assignees, the checklist stays locked behind this
  // checkbox — so reviewing an item doesn't risk accidentally adding/removing
  // an assignee. Unassigned items skip the gate; there's nothing to disturb.
  const [editAssignees, setEditAssignees] = useState(false)
  const [response, setResponse] = useState("")
  // The note is opt-in — it goes in the email, and most updates don't need one.
  const [includeNote, setIncludeNote] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  // Moving needs authority over both projects (same bar as reassigning, and the API
  // checks the second project). A ticket from a client company's form stays with that
  // company's project, so only direct tickets can move.
  const canMove = canReassign && Boolean(feedback) && !feedback?.clientCompanyId

  // Sync local state when a new item is opened.
  const [lastId, setLastId] = useState<string | null>(null)
  if (feedback && feedback.id !== lastId) {
    setLastId(feedback.id)
    setStatus(feedback.status)
    setAssigneeIds(new Set(feedback.assignees.map((a) => a.id)))
    setEditAssignees(feedback.assignees.length === 0)
    setResponse(feedback.adminResponse ?? "")
    setIncludeNote(Boolean(feedback.adminResponse))
  }

  // Current assignees outside the member list (deactivated, or since removed from
  // the project) are still sent on save, so they're listed too and can be unticked.
  const assigneeOptions = [
    ...members,
    ...(feedback?.assignees ?? [])
      .filter((a) => !members.some((m) => m.id === a.id))
      .map((a) => ({ ...a, email: "" })),
  ]

  const toggleAssignee = (id: string) =>
    setAssigneeIds((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  // The workflow is strictly sequential — only the current stage or the very
  // next one can be picked, so a stage can't be skipped or reversed. The one
  // addition is Paused, a hold that can be entered from a working stage and left
  // again for the stage it was paused from, or the next.
  const nextStatus = feedback ? nextFeedbackStage(feedback.status, feedback.pausedFrom) : undefined
  const isStatusSelectable = (s: FeedbackStatus) =>
    feedback ? isFeedbackStatusSelectable(feedback.status, s, feedback.pausedFrom) : false

  // Assigning only makes sense once the workflow reaches "assigned" — showing
  // the picker earlier invites assigning people at the wrong stage. It appears
  // as soon as "assigned" is the selected (or current) stage.
  const effectiveStatus = status || feedback?.status
  // A paused ticket counts as the stage it was paused from.
  const showAssignees = effectiveStatus
    ? FEEDBACK_STATUSES.indexOf(feedbackStage(effectiveStatus, feedback?.pausedFrom)) >= FEEDBACK_STATUSES.indexOf("assigned")
    : false

  // Assigned and Investigating need someone on the ticket. One that already stands
  // there with nobody can still be saved (e.g. to add a note) — the API allows the same.
  const needsAssignee =
    Boolean(feedback && effectiveStatus && isFeedbackAssigneeRequired(effectiveStatus)) &&
    assigneeIds.size === 0 &&
    (effectiveStatus !== feedback?.status || (feedback?.assignees.length ?? 0) > 0)

  // A WhatsApp-widget ticket can come in without an email. Stage emails for an
  // escalated item go to the IT supporter instead, so that one is still reachable.
  const noEmail = Boolean(feedback) && !feedback?.submitterEmail && !feedback?.escalatedAt

  const save = () => {
    if (!feedback) return
    manage.mutate(
      {
        id: feedback.id,
        payload: {
          status: status || undefined,
          // Reassigning is a management action — assignees can update status
          // and leave a note, but the backend rejects this field from them.
          // Only sent while the picker is visible (stage ≥ assigned) and
          // actually editable (unassigned, or "Change assignees" was checked).
          assignedToIds: canReassign && showAssignees && editAssignees ? [...assigneeIds] : undefined,
          // Unchecking the note box clears any previous note.
          adminResponse: includeNote ? response || null : null,
        },
      },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
        onSuccess: () => {
          toast.success(
            noEmail ? "Ticket updated" : "Ticket updated — the submitter will be emailed if the stage changed"
          )
          onOpenChange(false)
        },
      }
    )
  }

  return (
    <>
    <Dialog open={Boolean(feedback)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-3xl lg:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>Manage ticket{feedback && ` ${feedback.ticketCode}`}</span>
            <ProjectBadge
              name={resolvedProjectName}
              to={feedback ? `/projects/${feedback.projectId}?tab=feedback` : undefined}
              onClick={() => onOpenChange(false)}
            />
            {feedback && <WhatsAppCount type="feedback" id={feedback.id} />}
          </DialogTitle>
          <DialogDescription>
            {feedback?.title} — from{" "}
            {feedback && draftItem ? (
              <WhatsAppContact
                name={feedback.submitterName}
                phone={feedback.submitterPhone}
                role="reporter"
                item={draftItem}
              />
            ) : (
              feedback?.submitterName
            )}
            {feedback?.submitterPhone && <> · {feedback.submitterPhone}</>}
            {feedback?.channel === "whatsapp" && <> · via WhatsApp</>}
            {feedback?.channel === "extension" && <> · from the browser extension</>}
          </DialogDescription>
        </DialogHeader>

        {feedback && (
          <div className="grid gap-6 md:grid-cols-[1.15fr_1fr]">
          <div className="min-w-0 grid gap-4 overflow-x-hidden md:max-h-[65vh] md:overflow-y-auto md:pr-6">
            {noEmail && (
              <p className="rounded-md border-l-3 border-amber-500 bg-amber-500/10 px-3 py-2 text-sm" data-cy="no-email-notice">
                No email was given, so the submitter gets no updates and can't see replies here.
                {feedback.submitterPhone ? " Reach them by phone or WhatsApp." : ""}
              </p>
            )}

            {feedback.escalatedAt && (
              <div className="min-w-0 rounded-md border-l-3 border-primary bg-primary/10 px-3 py-2">
                <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-primary">
                  Escalated from {feedback.clientCompanyName ?? "a client company"}
                  {feedback.escalatedByName && <> by {feedback.escalatedByName}</>} ·{" "}
                  {new Date(feedback.escalatedAt).toLocaleDateString()}
                  {feedback.severity && (
                    <Badge variant="outline" className="border-primary/40 text-primary">
                      {FEEDBACK_SEVERITY_LABELS[feedback.severity]} severity
                    </Badge>
                  )}
                </p>
                {feedback.supportResponse && (
                  <p className="mt-0.5 whitespace-pre-line break-words text-sm"><LinkedText text={feedback.supportResponse} /></p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  Stage emails go to the IT supporter — they relay to their end user.
                </p>
              </div>
            )}

            <p className="mt-2 min-w-0 whitespace-pre-line break-words rounded-md bg-muted p-3 text-sm">
              <LinkedText text={feedback.description} />
            </p>

            <TicketAttachments feedback={feedback} />

            {feedback.reopenReason && (
              <div className="min-w-0 rounded-md border-l-3 border-amber-500 bg-amber-500/10 px-3 py-2">
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Submitter said this isn't fixed:
                </p>
                <p className="mt-0.5 whitespace-pre-line break-words text-sm"><LinkedText text={feedback.reopenReason} /></p>
              </div>
            )}

            <RelatedTickets
              type="feedback"
              ticketId={feedback.id}
              projectId={feedback.projectId}
              title={feedback.title}
              onNavigate={() => onOpenChange(false)}
            />

            <LinkedFlowVideos
              type="feedback"
              itemId={feedback.id}
              projectId={feedback.projectId}
              referenceCode={feedback.ticketCode}
              title={feedback.title}
              onNavigate={() => onOpenChange(false)}
            />

            <TicketDiagnosisPanel
              projectId={feedback.projectId}
              feedbackId={feedback.id}
              ticketTitle={feedback.title}
              onUseReply={(text) => {
                setResponse(text)
                setIncludeNote(true)
                toast.success("Reply added as the note below. Check it, then Save.")
              }}
              onNavigate={() => onOpenChange(false)}
            />

            {history.length > 0 && (
              <div className="grid gap-1.5">
                <Label>Timeline</Label>
                <div className="rounded-md border p-3">
                  <FeedbackTimeline history={history} />
                </div>
              </div>
            )}

            <div className="grid gap-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as FeedbackStatus)}>
                <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FEEDBACK_STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s} disabled={!isStatusSelectable(s)}>
                      {FEEDBACK_STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {nextStatus
                  ? `Next stage: ${FEEDBACK_STATUS_LABELS[nextStatus]}`
                  : "Already at the final stage"}
              </p>
            </div>

            {showAssignees && (
            <div className="grid gap-1.5">
              <Label>Assign to{canReassign ? " (project members only)" : ""}</Label>
              {!canReassign ? (
                feedback.assignees.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {feedback.assignees.map((a) => (
                      <Badge key={a.id} variant="secondary" className="text-xs">
                        {assigneeContact(a)}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Unassigned</p>
                )
              ) : members.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  This project has no members yet — add members to assign the ticket.
                </p>
              ) : !editAssignees ? (
                <>
                  <div className="flex flex-wrap gap-1">
                    {feedback.assignees.map((a) => (
                      <Badge key={a.id} variant="secondary" className="text-xs">
                        {assigneeContact(a)}
                      </Badge>
                    ))}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={editAssignees}
                      onCheckedChange={(v) => setEditAssignees(Boolean(v))}
                    />
                    <span className="text-sm">Change assignees</span>
                  </label>
                </>
              ) : (
                <>
                  {feedback.assignees.length > 0 && (
                    <label className="flex cursor-pointer items-center gap-2">
                      <Checkbox
                        checked={editAssignees}
                        onCheckedChange={(v) => {
                          const next = Boolean(v)
                          setEditAssignees(next)
                          if (!next) setAssigneeIds(new Set(feedback.assignees.map((a) => a.id)))
                        }}
                      />
                      <span className="text-sm">Change assignees</span>
                    </label>
                  )}
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-1">
                    {assigneeOptions.map((m) => {
                      const initials = m.name
                        .split(" ")
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join("")
                        .toUpperCase()
                      return (
                        <label
                          key={m.id}
                          className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent"
                        >
                          <Checkbox
                            checked={assigneeIds.has(m.id)}
                            onCheckedChange={() => toggleAssignee(m.id)}
                          />
                          <Avatar className="size-7">
                            <AvatarFallback className="text-xs">{initials || "U"}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{m.name}</div>
                            <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                  {assigneeIds.size > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {[...assigneeIds].map((id) => {
                        const m = assigneeOptions.find((m) => m.id === id)
                        if (!m) return null
                        return (
                          <Badge key={id} variant="secondary" className="gap-1 text-xs">
                            {m.name}
                            <button
                              type="button"
                              className="ml-0.5 rounded-full hover:text-destructive"
                              onClick={() => toggleAssignee(id)}
                            >
                              ×
                            </button>
                          </Badge>
                        )
                      })}
                    </div>
                  )}
                </>
              )}
              {needsAssignee && effectiveStatus && (
                <p className="text-xs text-destructive">
                  Pick who will work on it — a ticket can't be {FEEDBACK_STATUS_LABELS[effectiveStatus]} without someone.
                </p>
              )}
            </div>
            )}

            {!noEmail && (
              <div className="grid gap-1.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={includeNote}
                    onCheckedChange={(v) => setIncludeNote(Boolean(v))}
                  />
                  <span className="text-sm font-medium">
                    Include a note to the {feedback.escalatedAt ? "IT supporter" : "submitter"} — it
                    goes in the update email
                  </span>
                </label>
                {includeNote && (
                  <Textarea
                    id="fb-response"
                    rows={3}
                    maxLength={3000}
                    placeholder="This note is emailed with the status update…"
                    value={response}
                    onChange={(e) => setResponse(e.target.value)}
                    autoFocus
                  />
                )}
              </div>
            )}
          </div>

            <div className="min-w-0 overflow-x-hidden border-t pt-4 md:max-h-[65vh] md:overflow-y-auto md:border-l md:border-t-0 md:pl-6 md:pt-0">
              <TicketCommentThread feedbackId={feedback.id} projectId={feedback.projectId} ticket={{ title: feedback.title, description: feedback.description }} />
            </div>
          </div>
        )}

        <DialogFooter>
          {(canMove || (canReassign && draftItem)) && (
            <div className="flex flex-wrap gap-2 sm:mr-auto">
              {/* Admins and leads can message anyone on the project, e.g. before it's assigned. */}
              {canReassign && draftItem && <WhatsAppTeammate item={draftItem} />}
              {canMove && (
                <Button variant="outline" onClick={() => setMoveOpen(true)} data-cy="feedback-move">
                  <ArrowRightLeft className="mr-1 size-4" /> Move to another project
                </Button>
              )}
            </div>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={manage.isPending || needsAssignee}>
            {manage.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {feedback && canMove && (
      <FeedbackMoveDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        feedback={feedback}
        currentProjectName={resolvedProjectName}
        // The ticket has left this project's list, so there is nothing left to manage here.
        onMoved={() => onOpenChange(false)}
      />
    )}
    </>
  )
}
