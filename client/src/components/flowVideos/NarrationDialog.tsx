import { useState } from "react"
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, Sparkles, Trash2 } from "lucide-react"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useAiStatus } from "@/hooks/useAi"
import { useNarrationVoices, useRecordNarration, useRemoveNarration } from "@/hooks/useFlowVideos"
import type { FlowVideo, FlowVideoNarration } from "@/types/flowVideo.types"
import { clock } from "./media"

const NOT_SET_UP = "AI voices need a Google Gemini key. An admin can add one in Settings → AI."
const failure = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Try again.")

// Recording a video's transcript in the AI's voices, and what has been recorded so far. A recording
// carries on when this is closed; the list follows it.
export function NarrationDialog({
  video,
  open,
  onOpenChange,
  narrations,
  hasTranscript,
}: {
  video: FlowVideo
  open: boolean
  onOpenChange: (open: boolean) => void
  narrations: FlowVideoNarration[]
  hasTranscript: boolean
}) {
  const status = useAiStatus("flow_video_narration", open)
  const { data: voices = [] } = useNarrationVoices(open)
  const record = useRecordNarration(video.id)
  const remove = useRemoveNarration(video.id)
  const [picked, setPicked] = useState("")
  const [deleting, setDeleting] = useState<FlowVideoNarration | null>(null)
  const [error, setError] = useState("")

  const unavailable = Boolean(status.data && !status.data.available)
  // The first voice not recorded yet, until one is picked.
  const voice = picked || (voices.find((v) => !narrations.some((n) => n.voice === v.id)) ?? voices[0])?.id || ""
  const existing = narrations.find((n) => n.voice === voice)
  const blocked = unavailable || !hasTranscript

  const start = (name: string) => {
    setError("")
    record.mutate(name, { onSuccess: () => setPicked(""), onError: (e) => setError(failure(e)) })
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg" data-cy="flow-video-narration-dialog">
          <DialogHeader className="pr-6">
            <DialogTitle>AI voices</DialogTitle>
            <DialogDescription>
              An AI voice reads the transcript, and the video can be played with it in place of its own sound. The recording itself isn't changed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Voice to record"
                value={voice}
                onChange={(e) => setPicked(e.target.value)}
                disabled={blocked || record.isPending}
                className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                data-cy="flow-video-narration-voice"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} · {v.tone}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                onClick={() => start(voice)}
                disabled={blocked || !voice || record.isPending || existing?.status === "working"}
                data-cy="flow-video-narration-record"
              >
                {record.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                {existing?.audioUrl ? "Record again" : "Record"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {unavailable
                ? NOT_SET_UP
                : !hasTranscript
                  ? "This video has no transcript to read. Add one in Edit first."
                  : "It reads the transcript as it is written, so use “Clean up” on the transcript first if it still has “um” in it. The text is sent to Google Gemini. A few minutes of video can take a minute or two."}
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive" data-cy="flow-video-narration-error">
                {error}
              </p>
            )}
          </div>

          {narrations.length > 0 && (
            <ul className="max-h-[50dvh] space-y-2 overflow-y-auto" data-cy="flow-video-narrations">
              {narrations.map((n) => (
                <li key={n.id} className="space-y-1.5 rounded-lg border p-3 text-sm" data-cy="flow-video-narration">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{n.voice}</span>
                    <span className="text-xs text-muted-foreground">
                      {n.status === "working"
                        ? `Recording, ${n.progress.done} of ${n.progress.total}`
                        : n.audioUrl
                          ? `Ready${n.durationSeconds !== null ? ` · ${clock(n.durationSeconds)}` : ""}`
                          : "Not recorded"}
                    </span>
                    <span className="ml-auto flex items-center gap-1">
                      {n.status !== "working" && (n.stale || n.error) && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => start(n.voice)} disabled={blocked || record.isPending}>
                          <RefreshCw className="size-4" /> {n.audioUrl ? "Record again" : "Try again"}
                        </Button>
                      )}
                      {n.narratedUrl && (
                        <Button type="button" variant="ghost" size="sm" asChild>
                          <a href={n.narratedUrl} target="_blank" rel="noreferrer" title="The video as a file with this voice in it, to save or send" data-cy="flow-video-narrated-link">
                            <ExternalLink className="size-4" /> Video file
                          </a>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 text-destructive hover:text-destructive"
                        onClick={() => setDeleting(n)}
                        aria-label={`Delete the voice ${n.voice}`}
                        data-cy="flow-video-narration-delete"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </span>
                  </div>
                  {n.status === "working" && (
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Recording ${n.voice}`} aria-valuemin={0} aria-valuemax={n.progress.total} aria-valuenow={n.progress.done}>
                      <div className="h-full bg-primary transition-[width]" style={{ width: `${n.progress.total ? Math.max(4, (100 * n.progress.done) / n.progress.total) : 4}%` }} />
                    </div>
                  )}
                  {n.error && (
                    <p className="text-xs text-destructive">
                      {n.audioUrl ? "Recording it again failed, so this is the earlier one. " : ""}
                      {n.error}
                    </p>
                  )}
                  {n.stale && n.status !== "working" && (
                    <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="size-3.5 shrink-0" /> The transcript has changed since this was recorded.
                    </p>
                  )}
                  {n.note && n.status !== "working" && <p className="text-xs text-muted-foreground">{n.note}</p>}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete the voice ${deleting?.voice ?? ""}?`}
        description="The video and its transcript stay. To hear it in this voice again, it has to be recorded again."
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => {
          if (!deleting) return
          setError("")
          remove.mutate(deleting.id, { onError: (e) => setError(failure(e)), onSettled: () => setDeleting(null) })
        }}
      />
    </>
  )
}
