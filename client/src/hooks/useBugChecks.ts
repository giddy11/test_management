import { useQuery } from "@tanstack/react-query"
import { BugAgentEndpoints } from "@/endpoints/bugAgent.endpoints"
import { ApiError } from "@/transport/http"
import type { LatestBugCheck } from "@/types/bugCheck.types"

const KEY = "bug-checks"

// Everything developers ran on this bug from VS Code, newest first.
export function useBugChecks(bugId: string) {
  return useQuery({
    queryKey: [KEY, "history", bugId],
    queryFn: async () => {
      const res = await BugAgentEndpoints.history(bugId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(bugId),
  })
}

// The latest check of each kind on every bug in the project, grouped by bug.
export function useLatestBugChecks(projectId: string) {
  return useQuery({
    queryKey: [KEY, "latest", projectId],
    queryFn: async () => {
      const res = await BugAgentEndpoints.latest(projectId)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      const byBug: Record<string, LatestBugCheck[]> = {}
      for (const c of res.data ?? []) (byBug[c.bugId] ??= []).push(c)
      return byBug
    },
    enabled: Boolean(projectId),
    // An older server without the bug runner: just show nothing.
    retry: false,
  })
}
