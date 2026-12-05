// endpoints/featureAgent.endpoints.ts — Feature Fit analyses the VS Code
// extension recorded on feature requests (/api/v1/feature-agent). The web app
// only reads these.
import { wrapCall } from "@/transport/http"
import type { FeatureAssessment, LatestFeatureAssessment } from "@/types/featureAssessment.types"

export const FeatureAgentEndpoints = {
  history: (featureRequestId: string, limit = 20) =>
    wrapCall<FeatureAssessment[]>("GET", `/api/v1/feature-agent/feature-requests/${featureRequestId}/assessments?limit=${limit}`),
  latest: (projectId: string) =>
    wrapCall<LatestFeatureAssessment[]>("GET", `/api/v1/feature-agent/assessments?projectId=${encodeURIComponent(projectId)}`),
}
