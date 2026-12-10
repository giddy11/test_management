import { MoveItemDialog } from "@/components/shared/MoveItemDialog"
import { useMoveBug } from "@/hooks/useBugs"
import { isBugAssigneeRequired } from "@/lib/enums"
import type { Bug } from "@/types/bug.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  bug: Bug
  // The project the bug is in now, for the wording.
  currentProjectName?: string
  // Called once the bug is in its new project, with that project's id.
  onMoved: (projectId: string) => void
}

// Re-files a bug under the project it should have been reported in — for when a
// report landed in the wrong one (e.g. filed from the Chrome extension with the
// wrong project picked). Mirrors BugService.moveBug.
export function BugMoveDialog({ open, onOpenChange, bug, currentProjectName, onMoved }: Props) {
  const move = useMoveBug()
  return (
    <MoveItemDialog
      open={open}
      onOpenChange={onOpenChange}
      noun="bug"
      heading={`${bug.referenceCode} · ${bug.title}`}
      currentProjectId={bug.projectId}
      currentProjectName={currentProjectName}
      assignees={bug.assignedTo ? [bug.assignedTo] : []}
      assigneeMode="pick"
      assigneeRequired={isBugAssigneeRequired(bug.status)}
      assigneeRequiredHint="An In Progress bug must be assigned to someone."
      reporter={bug.reportedBy}
      reporterVerb="reported"
      note={
        <>
          The report, status history, comments and attachments move with the bug. Its test case and test run, fix
          order, links to other tickets and testing-guide steps are cleared, because they belong to
          {currentProjectName ? ` ${currentProjectName}` : " the current project"}.
        </>
      }
      cy="bug-move"
      isPending={move.isPending}
      onMove={(projectId, assignedToId) =>
        move.mutateAsync({ id: bug.id, payload: { projectId, assignedToId } })
      }
      onMoved={onMoved}
    />
  )
}
