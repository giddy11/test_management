// endpoints/bugAgent.endpoints.ts — what the VS Code extension's bug runner
// recorded on bugs (/api/v1/bug-agent). The web app only reads these.
import { wrapCall } from "@/transport/http"
import type { BugCheck, LatestBugCheck } from "@/types/bugCheck.types"

export const BugAgentEndpoints = {
  history: (bugId: string, limit = 30) => wrapCall<BugCheck[]>("GET", `/api/v1/bug-agent/bugs/${bugId}/checks?limit=${limit}`),
  latest: (projectId: string) =>
    wrapCall<LatestBugCheck[]>("GET", `/api/v1/bug-agent/checks?projectId=${encodeURIComponent(projectId)}`),
}
