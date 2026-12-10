import { useEffect, useState, type ReactNode } from "react"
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
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useProject, useProjects } from "@/hooks/useProjects"
import { useAuth } from "@/contexts/AuthContext"
import { withSelfAssignable } from "@/lib/projectAssignees"
import { ApiError } from "@/transport/http"

export interface MoveItemPerson {
  id: string
  name: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  // "bug", "feature request", "ticket", "video" — for the wording.
  noun: string
  // The line under the title: what is being moved.
  heading: string
  currentProjectId: string
  // The project the item is in now, for the wording.
  currentProjectName?: string
  // Who is assigned now.
  assignees?: MoveItemPerson[]
  // "pick": a single assignee who, if they aren't on the new project, is replaced by
  // someone chosen here (or nobody). "drop": the API unassigns whoever isn't on the
  // new project, so this only says so. Leave out for items nobody is assigned to.
  assigneeMode?: "pick" | "drop"
  // The item's status can't do without an assignee (pick mode): nobody isn't an option.
  assigneeRequired?: boolean
  assigneeRequiredHint?: string
  // Whoever raised it and the verb for it ("reported", "submitted"). They lose sight
  // of the item if they aren't on the new project.
  reporter?: MoveItemPerson | null
  reporterVerb?: string
  // What comes along and what is cleared.
  note: ReactNode
  // data-cy prefix: <cy>-project, <cy>-assignee, <cy>-reporter-note, <cy>-save.
  cy: string
  isPending: boolean
  // Does the move. assigneeId is the pick-mode choice (null = nobody), and undefined
  // in every other mode.
  onMove: (projectId: string, assigneeId: string | null | undefined) => Promise<unknown>
  // Called once the item is in its new project, with that project's id.
  onMoved: (projectId: string) => void
}

// Re-files an item under the project it should have been raised in — for when it
// landed in the wrong one (e.g. filed from the Chrome extension with the wrong
// project picked). The API's rules: the person moving it must manage both projects,
// and whoever is assigned has to be on the new project.
export function MoveItemDialog({
  open,
  onOpenChange,
  noun,
  heading,
  currentProjectId,
  currentProjectName,
  assignees = [],
  assigneeMode,
  assigneeRequired: statusNeedsAssignee = false,
  assigneeRequiredHint,
  reporter,
  reporterVerb = "raised",
  note,
  cy,
  isPending,
  onMove,
  onMoved,
}: Props) {
  const { user, can } = useAuth()

  // Only projects this person manages, other than the item's own — the API refuses
  // the rest.
  const { data: projectsData, isLoading: projectsLoading } = useProjects({ page: 1, limit: 100 }, open)
  const targets = (projectsData?.data ?? []).filter((p) => p.canManage && p.id !== currentProjectId)

  const [targetId, setTargetId] = useState("")
  // null = not touched: keep the current assignee when they are on the new project.
  const [assigneeChoice, setAssigneeChoice] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setTargetId("")
      setAssigneeChoice(null)
    }
  }, [open])

  // The new project's members, for the assignee rule and the reporter notice.
  const { data: target, isLoading: targetLoading, isError: targetFailed } = useProject(targetId)
  const members = target?.members ?? []
  const pickable = withSelfAssignable(members, user, can("project.manageall"))

  // Pick mode: one assignee, who may be able to follow the item or not.
  const assignee = assigneeMode === "pick" ? (assignees[0] ?? null) : null
  const assigneeStays = Boolean(assignee) && pickable.some((m) => m.id === assignee!.id)
  const needsNewAssignee = Boolean(target) && Boolean(assignee) && !assigneeStays
  const chosenAssignee = assigneeChoice ?? (assigneeStays ? assignee!.id : "unassigned")
  const assigneeBlocked = assigneeMode === "pick" && statusNeedsAssignee && chosenAssignee === "unassigned"

  // Drop mode: the API keeps only those who are members of the new project.
  const leaving =
    assigneeMode === "drop" && target ? assignees.filter((a) => !members.some((m) => m.id === a.id)) : []

  // The reporter loses sight of the item if they are not on the new project. Whoever
  // sees every project of the organisation does not, and that is not known here, so
  // this is a heads-up rather than a block.
  const reporterNotOnTarget = Boolean(target) && Boolean(reporter) && !members.some((m) => m.id === reporter!.id)

  const onSubmit = async () => {
    if (!targetId || !target) return
    try {
      await onMove(
        targetId,
        assigneeMode === "pick" ? (chosenAssignee === "unassigned" ? null : chosenAssignee) : undefined
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Failed")
      return
    }
    toast.success(`Moved to ${target.name}`)
    onOpenChange(false)
    onMoved(targetId)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move {noun} to another project</DialogTitle>
          <DialogDescription>
            {heading}
            {currentProjectName ? ` — currently in ${currentProjectName}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Move to</Label>
            <Select value={targetId} onValueChange={(v) => { setTargetId(v); setAssigneeChoice(null) }}>
              <SelectTrigger aria-label="Move to project" data-cy={`${cy}-project`}>
                <SelectValue placeholder={projectsLoading ? "Loading projects…" : "Choose a project"} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {!projectsLoading && targets.length === 0 && (
              <p className="text-xs text-muted-foreground">
                There is no other project you manage to move it to. You need to be an administrator or the team lead
                of both projects.
              </p>
            )}
            {targetFailed && (
              <p className="text-xs text-destructive">Couldn't load that project. Pick it again or try later.</p>
            )}
          </div>

          {needsNewAssignee && (
            <div className="grid gap-1.5">
              <Label>Assignee on {target?.name}</Label>
              <Select value={chosenAssignee} onValueChange={setAssigneeChoice}>
                <SelectTrigger aria-label="Assignee on the new project" data-cy={`${cy}-assignee`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">Unassigned</SelectItem>
                  {pickable.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {assignee!.name} isn't on {target?.name}, so they can't keep this {noun}. Pick who takes it over, or
                leave it unassigned.
              </p>
              {assigneeBlocked && assigneeRequiredHint && (
                <p className="text-xs text-destructive">{assigneeRequiredHint}</p>
              )}
            </div>
          )}

          {leaving.length > 0 && (
            <p className="text-xs text-muted-foreground" data-cy={`${cy}-assignee-note`}>
              {leaving.map((a) => a.name).join(", ")} {leaving.length === 1 ? "isn't" : "aren't"} on {target?.name}, so{" "}
              {leaving.length === 1 ? "they'll" : "they'll all"} be unassigned from this {noun}.
            </p>
          )}

          {reporterNotOnTarget && (
            <p className="text-xs text-muted-foreground" data-cy={`${cy}-reporter-note`}>
              {reporter!.name} {reporterVerb} this {noun} but isn't a member of {target?.name}. Unless they can see every
              project, they won't be able to open it there. Add them to the project if they should follow it.
            </p>
          )}

          <p className="text-xs text-muted-foreground">{note}</p>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void onSubmit()}
            disabled={!targetId || targetLoading || !target || assigneeBlocked || isPending}
            data-cy={`${cy}-save`}
          >
            {isPending ? "Moving…" : `Move ${noun}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
