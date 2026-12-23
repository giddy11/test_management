// lib/readAloud.ts — a flow video's transcript as something to read aloud in step with the video,
// in one of the browser's own voices (see components/flowVideos/useVideoVoice.ts).
import { parseTranscript } from "@/lib/transcript"

export interface SpokenLine {
  // Seconds into the video where it starts.
  at: number
  text: string
}

// The lines worth saying, in order. A line with no time is said with the one before it, and one
// with nothing to say (no letters or digits) is left out.
export function spokenLines(transcript: string): SpokenLine[] {
  const lines: SpokenLine[] = []
  for (const line of parseTranscript(transcript)) {
    if (!/[\p{L}\p{N}]/u.test(line.text)) continue
    const last = lines[lines.length - 1]
    if (line.at === null && last) last.text += ` ${line.text}`
    else lines.push({ at: Math.max(line.at ?? 0, last?.at ?? 0), text: line.text })
  }
  return lines
}

// The line that has begun by `seconds` (the last one, when several start together). -1 before the first.
export function lineAt(lines: SpokenLine[], seconds: number): number {
  let at = -1
  for (let i = 0; i < lines.length && lines[i].at <= seconds; i++) at = i
  return at
}

// Browsers say about this many characters a second at normal speed.
const CHARS_A_SECOND = 14
const FASTEST = 2

// How fast to say `text` so it fits in `seconds` of video played at `playbackRate`: never slower
// than normal, never faster than twice that.
export function speakingRate(text: string, seconds: number, playbackRate: number): number {
  const needed = text.length / CHARS_A_SECOND
  const available = Math.max(0.5, seconds) / playbackRate
  return Math.round(Math.min(FASTEST, Math.max(1, needed / available)) * 100) / 100
}

// Some browsers stop in the middle of a long text, so it is handed over in pieces of at most
// `max` characters, cut at the ends of sentences where possible. Joined, they are `text` again.
export function speakingPieces(text: string, max = 200): string[] {
  const pieces: string[] = []
  let rest = text
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "))
    const cut = sentence > max / 3 ? sentence + 2 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") + 1 : max
    pieces.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) pieces.push(rest)
  return pieces
}
