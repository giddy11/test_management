import { useEffect, useRef, useState } from "react"
import { Circle, Square, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCreateFlowVideo } from "@/hooks/useFlowVideos"
import { withDuration } from "@/lib/webm"
import { ApiError } from "@/transport/http"
import type { FlowVideo } from "@/types/flowVideo.types"

// The server takes up to 100 MB (Cloudinary's limit for one video on the free plan).
const MAX_MB = 100
const MAX_BYTES = MAX_MB * 1_000_000
// About 7 MB a minute: a screen of text stays readable, and 100 MB is ~15 minutes.
const BITS_PER_SECOND = 900_000
const MIME_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
const ACCEPT = "video/webm,video/mp4,video/quicktime,.webm,.mp4,.mov"

type Phase = "choose" | "recording" | "review"

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`
const canRecord = () => typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia) && typeof MediaRecorder !== "undefined"

// "New flow video": record the screen right here in the browser (no extension
// needed), or upload a video file, then name it and save it to the project.
//   choose → (recording) → review → saved
// The recording runs in this tab, so the tester can do the steps in another
// tab or window and come back to press Stop (or use the browser's own
// "Stop sharing" bar).
export function NewFlowVideoDialog({
  projectId,
  open,
  onOpenChange,
  onSaved,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (video: FlowVideo) => void
}) {
  const [phase, setPhase] = useState<Phase>("choose")
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [notice, setNotice] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const discardRef = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const create = useCreateFlowVideo(projectId)

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }

  const reset = () => {
    discardRef.current = true
    if (recorderRef.current?.state === "recording") recorderRef.current.stop()
    recorderRef.current = null
    stopTracks()
    setPhase("choose")
    setFile(null)
    setPreviewUrl(null)
    setDuration(null)
    setNotice(null)
    setElapsed(0)
    setProgress(null)
  }

  // A new preview address for each file, freed when it's replaced.
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  // Closing the dialog throws away what isn't saved.
  useEffect(() => {
    if (!open) {
      reset()
      setTitle("")
      setDescription("")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => () => stopTracks(), [])

  // The recording clock.
  useEffect(() => {
    if (phase !== "recording") return
    const startedAt = Date.now()
    setElapsed(0)
    const t = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 500)
    return () => clearInterval(t)
  }, [phase])

  const startRecording = async () => {
    setNotice(null)
    let stream: MediaStream
    try {
      // Straight from the click: the browser shows its picker only then.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 15 }, width: { max: 1600 }, height: { max: 900 } },
        audio: false,
      })
    } catch (e) {
      const name = (e as { name?: string })?.name
      setNotice(name === "NotAllowedError" || name === "AbortError" ? "Nothing was chosen, so nothing is being recorded." : "Your browser couldn't start recording the screen.")
      return
    }
    const mime = MIME_TYPES.find((m) => MediaRecorder.isTypeSupported(m)) ?? ""
    const recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: BITS_PER_SECOND })
    const chunks: Blob[] = []
    let bytes = 0
    const startedAt = Date.now()
    discardRef.current = false
    recorder.ondataavailable = (e) => {
      if (!e.data.size) return
      chunks.push(e.data)
      bytes += e.data.size
      if (bytes > MAX_BYTES * 0.97 && recorder.state === "recording") {
        setNotice(`The video reached ${MAX_MB} MB, the most a project takes, so it stopped.`)
        recorder.stop()
      }
    }
    recorder.onstop = async () => {
      stopTracks()
      if (discardRef.current) return
      const ms = Date.now() - startedAt
      const raw = new Blob(chunks, { type: (mime || "video/webm").split(";")[0] })
      if (!raw.size) {
        setPhase("choose")
        setNotice("Nothing was recorded. Try again.")
        return
      }
      // MediaRecorder's files don't say how long they are; without that they can't be skipped through.
      const fixed = await withDuration(raw, ms)
      setFile(new File([fixed], "flow-video.webm", { type: raw.type }))
      setDuration(ms / 1000)
      setPhase("review")
    }
    // "Stop sharing" in the browser's own bar ends the recording too.
    stream.getVideoTracks().forEach((t) => t.addEventListener("ended", () => recorder.state === "recording" && recorder.stop()))
    streamRef.current = stream
    recorderRef.current = recorder
    recorder.start(5000)
    setPhase("recording")
  }

  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop()
  }

  const pickFile = (picked: File | undefined) => {
    if (!picked) return
    setNotice(null)
    if (!/^video\/(webm|mp4|quicktime)$/.test(picked.type) && !/\.(webm|mp4|mov)$/i.test(picked.name)) {
      setNotice("Choose a WebM, MP4 or MOV video.")
      return
    }
    if (picked.size > MAX_BYTES) {
      setNotice(`That video is ${megabytes(picked.size)}; a project takes up to ${MAX_MB} MB. Trim it, or record a shorter one.`)
      return
    }
    setFile(picked)
    setDuration(null)
    if (!title.trim()) setTitle(picked.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 200))
    setPhase("review")
  }

  const save = () => {
    if (!file || !title.trim()) return
    setProgress(0)
    create.mutate(
      {
        file,
        title: title.trim(),
        description: description.trim() || undefined,
        durationSeconds: duration ?? undefined,
        onProgress: setProgress,
      },
      {
        onSuccess: (video) => {
          toast.success("Flow video saved. Everyone on the project can watch it now.")
          onSaved(video)
          onOpenChange(false)
        },
        onError: (e) => {
          setProgress(null)
          toast.error(e instanceof ApiError ? e.message : "Couldn't save the video. Check your connection and try again.")
        },
      }
    )
  }

  const busy = phase !== "choose" || create.isPending
  const tooBig = Boolean(file && file.size > MAX_BYTES)

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent
        className="sm:max-w-2xl"
        // A click beside the dialog mustn't throw a recording away.
        onPointerDownOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        data-cy="new-flow-video-dialog"
      >
        <DialogHeader>
          <DialogTitle>New flow video</DialogTitle>
          <DialogDescription>
            {phase === "choose" && "Show your team how something is done. Record your screen while you do it, or upload a video you already have."}
            {phase === "recording" && "Recording your screen."}
            {phase === "review" && "Watch it back, give it a title, and save it to the project."}
          </DialogDescription>
        </DialogHeader>

        <Steps at={phase === "choose" ? 1 : phase === "recording" ? 2 : 3} />

        {phase === "choose" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void startRecording()}
              disabled={!canRecord()}
              className="flex flex-col items-start gap-1 rounded-lg border p-4 text-left transition-colors hover:border-primary hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              data-cy="flow-video-record"
            >
              <span className="flex items-center gap-2 font-medium">
                <Circle className="size-4 fill-red-500 text-red-500" /> Record my screen
              </span>
              <span className="text-sm text-muted-foreground">
                {canRecord()
                  ? "Your browser asks what to share: pick the tab or window with your app. Then do the steps and come back here to stop."
                  : "This browser can't record the screen. Use Chrome, Edge or Firefox on a computer, or upload a video."}
              </span>
            </button>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex flex-col items-start gap-1 rounded-lg border p-4 text-left transition-colors hover:border-primary hover:bg-muted"
              data-cy="flow-video-upload"
            >
              <span className="flex items-center gap-2 font-medium">
                <Upload className="size-4" /> Upload a video
              </span>
              <span className="text-sm text-muted-foreground">A WebM, MP4 or MOV file up to {MAX_MB} MB, like a screen recording you made on your computer.</span>
            </button>
            <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
          </div>
        )}

        {phase === "recording" && (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50/50 p-6 text-center dark:border-red-900 dark:bg-red-950/20">
            <div className="flex items-center gap-2 text-2xl font-semibold tabular-nums text-red-600">
              <span className="size-3 animate-pulse rounded-full bg-red-600" /> {clock(elapsed)}
            </div>
            <ol className="max-w-md list-decimal space-y-1 pl-5 text-left text-sm">
              <li>Go to your app&rsquo;s tab and do the steps, at a steady pace.</li>
              <li>Keep this ServiceDesk4u tab open. It can stay in the background.</li>
              <li>
                When you&rsquo;re done, come back and press <strong>Stop recording</strong> (or <strong>Stop sharing</strong> in the bar your browser shows).
              </li>
            </ol>
            <Button onClick={stopRecording} size="lg" data-cy="flow-video-stop">
              <Square className="size-4 fill-current" /> Stop recording
            </Button>
          </div>
        )}

        {phase === "review" && file && (
          <div className="space-y-3">
            {previewUrl && (
              <video
                src={previewUrl}
                controls
                className="aspect-video w-full rounded-lg bg-black"
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration
                  if (duration === null && Number.isFinite(d)) setDuration(d)
                }}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {duration !== null && `${clock(duration)} · `}
              {megabytes(file.size)} · Everyone on the project can watch it, so check it doesn&rsquo;t show anything private.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="new-flow-video-title">Title</Label>
              <Input
                id="new-flow-video-title"
                value={title}
                maxLength={200}
                placeholder="e.g. How to sign up for an account"
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-flow-video-description">Description (optional)</Label>
              <Textarea
                id="new-flow-video-description"
                value={description}
                maxLength={2000}
                rows={2}
                placeholder="Anything to point out, like the test account it uses"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
        )}

        {notice && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{notice}</p>}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          {phase === "review" && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={reset} disabled={create.isPending}>
                Start over
              </Button>
              <Button onClick={save} disabled={!title.trim() || tooBig || create.isPending} data-cy="flow-video-save">
                {create.isPending ? (progress !== null && progress < 1 ? `Uploading ${Math.round(progress * 100)}%…` : "Saving…") : "Save to project"}
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const names = ["Record or upload", "Do the steps", "Name it and save"]
  return (
    <ol className="flex gap-2 text-xs">
      {names.map((name, i) => (
        <li
          key={name}
          className={
            "flex-1 rounded-full px-2 py-1 text-center " +
            (i + 1 === at ? "bg-primary font-medium text-primary-foreground" : i + 1 < at ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground")
          }
        >
          {i + 1 < at ? "✓" : `${i + 1}.`} {name}
        </li>
      ))}
    </ol>
  )
}
