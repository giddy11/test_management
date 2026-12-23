import { useEffect, useState, type ReactNode } from "react"
import { Loader2, Sparkles, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCleanTranscript, useUpdateFlowVideo } from "@/hooks/useFlowVideos"
import type { CleanedTranscript, FlowVideo } from "@/types/flowVideo.types"
import { CleanNotes } from "./CleanTranscript"
import { CLEAN_MIN_CHARS, CLEAN_NOT_SET_UP, cleanFailure, cleanSummary, useCleanAvailable } from "./cleanTranscriptShared"

// For a saved video's transcript panel: `tool` is the button (for the panel's header) and
// `notice` what happened (to show under it). Only for people who may change the video.
export function useCleanSavedTranscript(video: FlowVideo, text: string | null | undefined, enabled: boolean): { tool: ReactNode; notice: ReactNode } {
  const available = useCleanAvailable()
  const clean = useCleanTranscript()
  const update = useUpdateFlowVideo(video.projectId)
  const [error, setError] = useState("")
  const [done, setDone] = useState<{ original: string; result: CleanedTranscript } | null>(null)
  const [restoring, setRestoring] = useState(false)

  // Another video starts over.
  useEffect(() => {
    setDone(null)
    setError("")
  }, [video.id])

  const working = clean.isPending || update.isPending
  const run = () => {
    if (!text) return
    setError("")
    setDone(null)
    clean.mutate(
      { projectId: video.projectId, transcript: text, title: video.title, ...(video.description?.trim() ? { description: video.description.trim() } : {}) },
      {
        onSuccess: (result) => {
          // Nothing to change: nothing to save.
          if (result.transcript.trim() === text.trim()) return setDone({ original: text, result })
          update.mutate(
            { id: video.id, transcript: result.transcript },
            { onSuccess: () => setDone({ original: text, result }), onError: (e) => setError(cleanFailure(e)) }
          )
        },
        onError: (e) => setError(cleanFailure(e)),
      }
    )
  }

  const restore = () => {
    if (!done) return
    setError("")
    setRestoring(true)
    update.mutate(
      { id: video.id, transcript: done.original },
      {
        onSuccess: () => setDone(null),
        onError: (e) => setError(cleanFailure(e)),
        onSettled: () => setRestoring(false),
      }
    )
  }

  if (!enabled || !text) return { tool: null, notice: null }
  const unchanged = done !== null && done.result.transcript.trim() === done.original.trim()
  const tool = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={run}
      disabled={working || text.trim().length < CLEAN_MIN_CHARS || !available}
      title={available ? "Tidy the wording with AI: takes out “um” and repeated words, adds punctuation and fixes misheard words. You can put the original back." : CLEAN_NOT_SET_UP}
      data-cy="flow-video-clean-saved"
    >
      {working && !restoring ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
      {working && !restoring ? "Cleaning up…" : "Clean up"}
    </Button>
  )
  const notice =
    done || error || working ? (
      <div className="space-y-1.5 border-b px-3 py-2" data-cy="flow-video-clean-notice">
        {working && !restoring && <p className="text-xs text-muted-foreground">Cleaning up the transcript. This can take up to a minute.</p>}
        {done && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-xs">
              {unchanged ? "Nothing needed tidying, so it was left as it is." : `${cleanSummary(done.result)} It is saved. Anyone who opens the video sees this wording.`}
            </p>
            {!unchanged && (
              <Button type="button" variant="ghost" size="sm" onClick={restore} disabled={working} data-cy="flow-video-clean-restore">
                {restoring ? <Loader2 className="size-4 animate-spin" /> : <Undo2 className="size-4" />} Put the original back
              </Button>
            )}
          </div>
        )}
        {done && !unchanged && <CleanNotes notes={done.result.notes} />}
        {error && (
          <p role="alert" className="text-xs text-destructive" data-cy="flow-video-clean-error">
            {error}
          </p>
        )}
      </div>
    ) : null
  return { tool, notice }
}
