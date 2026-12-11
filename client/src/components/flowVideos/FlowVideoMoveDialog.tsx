import { MoveItemDialog } from "@/components/shared/MoveItemDialog"
import { useMoveFlowVideo } from "@/hooks/useFlowVideos"
import { useProject } from "@/hooks/useProjects"
import type { FlowVideo } from "@/types/flowVideo.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  video: FlowVideo
  // Called once the video is in its new project, with that project's id.
  onMoved: (projectId: string) => void
}

// Re-files a flow video under the project it should have been shared to. Mirrors
// FlowVideoService.move.
export function FlowVideoMoveDialog({ open, onOpenChange, video, onMoved }: Props) {
  const move = useMoveFlowVideo(video.projectId)
  // The project the video is in now, for the wording (usually cached already).
  const { data: project } = useProject(open ? video.projectId : "")
  const currentProjectName = project?.name
  return (
    <MoveItemDialog
      open={open}
      onOpenChange={onOpenChange}
      noun="video"
      heading={video.title}
      currentProjectId={video.projectId}
      currentProjectName={currentProjectName}
      note="The recording, its title and description move with it. Its links to bugs, feature requests and tickets are removed, since those belong to this project."
      cy="video-move"
      isPending={move.isPending}
      onMove={(projectId) => move.mutateAsync({ id: video.id, projectId })}
      onMoved={onMoved}
    />
  )
}
