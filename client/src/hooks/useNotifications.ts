import { useEffect, useRef } from "react"
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query"
import { NotificationEndpoints } from "@/endpoints/notification.endpoints"
import { ApiError } from "@/transport/http"
import { useAuth } from "@/contexts/AuthContext"
import { playNotificationSound } from "@/lib/notificationSound"
import type { AppNotification } from "@/types/notification.types"

const LIST_KEY = ["notifications", "list"]
const COUNT_KEY = ["notifications", "unread-count"]
const PAGE_SIZE = 20

interface NotificationPage {
  items: AppNotification[]
  hasNext: boolean
}

export function useUnreadCount() {
  const { user } = useAuth()
  const prevCount = useRef<number | null>(null)

  const query = useQuery({
    queryKey: COUNT_KEY,
    queryFn: async () => {
      const res = await NotificationEndpoints.unreadCount()
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data.count
    },
    refetchInterval: 30_000, // poll every 30s
    refetchOnWindowFocus: true,
  })

  // Chime on a genuine rise in unread count — skip the first fetch so it
  // doesn't sound off just for landing on the page with existing unreads.
  useEffect(() => {
    if (query.data === undefined) return
    if (prevCount.current !== null && query.data > prevCount.current && user?.notificationSoundEnabled !== false) {
      playNotificationSound()
    }
    prevCount.current = query.data
  }, [query.data, user?.notificationSoundEnabled])

  return query
}

export type NotificationFilter = "all" | "unread" | "read"

// Pages of notifications, newest first. Each tab is its own list, filtered by the
// server: filtering the newest page in the browser hid unread ones that were
// older than a full page of read ones (the badge said 45, the tab said none).
export function useNotifications(open: boolean, filter: NotificationFilter) {
  return useInfiniteQuery({
    queryKey: [...LIST_KEY, filter],
    queryFn: async ({ pageParam }) => {
      const res = await NotificationEndpoints.fetchAll({ page: pageParam, limit: PAGE_SIZE, filter })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { items: res.data ?? [], hasNext: res.meta?.hasNext ?? false }
    },
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.hasNext ? pages.length + 1 : undefined),
    enabled: open, // only fetch the list when the dropdown is open
  })
}

// Applies a change to every cached tab's list (All, Unread and Read each keep one).
function updateCachedLists(qc: QueryClient, update: (items: AppNotification[]) => AppNotification[]) {
  qc.setQueriesData<InfiniteData<NotificationPage>>({ queryKey: LIST_KEY }, (data) =>
    data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: update(p.items) })) } : data
  )
}

function isCachedUnread(qc: QueryClient, id: string): boolean {
  return qc
    .getQueriesData<InfiniteData<NotificationPage>>({ queryKey: LIST_KEY })
    .some(([, data]) => data?.pages.some((p) => p.items.some((n) => n.id === id && !n.read)))
}

export function useMarkRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await NotificationEndpoints.markRead(id)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    // Update the bell + list immediately on click.
    onMutate: (id) => {
      if (isCachedUnread(qc, id)) {
        qc.setQueryData<number>(COUNT_KEY, (c) => Math.max(0, (c ?? 1) - 1))
      }
      updateCachedLists(qc, (items) => items.map((n) => (n.id === id ? { ...n, read: true } : n)))
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: COUNT_KEY })
      qc.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
}

export function useMarkAllRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const res = await NotificationEndpoints.markAllRead()
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res
    },
    onMutate: () => {
      qc.setQueryData<number>(COUNT_KEY, 0)
      updateCachedLists(qc, (items) => items.map((n) => ({ ...n, read: true })))
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: COUNT_KEY })
      qc.invalidateQueries({ queryKey: LIST_KEY })
    },
  })
}
