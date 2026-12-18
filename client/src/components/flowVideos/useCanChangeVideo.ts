import { useAuth } from "@/contexts/AuthContext"
import { useCanManageProject } from "@/hooks/useProjects"
import type { FlowVideo } from "@/types/flowVideo.types"

// Whether the signed-in person may change a video's page (share it, write its user
// flow): who shared it, or the project's team lead. The server decides again.
export function useCanChangeVideo(video: FlowVideo | null | undefined): boolean {
  const { user } = useAuth()
  const managesProject = useCanManageProject(video?.projectId ?? "")
  return Boolean(video) && (managesProject || (Boolean(user?.id) && video?.createdById === user?.id))
}
