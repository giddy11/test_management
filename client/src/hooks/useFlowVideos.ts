import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { FlowVideoEndpoints } from "@/endpoints/flowVideo.endpoints"
import { ApiError } from "@/transport/http"
import { PROJECTS_KEY } from "@/hooks/useProjects"
import type {
  AddFlowVideoLinkPayload,
  CreateFlowVideoPayload,
  FlowVideoLinkAccess,
  FlowVideoSharing,
  InviteToFlowVideoPayload,
  MoveFlowVideoPayload,
  UpdateFlowVideoPayload,
} from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"

const KEY = "flowVideos"

// A change to a video shows in its project's list and on the pages of the bugs,
// feature requests and tickets it is linked to.
const refresh = (qc: QueryClient, projectId: string) =>
  Promise.all([qc.invalidateQueries({ queryKey: [KEY, projectId] }), qc.invalidateQueries({ queryKey: [KEY, "item"] })])

export function useFlowVideos(projectId: string) {
  return useQuery({
    queryKey: [KEY, projectId],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.fetchAll(projectId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(projectId),
  })
}

// The project's videos linked to one bug, feature request or ticket.
export function useFlowVideosLinkedTo(type: TicketType, id: string) {
  return useQuery({
    queryKey: [KEY, "item", type, id],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.fetchLinkedTo(type, id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id),
  })
}

export function useCreateFlowVideo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ onProgress, ...payload }: Omit<CreateFlowVideoPayload, "projectId"> & { onProgress?: (fraction: number) => void }) => {
      const res = await FlowVideoEndpoints.create({ ...payload, projectId }, onProgress)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, projectId] }),
  })
}

export function useUpdateFlowVideo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateFlowVideoPayload & { id: string }) => {
      const res = await FlowVideoEndpoints.update(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => refresh(qc, projectId),
  })
}

// Switches a video to another project: it leaves this project's gallery and joins
// the other's, and the project counts change. Its links are dropped (they point
// at the old project's bugs, feature requests and tickets).
export function useMoveFlowVideo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...payload }: MoveFlowVideoPayload & { id: string }) => {
      const res = await FlowVideoEndpoints.move(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (video) => {
      void refresh(qc, projectId)
      void qc.invalidateQueries({ queryKey: [KEY, video.projectId] })
      void qc.invalidateQueries({ queryKey: [PROJECTS_KEY] })
    },
  })
}

export function useDeleteFlowVideo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FlowVideoEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onSuccess: () => refresh(qc, projectId),
  })
}

// Deletes several videos at once. Resolves with how many went and how many were
// skipped (not the caller's to delete, already gone, or the stored file wouldn't go).
export function useDeleteFlowVideos(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await FlowVideoEndpoints.removeMany(projectId, ids)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => refresh(qc, projectId),
  })
}

// Says a video shows a bug, feature request or ticket of its project.
export function useAddFlowVideoLink(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ videoId, ...payload }: AddFlowVideoLinkPayload & { videoId: string }) => {
      const res = await FlowVideoEndpoints.addLink(videoId, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => refresh(qc, projectId),
  })
}

// ── Sharing outside the organisation ─────────────────────────────────────────

const sharingKey = (videoId: string) => [KEY, "sharing", videoId]

// Who a video is shared with. Only asked for while the Share dialog is open.
export function useFlowVideoSharing(videoId: string, enabled = true) {
  return useQuery({
    queryKey: sharingKey(videoId),
    queryFn: async () => {
      const res = await FlowVideoEndpoints.sharing(videoId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: enabled && Boolean(videoId),
    // The invited people's "viewed" marks change on their own, so look again each time the dialog opens.
    staleTime: 0,
  })
}

// Every sharing change answers with the new state; keep it, and refresh the list
// (its cards say whether a video is shared).
function useSharingMutation<TVars, TResult extends FlowVideoSharing>(
  projectId: string,
  videoId: string,
  run: (vars: TVars) => Promise<TResult>
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (state) => {
      qc.setQueryData<FlowVideoSharing>(sharingKey(videoId), {
        linkAccess: state.linkAccess,
        linkUrl: state.linkUrl,
        invites: state.invites,
      })
      void qc.invalidateQueries({ queryKey: [KEY, projectId] })
    },
  })
}

export function useSetFlowVideoLinkAccess(projectId: string, videoId: string) {
  return useSharingMutation(projectId, videoId, async (access: FlowVideoLinkAccess) => {
    const res = await FlowVideoEndpoints.setLinkAccess(videoId, access)
    if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
    return res.data
  })
}

// Emails each person their own link. Resolves with the new state and, per address, whether the email went out.
export function useInviteToFlowVideo(projectId: string, videoId: string) {
  return useSharingMutation(projectId, videoId, async (payload: InviteToFlowVideoPayload) => {
    const res = await FlowVideoEndpoints.invite(videoId, payload)
    if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
    return res.data
  })
}

export function useRemoveFlowVideoInvite(projectId: string, videoId: string) {
  return useSharingMutation(projectId, videoId, async (inviteId: string) => {
    const res = await FlowVideoEndpoints.removeInvite(videoId, inviteId)
    if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
    return res.data
  })
}

// Sends one person their link again. Resolves true when the email went out.
export function useResendFlowVideoInvite(videoId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (inviteId: string) => {
      const res = await FlowVideoEndpoints.resendInvite(videoId, inviteId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data.emailed
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: sharingKey(videoId) }),
  })
}

export function useRemoveFlowVideoLink(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ videoId, linkId }: { videoId: string; linkId: string }) => {
      const res = await FlowVideoEndpoints.removeLink(videoId, linkId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
    },
    onSuccess: () => refresh(qc, projectId),
  })
}
