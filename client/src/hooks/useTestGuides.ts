import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { TestGuideEndpoints } from "@/endpoints/testGuide.endpoints"
import { ApiError } from "@/transport/http"
import type {
  CreateTestGuidePayload,
  GuideAssigneeInput,
  GuideFromSpecPayload,
  TestGuideCheckStatus,
  TestGuideStatus,
} from "@/types/testGuide.types"

const GUIDES = "test-guides"

export function useTestGuides(projectId: string, opts: { assignedToMe?: boolean } = {}) {
  const assignedToMe = Boolean(opts.assignedToMe)
  return useQuery({
    queryKey: [GUIDES, projectId, { assignedToMe }],
    queryFn: async () => {
      const res = await TestGuideEndpoints.fetchAll({
        projectId,
        limit: 100,
        ...(assignedToMe && { assignedTo: "me" as const }),
      })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(projectId),
  })
}

export function useTestGuide(id: string) {
  return useQuery({
    queryKey: [GUIDES, "detail", id],
    queryFn: async () => {
      const res = await TestGuideEndpoints.fetchById(id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(id),
  })
}

export function useGuideProgress(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [GUIDES, "progress", id],
    queryFn: async () => {
      const res = await TestGuideEndpoints.progress(id, { limit: 100 })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id) && enabled,
  })
}

export function useCreateTestGuide() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateTestGuidePayload) => {
      const res = await TestGuideEndpoints.create(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (guide) => qc.invalidateQueries({ queryKey: [GUIDES, guide.projectId] }),
  })
}

export function useUpdateTestGuide(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { title?: string; feature?: string | null; content?: unknown }) => {
      const res = await TestGuideEndpoints.update(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (guide) => {
      qc.setQueryData([GUIDES, "detail", id], guide)
      qc.invalidateQueries({ queryKey: [GUIDES, guide.projectId] })
    },
  })
}

// Replaces the guide's testers (managers only).
export function useAssignGuide(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (assignees: GuideAssigneeInput[]) => {
      const res = await TestGuideEndpoints.assign(id, assignees)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (guide) => {
      qc.setQueryData([GUIDES, "detail", id], guide)
      qc.invalidateQueries({ queryKey: [GUIDES, guide.projectId] })
      qc.invalidateQueries({ queryKey: [GUIDES, "readiness"] })
    },
  })
}

export function useSetGuideStatus(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (status: TestGuideStatus) => {
      const res = await TestGuideEndpoints.setStatus(id, status)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    onSuccess: (guide) => {
      qc.setQueryData([GUIDES, "detail", id], guide)
      qc.invalidateQueries({ queryKey: [GUIDES, guide.projectId] })
    },
  })
}

export function useDeleteTestGuide(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await TestGuideEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [GUIDES, projectId] }),
  })
}

// Deletes several guides at once; the server skips any the caller may not delete.
export function useDeleteTestGuides(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await TestGuideEndpoints.removeMany(projectId, ids)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [GUIDES, projectId] })
      qc.invalidateQueries({ queryKey: [GUIDES, "readiness"] })
    },
  })
}

// Publishes several guides, or moves them back to draft (managers only).
export function useSetGuidesStatus(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { ids: string[]; status: TestGuideStatus }) => {
      const res = await TestGuideEndpoints.setStatusMany(projectId, v.ids, v.status)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [GUIDES, projectId] })
      qc.invalidateQueries({ queryKey: [GUIDES, "detail"] })
      qc.invalidateQueries({ queryKey: [GUIDES, "readiness"] })
    },
  })
}

export function useSetGuideCheck(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { checkId: string; status: TestGuideCheckStatus | null; note?: string | null }) => {
      const res = await TestGuideEndpoints.setCheck(id, v.checkId, v.status, v.note)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [GUIDES, "detail", id] })
      qc.invalidateQueries({ queryKey: [GUIDES, "progress", id] })
      qc.invalidateQueries({ queryKey: [GUIDES, "readiness"] })
    },
  })
}

// After a bug / feature request is filed from a step: remember which, so the
// step shows it.
export function useLinkGuideCheck(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { checkId: string; bugId?: string; featureRequestId?: string }) => {
      const res = await TestGuideEndpoints.linkCheck(id, v.checkId, { bugId: v.bugId, featureRequestId: v.featureRequestId })
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [GUIDES, "detail", id] })
      qc.invalidateQueries({ queryKey: [GUIDES, "progress", id] })
      qc.invalidateQueries({ queryKey: [GUIDES, "readiness"] })
    },
  })
}

export function useGuidesForBug(projectId: string, bugId: string) {
  return useQuery({
    queryKey: [GUIDES, "for-bug", projectId, bugId],
    queryFn: async () => {
      const res = await TestGuideEndpoints.guidesForBug(projectId, bugId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(projectId && bugId),
  })
}

export function useAddRegressionCheck() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { guideId: string; bugId: string }) => {
      const res = await TestGuideEndpoints.addRegressionCheck(v.guideId, v.bugId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: [GUIDES, "detail", v.guideId] })
      qc.invalidateQueries({ queryKey: [GUIDES] })
    },
  })
}

export function useReadiness(projectId: string) {
  return useQuery({
    queryKey: [GUIDES, "readiness", projectId],
    queryFn: async () => {
      const res = await TestGuideEndpoints.readiness(projectId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(projectId),
  })
}

export function useReadinessSummary(projectId: string) {
  return useMutation({
    mutationFn: async () => {
      const res = await TestGuideEndpoints.readinessSummary(projectId)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
  })
}

// One AI request writes the whole guide; it's saved as a draft.
export function useGuideFromSpec() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: GuideFromSpecPayload) => {
      const res = await TestGuideEndpoints.fromSpec(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (r) => qc.invalidateQueries({ queryKey: [GUIDES, r.guide.projectId] }),
  })
}
