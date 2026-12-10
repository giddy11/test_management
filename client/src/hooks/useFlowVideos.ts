import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { FlowVideoEndpoints } from "@/endpoints/flowVideo.endpoints"
import { ApiError } from "@/transport/http"
import { PROJECTS_KEY } from "@/hooks/useProjects"
import type { CreateFlowVideoPayload, MoveFlowVideoPayload, UpdateFlowVideoPayload } from "@/types/flowVideo.types"

const KEY = "flowVideos"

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
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, projectId] }),
  })
}

// Switches a video to another project: it leaves this project's gallery and joins
// the other's, and the project counts change.
export function useMoveFlowVideo(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...payload }: MoveFlowVideoPayload & { id: string }) => {
      const res = await FlowVideoEndpoints.move(id, payload)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode, res.errors)
      return res.data
    },
    onSuccess: (video) => {
      void qc.invalidateQueries({ queryKey: [KEY, projectId] })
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
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, projectId] }),
  })
}
