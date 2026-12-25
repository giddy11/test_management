// hooks/useRecentChanges.ts — what changed in the app in the last 24 hours, as
// the server reads it from GitHub (the platform owner's Announcements page).
import { useQuery } from "@tanstack/react-query"
import { ApiError, wrapCall } from "@/transport/http"

export interface RecentChange {
  sha: string
  title: string
  at: string
  // The change's page on GitHub.
  url: string
}

interface RecentChanges {
  // False until the server is told which repository to read.
  connected: boolean
  // The newest first.
  changes: RecentChange[]
}

export function useRecentChanges(enabled: boolean) {
  return useQuery({
    queryKey: ["recent-changes"],
    queryFn: async () => {
      const res = await wrapCall<RecentChanges>("GET", "/api/v1/app-updates/recent-changes")
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled,
    // Coming back to the page picks up what was added meanwhile. Not after an error,
    // though: GitHub locks out whoever keeps trying with a token it doesn't accept.
    refetchOnWindowFocus: (query) => query.state.status !== "error",
    retry: false,
  })
}
