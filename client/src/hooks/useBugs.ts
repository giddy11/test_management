import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { BugEndpoints } from "@/endpoints/bug.endpoints"
import { ApiError } from "@/transport/http"
import { PROJECTS_KEY } from "@/hooks/useProjects"
import { TICKET_LINKS_KEY } from "@/hooks/useTicketLinks"
import type { BugSearchField, CreateBugPayload, ManageBugPayload, MoveBugPayload } from "@/types/bug.types"
import type { BugStatus, BugSeverity, BugPriority } from "@/lib/enums"

export const BUGS_KEY = "bugs"

interface BugQuery {
  page?: number
  limit?: number
  status?: BugStatus
  severity?: BugSeverity
  priority?: BugPriority
  assignedToId?: string
  search?: string
  searchBy?: BugSearchField
  from?: string
  to?: string
  // Not yet Fixed/Verified/Closed — the tab-count "pending" figure.
  pending?: boolean
}

export function useBugs(projectId: string, params: BugQuery = {}) {
  return useQuery({
    queryKey: [BUGS_KEY, projectId, params],
    queryFn: async () => {
      const res = await BugEndpoints.fetchAll({ projectId, limit: 20, ...params })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
    enabled: Boolean(projectId),
  })
}

export function useBug(id: string) {
  return useQuery({
    queryKey: [BUGS_KEY, "detail", id],
    queryFn: async () => {
      const res = await BugEndpoints.fetchById(id)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(id),
  })
}

// Several bugs by id, sharing the cache with useBug (same key). Ones that
// fail (deleted, no access) come back undefined.
export function useBugsByIds(ids: string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: [BUGS_KEY, "detail", id],
      queryFn: async () => {
        const res = await BugEndpoints.fetchById(id)
        if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
        return res.data
      },
    })),
  }).map((q) => q.data)
}

// Every status the bug has entered, oldest first. Status changes invalidate
// BUGS_KEY as a whole, so this refreshes with them.
export function useBugHistory(id: string) {
  return useQuery({
    queryKey: [BUGS_KEY, "history", id],
    queryFn: async () => {
      const res = await BugEndpoints.history(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id),
  })
}

export function useBugByCode(code: string) {
  return useQuery({
    queryKey: [BUGS_KEY, "detail-by-code", code],
    queryFn: async () => {
      const res = await BugEndpoints.fetchByCode(code)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(code),
  })
}

export function useCreateBug() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateBugPayload) => {
      const res = await BugEndpoints.create(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })
}

export function useManageBug() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: ManageBugPayload }) => {
      const res = await BugEndpoints.manage(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })
}

// Switches a bug to another project. Beyond the bug lists, the old and new
// project's counts change, and the bug's links to other tickets are dropped.
export function useMoveBug() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: MoveBugPayload }) => {
      const res = await BugEndpoints.move(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (bug) => {
      // The detail page follows the bug to its new project; with the old project
      // still cached it would bounce back there until the refetch lands.
      qc.setQueryData([BUGS_KEY, "detail", bug.id], bug)
      void qc.invalidateQueries({ queryKey: [BUGS_KEY] })
      void qc.invalidateQueries({ queryKey: [PROJECTS_KEY] })
      void qc.invalidateQueries({ queryKey: [TICKET_LINKS_KEY] })
    },
  })
}

export function useBulkAssignBugs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { ids: string[]; assignedToId: string }) => {
      const res = await BugEndpoints.bulkAssign(payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })
}

export function useBulkDeleteBugs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await BugEndpoints.bulkDelete(ids)
      if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
      return res
    },
    // Settled, not success: a failure part way through may still have removed some.
    onSettled: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })
}

export function useDeleteBug() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await BugEndpoints.remove(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [BUGS_KEY] }),
  })
}
