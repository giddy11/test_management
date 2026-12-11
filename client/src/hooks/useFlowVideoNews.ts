import { useCallback, useEffect, useMemo, useState } from "react"
import type { FlowVideo } from "@/types/flowVideo.types"

// A video someone else shared that you haven't seen yet. "Seen" is how far down
// the project's videos you had got the last time its Flow Videos tab was open,
// remembered per person and project in this browser.
//
// The mark is a video's own `createdAt` (the newest one on screen), not the
// browser's clock, so a clock that runs fast or slow can't hide a video.
// Until someone has opened the tab once, "new" means shared in the last few days.
const FIRST_LOOK_MS = 3 * 24 * 3600 * 1000

const storageKey = (userId: string, projectId: string) => `tm_flowVideosSeen:${userId}:${projectId}`

function readSeen(key: string | null): number | null {
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    const ms = raw === null ? NaN : Number(raw)
    return Number.isFinite(ms) ? ms : null
  } catch {
    return null
  }
}

function writeSeen(key: string, ms: number): void {
  try {
    localStorage.setItem(key, String(ms))
  } catch {
    // Storage blocked or full: the tab just shows the same videos as new next time.
  }
}

const cutoffFor = (seenAt: number | null) => seenAt ?? Date.now() - FIRST_LOOK_MS

// `watching`: the Flow Videos tab is open, so everything on it is being seen.
export function useFlowVideoNews(projectId: string, userId: string | undefined, videos: FlowVideo[], watching: boolean) {
  const key = userId && projectId ? storageKey(userId, projectId) : null
  const [seen, setSeen] = useState(() => ({ key, at: readSeen(key) }))
  // The person or project changed: read theirs, not the last one's.
  let current = seen
  if (seen.key !== key) {
    current = { key, at: readSeen(key) }
    setSeen(current)
  }

  const mine = useCallback((v: FlowVideo) => Boolean(userId) && v.createdById === userId, [userId])
  const isUnseenSince = useCallback(
    (v: FlowVideo, cutoff: number) => !mine(v) && new Date(v.createdAt).getTime() > cutoff,
    [mine]
  )

  // What the tab shows on its label. Nothing before we know who is looking (we
  // couldn't tell their own videos from other people's).
  const newCount = useMemo(() => {
    if (!key) return 0
    const cutoff = cutoffFor(current.at)
    return videos.filter((v) => isUnseenSince(v, cutoff)).length
  }, [key, videos, current.at, isUnseenSince])

  // What was new when the tab was opened, kept for the whole visit: the label
  // clears at once, but the videos on the page keep their "New" mark until the
  // person leaves.
  const [visitCutoff, setVisitCutoff] = useState<number | null>(null)
  useEffect(() => {
    setVisitCutoff(watching ? cutoffFor(readSeen(key)) : null)
  }, [watching, key])

  // While the tab is open, everything on it counts as seen.
  const newest = useMemo(() => videos.reduce((max, v) => Math.max(max, new Date(v.createdAt).getTime()), 0), [videos])
  useEffect(() => {
    if (!watching || !key || newest === 0) return
    const stored = readSeen(key)
    if (stored === null || newest > stored) {
      writeSeen(key, newest)
      setSeen({ key, at: newest })
    }
  }, [watching, key, newest])

  const isNew = useCallback(
    (v: FlowVideo) => key !== null && isUnseenSince(v, visitCutoff ?? cutoffFor(current.at)),
    [key, isUnseenSince, visitCutoff, current.at]
  )

  return { newCount, isNew }
}
