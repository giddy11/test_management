import { MoveItemDialog } from "@/components/shared/MoveItemDialog"
import { useMoveFeatureRequest } from "@/hooks/useFeatureRequests"
import { isFeatureRequestAssignable, isFeatureRequestAssigneeRequired } from "@/lib/enums"
import type { FeatureRequest } from "@/types/featureRequest.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  request: FeatureRequest
  // The project the request is in now, for the wording.
  currentProjectName?: string
  // Called once the request is in its new project, with that project's id.
  onMoved: (projectId: string) => void
}

// Re-files a feature request under the project it should have been submitted to.
// Mirrors FeatureRequestService.moveFeatureRequest.
export function FeatureRequestMoveDialog({ open, onOpenChange, request, currentProjectName, onMoved }: Props) {
  const move = useMoveFeatureRequest()
  // Someone can only be assigned from Under Review on, and not once rejected — so a
  // replacement can't be picked then; the API just unassigns whoever can't follow.
  const canPick = isFeatureRequestAssignable(request.status, request.pausedFrom) && request.status !== "rejected"
  return (
    <MoveItemDialog
      open={open}
      onOpenChange={onOpenChange}
      noun="feature request"
      heading={`${request.referenceCode} · ${request.title}`}
      currentProjectId={request.projectId}
      currentProjectName={currentProjectName}
      assignees={request.assignedTo ? [request.assignedTo] : []}
      assigneeMode={canPick ? "pick" : "drop"}
      assigneeRequired={isFeatureRequestAssigneeRequired(request.status)}
      assigneeRequiredHint="A request that is being reviewed or built must be assigned to someone."
      reporter={request.submittedBy}
      reporterVerb="submitted"
      note={
        <>
          The request, status history, votes, comments and attachments move with it. Its priority, links to other
          tickets and testing-guide steps are cleared, because they belong to
          {currentProjectName ? ` ${currentProjectName}` : " the current project"}.
        </>
      }
      cy="fr-move"
      isPending={move.isPending}
      onMove={(projectId, assignedToId) =>
        move.mutateAsync({
          id: request.id,
          // Drop mode sends nothing and lets the API keep or clear the assignee.
          payload: assignedToId === undefined ? { projectId } : { projectId, assignedToId },
        })
      }
      onMoved={onMoved}
    />
  )
}
