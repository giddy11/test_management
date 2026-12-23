// What the "Clean up with AI" pieces for a transcript share (CleanTranscript.tsx and
// useCleanSavedTranscript.tsx).
import { useAiStatus } from "@/hooks/useAi"
import type { CleanedTranscript } from "@/types/flowVideo.types"

// Under this there is nothing worth sending (the server's own floor is about the same).
export const CLEAN_MIN_CHARS = 20
export const CLEAN_NOT_SET_UP = "AI isn't set up for you. An admin can add a key in Settings → AI."
export const cleanFailure = (e: unknown) => (e instanceof Error ? e.message : "The AI couldn't clean up the transcript. Try again.")

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// What happened, in a sentence.
export function cleanSummary(r: Pick<CleanedTranscript, "changed" | "dropped">): string {
  if (!r.changed && !r.dropped) return "Nothing needed tidying."
  const parts = [r.changed ? `tidied ${plural(r.changed, "line", "lines")}` : "", r.dropped ? `took out ${plural(r.dropped, "line", "lines")} with only filler` : ""].filter(Boolean)
  const text = parts.join(" and ")
  return text.charAt(0).toUpperCase() + text.slice(1) + "."
}

// Whether the AI is set up for this person (true until the status says otherwise).
export function useCleanAvailable(): boolean {
  const status = useAiStatus("flow_video_guide")
  return !(status.data && !status.data.available)
}
