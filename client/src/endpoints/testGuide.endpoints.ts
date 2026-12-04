// endpoints/testGuide.endpoints.ts — testing guides (/api/v1/test-guides).
import { wrapCall } from "@/transport/http"
import type {
  CreateTestGuidePayload,
  GuideCheckMark,
  GuideProgressRow,
  TestGuide,
  TestGuideCheckStatus,
  TestGuideListItem,
  TestGuideStatus,
} from "@/types/testGuide.types"

const obj = (p: unknown) => p as Record<string, unknown>

export const TestGuideEndpoints = {
  fetchAll: (params: { projectId: string; status?: TestGuideStatus; page?: number; limit?: number }) =>
    wrapCall<TestGuideListItem[]>("GET", "/api/v1/test-guides", obj(params)),
  fetchById: (id: string) => wrapCall<TestGuide>("GET", `/api/v1/test-guides/${id}`),
  create: (payload: CreateTestGuidePayload) =>
    wrapCall<TestGuide>("POST", "/api/v1/test-guides", obj(payload), { timeoutMs: 60000 }),
  update: (id: string, payload: { title?: string; feature?: string | null; content?: unknown }) =>
    wrapCall<TestGuide>("PATCH", `/api/v1/test-guides/${id}`, obj(payload), { timeoutMs: 60000 }),
  setStatus: (id: string, status: TestGuideStatus) =>
    wrapCall<TestGuide>("PATCH", `/api/v1/test-guides/${id}/status`, { status }),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/test-guides/${id}`),
  setCheck: (id: string, checkId: string, status: TestGuideCheckStatus | null, note?: string | null) =>
    wrapCall<GuideCheckMark | null>(
      "PUT",
      `/api/v1/test-guides/${id}/checks/${encodeURIComponent(checkId)}`,
      { status, note: note ?? null }
    ),
  linkCheck: (id: string, checkId: string, links: { bugId?: string; featureRequestId?: string }) =>
    wrapCall<GuideCheckMark>("PUT", `/api/v1/test-guides/${id}/checks/${encodeURIComponent(checkId)}/links`, links),
  progress: (id: string, params: { page?: number; limit?: number } = {}) =>
    wrapCall<GuideProgressRow[]>("GET", `/api/v1/test-guides/${id}/progress`, obj(params)),
}
