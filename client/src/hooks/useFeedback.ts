// hooks/useFeedback.ts — React Query bridge for external feedback.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FeedbackEndpoints } from "@/endpoints/feedback.endpoints"
import { ApiError } from "@/transport/http"
import { TICKET_LINKS_KEY } from "@/hooks/useTicketLinks"
import type {
  FeedbackSeverity,
  FetchFeedbackParams,
  ManageFeedbackPayload,
  MoveFeedbackPayload,
  SupportQueueParams,
  WhatsAppTicketPayload,
} from "@/types/feedback.types"

export const FEEDBACK_KEY = "feedback"
const PROJECTS_KEY = "projects"

// projectId omitted => the cross-project view (backend scopes by role).
// `enabled` lets a caller hold the query back until it has something to ask for.
export function useFeedback(params: FetchFeedbackParams, enabled = true) {
  return useQuery({
    queryKey: [FEEDBACK_KEY, params],
    queryFn: async () => {
      const res = await FeedbackEndpoints.fetchAll(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
    enabled,
  })
}

export function useManageFeedback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: ManageFeedbackPayload }) => {
      const res = await FeedbackEndpoints.manage(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

// Switches a ticket to another project. Beyond the ticket lists, the old and new
// project's counts change, and the ticket's links to other tickets are dropped.
export function useMoveFeedback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: MoveFeedbackPayload }) => {
      const res = await FeedbackEndpoints.move(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] })
      void qc.invalidateQueries({ queryKey: [PROJECTS_KEY] })
      void qc.invalidateQueries({ queryKey: [TICKET_LINKS_KEY] })
    },
  })
}

export function useBulkAssignFeedback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { ids: string[]; assignedToId: string; mode?: "set" | "add" }) => {
      const res = await FeedbackEndpoints.bulkAssign(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

// ServiceDesk4u's own in-app WhatsApp widget logs a ticket just before its wa.me
// hand-off (see WhatsAppTicketPanel).
export function useCreateServiceDesk4uSupportTicket() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: WhatsAppTicketPayload) => {
      const res = await FeedbackEndpoints.createServiceDesk4uSupportTicket(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useDeleteFeedback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FeedbackEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useBulkDeleteFeedback() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await FeedbackEndpoints.bulkDelete(ids)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
    },
    // Settled, not success: a failure part way through may still have removed some.
    onSettled: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useFeedbackHistory(feedbackId: string, enabled: boolean) {
  return useQuery({
    queryKey: [FEEDBACK_KEY, feedbackId, "history"],
    queryFn: async () => {
      const res = await FeedbackEndpoints.history(feedbackId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: enabled && Boolean(feedbackId),
  })
}

// Ticket comment thread — writes only; reads are a realtime Firestore
// listener instead (see hooks/useFeedbackComments.ts's useFeedbackCommentThread).
export function useAddFeedbackComment(feedbackId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      body,
      files,
      parentId,
      mentionedUserIds,
    }: {
      body: string
      files?: File[]
      parentId?: string
      mentionedUserIds?: string[]
    }) => {
      const res = await FeedbackEndpoints.addComment(feedbackId, body, files, parentId, mentionedUserIds)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    // The thread updates on its own via the realtime listener — only the
    // card's denormalized commentCount badge needs a refetch.
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

// ── IT support portal (it_support role) ─────────────────────────────────────

export function useSupportQueue(params: SupportQueueParams) {
  return useQuery({
    queryKey: [FEEDBACK_KEY, "support", params],
    queryFn: async () => {
      const res = await FeedbackEndpoints.supportQueue(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
  })
}

// Leads only — the teammate list for the assign dropdown.
export function useSupportTeammates(enabled: boolean) {
  return useQuery({
    queryKey: [FEEDBACK_KEY, "support", "teammates"],
    queryFn: async () => {
      const res = await FeedbackEndpoints.supportTeammates()
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled,
  })
}

export function useAssignSupportItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, supporterId }: { id: string; supporterId: string | null }) => {
      const res = await FeedbackEndpoints.supportAssign(id, supporterId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useUpdateSupportStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (
      { id, supportStatus, note }: { id: string; supportStatus: string; note?: string }
    ) => {
      const res = await FeedbackEndpoints.supportUpdateStatus(id, supportStatus, note)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useSupportHistory(feedbackId: string, enabled: boolean) {
  return useQuery({
    queryKey: [FEEDBACK_KEY, "support", feedbackId, "history"],
    queryFn: async () => {
      const res = await FeedbackEndpoints.supportHistory(feedbackId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: enabled && Boolean(feedbackId),
  })
}

export function useResolveSupportItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const res = await FeedbackEndpoints.supportResolve(id, note)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useEscalateSupportItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (
      { id, severity, note }: { id: string; severity: FeedbackSeverity; note?: string }
    ) => {
      const res = await FeedbackEndpoints.supportEscalate(id, severity, note)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useNotifySubmitterFixed() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const res = await FeedbackEndpoints.supportNotifySubmitter(id, note)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useAddSupportComment(feedbackId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      body,
      files,
      parentId,
      mentionedUserIds,
    }: {
      body: string
      files?: File[]
      parentId?: string
      mentionedUserIds?: string[]
    }) => {
      const res = await FeedbackEndpoints.supportAddComment(feedbackId, body, files, parentId, mentionedUserIds)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEEDBACK_KEY] }),
  })
}

export function useSetFeedbackLink() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      projectId,
      ...change
    }: {
      projectId: string
      enabled?: boolean
      extensionReports?: boolean
    }) => {
      const res = await FeedbackEndpoints.setLink(projectId, change)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    // The token lives on the project detail — refresh it.
    onSuccess: () => qc.invalidateQueries({ queryKey: [PROJECTS_KEY] }),
  })
}

