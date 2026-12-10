import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FeatureRequestEndpoints } from "@/endpoints/featureRequest.endpoints"
import { ApiError } from "@/transport/http"
import { PROJECTS_KEY } from "@/hooks/useProjects"
import { TICKET_LINKS_KEY } from "@/hooks/useTicketLinks"
import type {
  CreateFeatureRequestPayload,
  FeatureRequestSearchField,
  MoveFeatureRequestPayload,
  UpdateFeatureRequestStatusPayload,
} from "@/types/featureRequest.types"
import type { FeatureRequestStatus } from "@/lib/enums"

export const FEATURE_REQUESTS_KEY = "featureRequests"

interface FeatureRequestQuery {
  page?: number
  limit?: number
  status?: FeatureRequestStatus
  category?: string
  search?: string
  searchBy?: FeatureRequestSearchField
  from?: string
  to?: string
  // Not yet Done/Rejected — the tab-count "pending" figure.
  pending?: boolean
  sort?: "top" | "newest"
}

export function useFeatureRequests(projectId: string, params: FeatureRequestQuery = {}) {
  return useQuery({
    queryKey: [FEATURE_REQUESTS_KEY, projectId, params],
    queryFn: async () => {
      const res = await FeatureRequestEndpoints.fetchAll({ projectId, limit: 20, sort: "top", ...params })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
    enabled: Boolean(projectId),
  })
}

export function useFeatureRequest(id: string) {
  return useQuery({
    queryKey: [FEATURE_REQUESTS_KEY, "detail", id],
    queryFn: async () => {
      const res = await FeatureRequestEndpoints.fetchById(id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(id),
  })
}

// Every status the request has entered, oldest first. Status changes invalidate
// FEATURE_REQUESTS_KEY as a whole, so this refreshes with them.
export function useFeatureRequestHistory(id: string) {
  return useQuery({
    queryKey: [FEATURE_REQUESTS_KEY, "history", id],
    queryFn: async () => {
      const res = await FeatureRequestEndpoints.history(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id),
  })
}

export function useFeatureRequestByCode(code: string) {
  return useQuery({
    queryKey: [FEATURE_REQUESTS_KEY, "detail-by-code", code],
    queryFn: async () => {
      const res = await FeatureRequestEndpoints.fetchByCode(code)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(code),
  })
}

export function useCreateFeatureRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateFeatureRequestPayload) => {
      const res = await FeatureRequestEndpoints.create(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })
}

export function useUpdateFeatureRequestStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateFeatureRequestStatusPayload }) => {
      const res = await FeatureRequestEndpoints.updateStatus(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })
}

// Switches a request to another project. Beyond the request lists, the old and new
// project's counts change, and the request's links to other tickets are dropped.
export function useMoveFeatureRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: MoveFeatureRequestPayload }) => {
      const res = await FeatureRequestEndpoints.move(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (request) => {
      // The detail page follows the request to its new project; with the old
      // project still cached it would bounce back there until the refetch lands.
      qc.setQueryData([FEATURE_REQUESTS_KEY, "detail", request.id], request)
      qc.setQueryData([FEATURE_REQUESTS_KEY, "detail-by-code", request.referenceCode], request)
      void qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] })
      void qc.invalidateQueries({ queryKey: [PROJECTS_KEY] })
      void qc.invalidateQueries({ queryKey: [TICKET_LINKS_KEY] })
    },
  })
}

export function useBulkAssignFeatureRequests() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { ids: string[]; assignedToId: string }) => {
      const res = await FeatureRequestEndpoints.bulkAssign(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })
}

export function useBulkDeleteFeatureRequests() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await FeatureRequestEndpoints.bulkDelete(ids)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
      return res
    },
    // Settled, not success: a failure part way through may still have removed some.
    onSettled: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })
}

export function useDeleteFeatureRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await FeatureRequestEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [FEATURE_REQUESTS_KEY] }),
  })
}
