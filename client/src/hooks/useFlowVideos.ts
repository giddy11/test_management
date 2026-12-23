import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { FlowVideoEndpoints } from "@/endpoints/flowVideo.endpoints"
import { ApiError } from "@/transport/http"
import { PROJECTS_KEY } from "@/hooks/useProjects"
import type {
  AddFlowVideoLinkPayload,
  CleanTranscriptPayload,
  CreateFlowVideoPayload,
  FlowVideoLinkAccess,
  FlowVideoShot,
  FlowVideoSharing,
  InviteToFlowVideoPayload,
  MoveFlowVideoPayload,
  UpdateFlowVideoPayload,
  UpdateUserFlowPayload,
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

// What a video says, fetched when someone opens it (`enabled`: only if the list
// says it has a transcript). Always read fresh after an edit (see useUpdateFlowVideo).
export function useFlowVideoTranscript(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "transcript", id],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.transcript(id as string)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data?.transcript ?? null
    },
    enabled: Boolean(id) && enabled,
  })
}

// The user flow the AI wrote from a video's transcript (`enabled`: only if the
// list says there is one). `stale` says the transcript changed after it was written.
export function useFlowVideoUserFlow(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "user-flow", id],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.userFlow(id as string)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data?.userFlow ?? null
    },
    enabled: Boolean(id) && enabled,
  })
}

// The screenshots taken at each click while a video was recorded, in the order they
// happened (`enabled`: only if the list says it has any).
export function useFlowVideoShots(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "shots", id],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.shots(id as string)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id) && enabled,
  })
}

// Rewords what a screenshot's step says.
export function useUpdateFlowVideoShot() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, shotId, label }: { id: string; shotId: string; label: string }) => {
      const res = await FlowVideoEndpoints.updateShot(id, shotId, label)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (shot, { id }) => {
      qc.setQueryData<FlowVideoShot[]>([KEY, "shots", id], (list) => list?.map((s) => (s.id === shot.id ? shot : s)))
    },
  })
}

// Deletes one screenshot (the video itself is not touched).
export function useRemoveFlowVideoShot(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, shotId }: { id: string; shotId: string }) => {
      const res = await FlowVideoEndpoints.removeShot(id, shotId)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSuccess: (_data, { id, shotId }) => {
      qc.setQueryData<FlowVideoShot[]>([KEY, "shots", id], (list) => list?.filter((s) => s.id !== shotId))
      return refresh(qc, projectId)
    },
  })
}

// "Generate user flow": the AI writes it from the transcript and it is saved on
// the video (replacing an earlier one). Errors are for the caller to show, as for
// every AI request: no key, no tokens left, a transcript too short.
export function useGenerateUserFlow(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FlowVideoEndpoints.generateUserFlow(id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (data, id) => {
      qc.setQueryData([KEY, "user-flow", id], data.userFlow)
      return refresh(qc, projectId)
    },
    // The person's token balance changes (see useAi).
    onSettled: () => qc.invalidateQueries({ queryKey: ["ai", "status"] }),
  })
}

// "Clean up with AI" on a transcript. Nothing is saved: the caller puts the text in the box
// and the person keeps it by saving. Errors are for the caller to show, as for every AI request.
export function useCleanTranscript() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CleanTranscriptPayload) => {
      const res = await FlowVideoEndpoints.cleanTranscript(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    // The person's token balance changes (see useAi).
    onSettled: () => qc.invalidateQueries({ queryKey: ["ai", "status"] }),
  })
}

// A video's AI voices. While one is being recorded the list is read again every few seconds.
export function useFlowVideoNarrations(id: string) {
  return useQuery({
    queryKey: [KEY, "narrations", id],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.narrations(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data?.some((n) => n.status === "working") ? 3000 : false),
  })
}

// The voices one can be recorded in.
export function useNarrationVoices(enabled: boolean) {
  return useQuery({
    queryKey: [KEY, "narration-voices"],
    queryFn: async () => {
      const res = await FlowVideoEndpoints.narrationVoices()
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data?.voices ?? []
    },
    enabled,
    staleTime: Infinity,
  })
}

// Starts recording a video in a voice (again, when it has that one). Errors are for the caller to show.
export function useRecordNarration(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (voice: string) => {
      const res = await FlowVideoEndpoints.recordNarration(id, voice)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY, "narrations", id] }),
  })
}

export function useRemoveNarration(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (narrationId: string) => {
      const res = await FlowVideoEndpoints.removeNarration(id, narrationId)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY, "narrations", id] }),
  })
}

// Saves a flow a person edited by hand (the whole flow, replaced).
export function useUpdateUserFlow(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateUserFlowPayload }) => {
      const res = await FlowVideoEndpoints.updateUserFlow(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (data, { id }) => {
      qc.setQueryData([KEY, "user-flow", id], data.userFlow)
      return refresh(qc, projectId)
    },
  })
}

// "Create testing guide": the flow as a DRAFT guide in the project, only when a person
// chooses to. The project's guides list follows.
export function useCreateGuideFromUserFlow(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FlowVideoEndpoints.createGuideFromUserFlow(id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["test-guides", projectId] }),
  })
}

export function useRemoveUserFlow(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FlowVideoEndpoints.removeUserFlow(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSuccess: (_data, id) => {
      qc.setQueryData([KEY, "user-flow", id], null)
      return refresh(qc, projectId)
    },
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
    // The transcript is cached on its own, so an edit to it has to drop that copy too.
    // The user flow and the AI voices are made from it, so they may now be out of date ("stale").
    onSuccess: (_video, { id }) =>
      Promise.all([
        refresh(qc, projectId),
        qc.invalidateQueries({ queryKey: [KEY, "transcript", id] }),
        qc.invalidateQueries({ queryKey: [KEY, "user-flow", id] }),
        qc.invalidateQueries({ queryKey: [KEY, "narrations", id] }),
      ]),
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
