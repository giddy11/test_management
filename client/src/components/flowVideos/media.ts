// components/flowVideos/media.ts — addresses and labels for flow videos.

const CLOUDINARY_VIDEO = /\/video\/upload\//

// Recordings are WebM, which Safari can't play, and Chrome can't play most .mov
// files. Cloudinary hands out the same video as MP4 when the address ends in
// .mp4 (the server has it made at upload), so that's offered second: each
// browser plays the first it can.
export function mp4Url(url: string): string | null {
  return CLOUDINARY_VIDEO.test(url) && /\.(webm|mov)(\?|$)/i.test(url) ? url.replace(/\.(webm|mov)(\?|$)/i, ".mp4$2") : null
}

// The still on the video's card: the frame at 1 s, as made at upload (server:
// VIDEO_POSTER_TRANSFORMATION in shared/services/storage.service.js; keep alike).
export function posterUrl(url: string): string | null {
  if (!CLOUDINARY_VIDEO.test(url)) return null
  return url.replace(CLOUDINARY_VIDEO, "/video/upload/so_1,w_640,c_limit/").replace(/\.[a-z0-9]+(\?|$)/i, ".jpg$1")
}

// "12:05" or "1:02:03".
export function clock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return ""
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`
}

// "1 h 20 min" or "14 min", for a total.
export function longDuration(seconds: number): string {
  const min = Math.round(seconds / 60)
  if (min < 1) return `${Math.round(seconds)} s`
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`
}

export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`

export const initials = (name: string | null) =>
  (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?"

// Shared in the last three days.
export const isNew = (iso: string) => Date.now() - new Date(iso).getTime() < 3 * 24 * 3600 * 1000
