// endpoints/testGuide.endpoints.ts — testing guides (/api/v1/test-guides).
import { wrapCall, BULK_TIMEOUT_MS } from "@/transport/http"
import type {
  CreateTestGuidePayload,
  GuideAssigneeInput,
  GuideCheckMark,
  GuideForBug,
  GuideFromSpecPayload,
  Readiness,
  ReadinessSummary,
  GuideProgressRow,
  TestGuide,
  TestGuideCheckStatus,
  TestGuideListItem,
  TestGuideStatus,
} from "@/types/testGuide.types"

const obj = (p: unknown) => p as Record<string, unknown>

export const TestGuideEndpoints = {
  fetchAll: (params: {
    projectId: string
    status?: TestGuideStatus
    assignedTo?: "me"
    page?: number
    limit?: number
  }) =>
    wrapCall<TestGuideListItem[]>("GET", "/api/v1/test-guides", obj(params)),
  fetchById: (id: string) => wrapCall<TestGuide>("GET", `/api/v1/test-guides/${id}`),
  create: (payload: CreateTestGuidePayload) =>
    wrapCall<TestGuide>("POST", "/api/v1/test-guides", obj(payload), { timeoutMs: 60000 }),
  update: (id: string, payload: { title?: string; feature?: string | null; content?: unknown }) =>
    wrapCall<TestGuide>("PATCH", `/api/v1/test-guides/${id}`, obj(payload), { timeoutMs: 60000 }),
  assign: (id: string, assignees: GuideAssigneeInput[]) =>
    wrapCall<TestGuide>("PUT", `/api/v1/test-guides/${id}/assignees`, { assignees }, { timeoutMs: BULK_TIMEOUT_MS }),
  setStatus: (id: string, status: TestGuideStatus) =>
    wrapCall<TestGuide>("PATCH", `/api/v1/test-guides/${id}/status`, { status }),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/test-guides/${id}`),
  removeMany: (projectId: string, ids: string[]) =>
    wrapCall<{ deleted: number; skipped: number }>("POST", "/api/v1/test-guides/bulk-delete", { projectId, ids }),
  setStatusMany: (projectId: string, ids: string[], status: TestGuideStatus) =>
    wrapCall<{ changed: number; already: number; skipped: number }>("POST", "/api/v1/test-guides/bulk-status", {
      projectId,
      ids,
      status,
    }),
  setCheck: (id: string, checkId: string, status: TestGuideCheckStatus | null, note?: string | null) =>
    wrapCall<GuideCheckMark | null>(
      "PUT",
      `/api/v1/test-guides/${id}/checks/${encodeURIComponent(checkId)}`,
      { status, note: note ?? null }
    ),
  linkCheck: (id: string, checkId: string, links: { bugId?: string; featureRequestId?: string }) =>
    wrapCall<GuideCheckMark>("PUT", `/api/v1/test-guides/${id}/checks/${encodeURIComponent(checkId)}/links`, links),
  guidesForBug: (projectId: string, bugId: string) =>
    wrapCall<GuideForBug[]>("GET", "/api/v1/test-guides/for-bug", { projectId, bugId }),
  addRegressionCheck: (id: string, bugId: string) =>
    wrapCall<TestGuide>("POST", `/api/v1/test-guides/${id}/regression-checks`, { bugId }),
  readiness: (projectId: string) => wrapCall<Readiness>("GET", "/api/v1/test-guides/readiness", { projectId }),
  readinessSummary: (projectId: string) =>
    wrapCall<ReadinessSummary>("POST", "/api/v1/test-guides/readiness/summary", { projectId }, { timeoutMs: 120000 }),
  fromSpec: (payload: GuideFromSpecPayload) =>
    wrapCall<{ guide: TestGuide; imagesIgnored: boolean; creditsCharged: number }>(
      "POST",
      "/api/v1/test-guides/from-spec",
      obj(payload),
      { timeoutMs: 300000 }
    ),
  progress: (id: string, params: { page?: number; limit?: number } = {}) =>
    wrapCall<GuideProgressRow[]>("GET", `/api/v1/test-guides/${id}/progress`, obj(params)),
}
