// hooks/useMyWork.ts — the signed-in person's own work: counts for the strip
// under the header, and the list on the My work page.
//
// The counts go stale the moment something is assigned, closed or reported, so
// besides a slow poll they refresh: when the tab comes back into focus (the
// strip opens items in new tabs, and that's where they get closed), when a new
// notification arrives (assignments notify), and after any change saved in
// this tab.
import { useEffect, useRef } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { MyWorkEndpoints } from "@/endpoints/myWork.endpoints"
import { ApiError } from "@/transport/http"
import { useAuth } from "@/contexts/AuthContext"
import { WORK_KINDS, type WorkListParams } from "@/types/myWork.types"

// The server may know kinds this build doesn't yet (an installed app runs its
// cached code until it updates); leave those out rather than break the header.
const isKnownKind = (row: { kind: string }): boolean => (WORK_KINDS as readonly string[]).includes(row.kind)

export const MY_WORK_KEY = ["my-work"]
const SUMMARY_KEY = [...MY_WORK_KEY, "summary"]
// Owned by useUnreadCount (hooks/useNotifications.ts).
const UNREAD_COUNT_KEY = ["notifications", "unread-count"]

// Mount once (the header strip does): keeps every my-work query fresh.
export function useMyWorkAutoRefresh() {
  const qc = useQueryClient()
  const lastUnread = useRef<unknown>(undefined)

  useEffect(() => {
    const refresh = () => qc.invalidateQueries({ queryKey: MY_WORK_KEY })
    const offQueries = qc.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return
      const key = event.query.queryKey
      if (key[0] !== UNREAD_COUNT_KEY[0] || key[1] !== UNREAD_COUNT_KEY[1]) return
      // The count is polled; only a change means something new arrived.
      const count = event.query.state.data
      if (lastUnread.current !== undefined && count !== lastUnread.current) refresh()
      lastUnread.current = count
    })
    const offMutations = qc.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") refresh()
    })
    return () => {
      offQueries()
      offMutations()
    }
  }, [qc])
}

export function useMyWorkSummary() {
  const { user } = useAuth()
  return useQuery({
    queryKey: SUMMARY_KEY,
    queryFn: async () => {
      const res = await MyWorkEndpoints.summary()
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return { assigned: res.data.assigned.filter(isKnownKind), reported: res.data.reported.filter(isKnownKind) }
    },
    enabled: !!user,
    staleTime: 30_000,
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
  })
}

export function useMyWorkList(params: WorkListParams) {
  return useQuery({
    queryKey: [...MY_WORK_KEY, "list", params],
    queryFn: async () => {
      const res = await MyWorkEndpoints.list(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: (res.data ?? []).filter(isKnownKind), meta: res.meta }
    },
    refetchOnWindowFocus: true,
    placeholderData: (previous) => previous,
  })
}
