import { useEffect, useState, type RefObject } from "react"

// How far into the video the player is, in seconds (it updates as the video plays
// or is skipped through). `resetKey` is whatever makes it a different video, or
// the video appearing at all (the player may not exist yet when this first runs).
export function useVideoTime(player: RefObject<HTMLVideoElement | null>, resetKey: unknown): number {
  const [time, setTime] = useState(0)
  useEffect(() => {
    setTime(0)
    const video = player.current
    if (!video) return
    const update = () => setTime(video.currentTime)
    video.addEventListener("timeupdate", update)
    video.addEventListener("seeked", update)
    return () => {
      video.removeEventListener("timeupdate", update)
      video.removeEventListener("seeked", update)
    }
  }, [player, resetKey])
  return time
}

// Jumps the player to a moment and plays from there.
export function seekTo(player: RefObject<HTMLVideoElement | null>, seconds: number) {
  const video = player.current
  if (!video) return
  video.currentTime = seconds
  void video.play().catch(() => undefined) // a browser may refuse to start sound on its own
}
