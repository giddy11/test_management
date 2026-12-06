import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BugAgentEndpoints } from "@/endpoints/bugAgent.endpoints"
import { ApiError } from "@/transport/http"
import { BUGS_KEY } from "@/hooks/useBugs"
import type { BugTestCaseDraft, LatestBugCheck } from "@/types/bugCheck.types"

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

// Saves a check's drafted test case to a suite; it becomes the bug's related
// test case, so the bug and the case lists are refetched.
export function useSaveBugTestCase(bugId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: BugTestCaseDraft & { suiteId: string; automatedTest: { path: string; name: string; runner: string } | null }) => {
      const res = await BugAgentEndpoints.saveTestCase(bugId, body)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [BUGS_KEY] })
      void qc.invalidateQueries({ queryKey: ["cases"] })
      void qc.invalidateQueries({ queryKey: ["suites"] })
    },
  })
}
