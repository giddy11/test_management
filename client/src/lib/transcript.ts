// lib/transcript.ts — the text of what is said in a flow video.
//
// A transcript is plain text, one line per stretch of speech, each starting with
// the time it was said:
//
//   [0:05] First I open the cart.
//   [0:12] Then I press checkout and the page goes blank.
//
// The time is what lets a viewer click a line to jump there. A line without one
// (a transcript pasted from somewhere else) is still shown, it just can't be
// clicked. Keep the format alike in the browser extension's recorder.

export interface TranscriptLine {
  // Seconds into the video, or null for a line that has no time.
  at: number | null
  text: string
}

// "[1:05]" or "[1:02:03]" at the start of a line, then the words.
const LINE = /^\s*\[(\d{1,3}(?::\d{2}){1,2})\]\s*(.*)$/

const toSeconds = (stamp: string): number => stamp.split(":").reduce((total, part) => total * 60 + Number(part), 0)

// "0:05", "12:30" or "1:02:03".
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`
}

// One line of a transcript.
export const transcriptLine = (seconds: number, text: string): string => `[${stamp(seconds)}] ${text.replace(/\s+/g, " ").trim()}`

// What a person types for a moment in the video: "1:05", "0:20", "1:02:03" or just
// seconds ("65"). null when it is not a time (including empty).
export function parseStamp(text: string): number | null {
  const t = text.trim().replace(/^\[|\]$/g, "")
  if (/^\d{1,3}(?::\d{1,2}){1,2}$/.test(t)) {
    const parts = t.split(":").map(Number)
    if (parts.slice(1).some((p) => p > 59)) return null
    return parts.reduce((total, part) => total * 60 + part, 0)
  }
  return /^\d{1,5}$/.test(t) ? Number(t) : null
}

// The lines of a transcript (blank ones dropped).
export function parseTranscript(text: string): TranscriptLine[] {
  const lines: TranscriptLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue
    const m = LINE.exec(raw)
    if (m) lines.push({ at: toSeconds(m[1]), text: m[2].trim() })
    else lines.push({ at: null, text: raw.trim() })
  }
  return lines
}

// The line being said at `seconds`: the last one that has begun. -1 before the first.
export function activeLine(lines: TranscriptLine[], seconds: number): number {
  let active = -1
  lines.forEach((l, i) => {
    if (l.at !== null && l.at <= seconds) active = i
  })
  return active
}
