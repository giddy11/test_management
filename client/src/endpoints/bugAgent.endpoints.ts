// endpoints/bugAgent.endpoints.ts — what the VS Code extension's bug runner
// recorded on bugs (/api/v1/bug-agent), and saving a check's drafted test case
// to a suite.
import { wrapCall } from "@/transport/http"
import type { BugCheck, BugTestCaseDraft, LatestBugCheck, SavedBugTestCase } from "@/types/bugCheck.types"

export const BugAgentEndpoints = {
  history: (bugId: string, limit = 30) => wrapCall<BugCheck[]>("GET", `/api/v1/bug-agent/bugs/${bugId}/checks?limit=${limit}`),
  latest: (projectId: string) =>
    wrapCall<LatestBugCheck[]>("GET", `/api/v1/bug-agent/checks?projectId=${encodeURIComponent(projectId)}`),
  saveTestCase: (
    bugId: string,
    body: BugTestCaseDraft & { suiteId: string; automatedTest: { path: string; name: string; runner: string } | null }
  ) => wrapCall<SavedBugTestCase>("POST", `/api/v1/bug-agent/bugs/${bugId}/test-case`, { ...body, source: "web" }),
}
