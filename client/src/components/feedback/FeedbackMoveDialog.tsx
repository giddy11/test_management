import { MoveItemDialog } from "@/components/shared/MoveItemDialog"
import { useMoveFeedback } from "@/hooks/useFeedback"
import type { Feedback } from "@/types/feedback.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  feedback: Feedback
  // The project the ticket is in now, for the wording.
  currentProjectName?: string | null
  // Called once the ticket is in its new project, with that project's id.
  onMoved: (projectId: string) => void
}

// Re-files a customer ticket under the project it should have been raised against.
// Mirrors FeedbackService.moveFeedback. Not offered for a ticket that came in
// through a client company's form: that one stays with the company's project.
export function FeedbackMoveDialog({ open, onOpenChange, feedback, currentProjectName, onMoved }: Props) {
  const move = useMoveFeedback()
  return (
    <MoveItemDialog
      open={open}
      onOpenChange={onOpenChange}
      noun="ticket"
      heading={`${feedback.ticketCode} · ${feedback.title}`}
      currentProjectId={feedback.projectId}
      currentProjectName={currentProjectName ?? undefined}
      assignees={feedback.assignees}
      assigneeMode="drop"
      note={
        <>
          The ticket, status history, comments and files move with it, and the customer is not emailed. Its links to
          other tickets are cleared, because they belong to
          {currentProjectName ? ` ${currentProjectName}` : " the current project"}.
        </>
      }
      cy="feedback-move"
      isPending={move.isPending}
      onMove={(projectId) => move.mutateAsync({ id: feedback.id, payload: { projectId } })}
      onMoved={onMoved}
    />
  )
}
