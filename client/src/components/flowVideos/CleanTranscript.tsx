import { useState } from "react"
import { Loader2, Sparkles, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCleanTranscript } from "@/hooks/useFlowVideos"
import type { CleanedTranscript } from "@/types/flowVideo.types"
import { CLEAN_MIN_CHARS, CLEAN_NOT_SET_UP, cleanFailure, cleanSummary, useCleanAvailable } from "./cleanTranscriptShared"

// "Clean up with AI" on a transcript: the words as the speech recogniser heard them
// ("um", repeated words, "guarantine" for "quarantine", no punctuation) tidied by the AI,
// each line keeping its time. Two ways to use it:
//   • CleanTranscriptField: next to a transcript box being edited (a new video, or the
//     edit dialog). The tidied text goes in the box; nothing is kept until the person saves,
//     and "Put the original back" undoes it.
//   • useCleanSavedTranscript (its own file): on a saved video's transcript, the button for
//     videos made before this existed. It cleans AND saves.

export function CleanNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null
  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5" data-cy="flow-video-clean-notes">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">Worth checking</p>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-xs">
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  )
}

// ── Next to a transcript box ──────────────────────────────────────────────────

export function CleanTranscriptField({
  projectId,
  title,
  description,
  transcript,
  onChange,
}: {
  projectId: string
  title?: string
  description?: string
  transcript: string
  // Puts text in the transcript box.
  onChange: (text: string) => void
}) {
  const available = useCleanAvailable()
  const clean = useCleanTranscript()
  const [error, setError] = useState("")
  // The text before it was cleaned, for "Put the original back", and what came back.
  const [before, setBefore] = useState<string | null>(null)
  const [result, setResult] = useState<CleanedTranscript | null>(null)

  const run = () => {
    setError("")
    const original = transcript
    clean.mutate(
      { projectId, transcript: original, ...(title?.trim() ? { title: title.trim() } : {}), ...(description?.trim() ? { description: description.trim() } : {}) },
      {
        onSuccess: (data) => {
          setBefore(original)
          setResult(data)
          onChange(data.transcript)
        },
        onError: (e) => setError(cleanFailure(e)),
      }
    )
  }

  const restore = () => {
    if (before !== null) onChange(before)
    setBefore(null)
    setResult(null)
  }

  const tooShort = transcript.trim().length < CLEAN_MIN_CHARS
  return (
    <div className="space-y-1.5" data-cy="flow-video-clean">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={run} disabled={clean.isPending || tooShort || !available} data-cy="flow-video-clean-button">
          {clean.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {clean.isPending ? "Cleaning up…" : "Clean up with AI"}
        </Button>
        {before !== null && !clean.isPending && (
          <Button type="button" variant="ghost" size="sm" onClick={restore} data-cy="flow-video-clean-undo">
            <Undo2 className="size-4" /> Put the original back
          </Button>
        )}
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">
          {!available
            ? CLEAN_NOT_SET_UP
            : clean.isPending
              ? "This can take up to a minute."
              : result
                ? `${cleanSummary(result)} Read it through, then save.`
                : "Takes out “um” and repeated words, adds punctuation and fixes words it misheard. The transcript is sent to your AI provider."}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive" data-cy="flow-video-clean-error">
          {error}
        </p>
      )}
      {result && <CleanNotes notes={result.notes} />}
    </div>
  )
}
