import { useQuery } from "@tanstack/react-query"
import { FeatureAgentEndpoints } from "@/endpoints/featureAgent.endpoints"
import { ApiError } from "@/transport/http"
import type { LatestFeatureAssessment } from "@/types/featureAssessment.types"

const KEY = "feature-assessments"

// Every Feature Fit analysis of this request, newest first.
export function useFeatureAssessments(featureRequestId: string) {
  return useQuery({
    queryKey: [KEY, "history", featureRequestId],
    queryFn: async () => {
      const res = await FeatureAgentEndpoints.history(featureRequestId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(featureRequestId),
    // An older server without Feature Fit: just show nothing.
    retry: false,
  })
}

// The latest analysis of every request in the project, by request id.
export function useLatestFeatureAssessments(projectId: string) {
  return useQuery({
    queryKey: [KEY, "latest", projectId],
    queryFn: async () => {
      const res = await FeatureAgentEndpoints.latest(projectId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      const byRequest: Record<string, LatestFeatureAssessment> = {}
      for (const a of res.data ?? []) byRequest[a.featureRequestId] = a
      return byRequest
    },
    enabled: Boolean(projectId),
    retry: false,
  })
}
