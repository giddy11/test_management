import { useEffect, useRef, useState } from "react"
import { CleanTranscriptField } from "./CleanTranscript"
import { Camera, Circle, FileText, Mic, MicOff, Square, Upload, Volume2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useAddFlowVideoLink, useCreateFlowVideo } from "@/hooks/useFlowVideos"
import { addSound, type Sound } from "@/lib/recordingSound"
import { canTranscribe, startTranscribing, type Transcriber, type TranscriptState } from "@/lib/speechTranscript"
import { cn } from "@/lib/utils"
import { withDuration } from "@/lib/webm"
import { ApiError } from "@/transport/http"
import type { FlowVideo } from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"

// The server takes up to 100 MB (Cloudinary's limit for one video on the free plan).
const MAX_MB = 100
const MAX_BYTES = MAX_MB * 1_000_000
// About 7 MB a minute (7.5 with the voice): a screen of text stays readable,
// and 100 MB is about 13 minutes.
const BITS_PER_SECOND = 900_000
// Speech stays clear at this; it adds about 0.5 MB a minute.
const AUDIO_BITS_PER_SECOND = 64_000
const MIME_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
const MIME_TYPES_WITH_SOUND = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
const ACCEPT = "video/webm,video/mp4,video/quicktime,.webm,.mp4,.mov"
// The most a transcript holds (the server's limit: TRANSCRIPT_MAX).
const TRANSCRIPT_MAX = 100_000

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
//
// From a bug, feature request or ticket: pass `link` (that item) and the video is
// linked to it as it is saved, and `defaultTitle` (usually the item's title) to
// start the title from. `label` is how the item is named to the person ("BF-…").
export function NewFlowVideoDialog({
  projectId,
  open,
  onOpenChange,
  onSaved,
  link,
  defaultTitle,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: (video: FlowVideo) => void
  link?: { type: TicketType; itemId: string; label: string }
  defaultTitle?: string
}) {
  const [phase, setPhase] = useState<Phase>("choose")
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [title, setTitle] = useState(defaultTitle?.slice(0, 200) ?? "")
  // Saving is two requests with a link: the upload, then the link (a small one).
  const [linking, setLinking] = useState(false)
  const [description, setDescription] = useState("")
  const [notice, setNotice] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState<number | null>(null)
  // What to record besides the screen (asked before the recording starts).
  const [wantVoice, setWantVoice] = useState(true)
  const [wantTabSound, setWantTabSound] = useState(false)
  // Writing down what is said as it is recorded: off unless asked for, because
  // Chrome and Edge send the voice to an online speech service to do it.
  const [wantTranscript, setWantTranscript] = useState(false)
  // The transcript: written while recording, or typed or pasted in the review step.
  const [transcript, setTranscript] = useState("")
  // What the transcriber has so far, to show while recording.
  const [live, setLive] = useState<TranscriptState | null>(null)
  // What the recording actually has: "voice", "tab", both, or none.
  const [sound, setSound] = useState<{ voice: boolean; tabSound: boolean } | null>(null)
  const transcriberRef = useRef<Transcriber | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const soundRef = useRef<Sound | null>(null)
  const meterRef = useRef<HTMLSpanElement>(null)
  const discardRef = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const create = useCreateFlowVideo(projectId)
  const addLink = useAddFlowVideoLink(projectId)
  const working = create.isPending || linking

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    soundRef.current?.stop()
    soundRef.current = null
  }

  const dropTranscriber = () => {
    transcriberRef.current?.abort()
    transcriberRef.current = null
  }

  const reset = () => {
    discardRef.current = true
    if (recorderRef.current?.state === "recording") recorderRef.current.stop()
    recorderRef.current = null
    stopTracks()
    dropTranscriber()
    setPhase("choose")
    setFile(null)
    setPreviewUrl(null)
    setDuration(null)
    setNotice(null)
    setElapsed(0)
    setProgress(null)
    setSound(null)
    setLive(null)
    setTranscript("")
  }

  // A new preview address for each file, freed when it's replaced.
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  // Closing the dialog throws away what isn't saved. Opening it starts the title
  // from the item's own (read now, so a rename since the last time counts).
  useEffect(() => {
    if (open) {
      setTitle(defaultTitle?.slice(0, 200) ?? "")
      return
    }
    reset()
    setTitle("")
    setDescription("")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(
    () => () => {
      stopTracks()
      dropTranscriber()
    },
    []
  )

  // The recording clock.
  useEffect(() => {
    if (phase !== "recording") return
    const startedAt = Date.now()
    setElapsed(0)
    const t = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 500)
    return () => clearInterval(t)
  }, [phase])

  // The voice level meter, so the presenter can see the microphone hears them.
  useEffect(() => {
    if (phase !== "recording" || !sound?.voice) return
    let frame = 0
    const draw = () => {
      const level = soundRef.current?.level() ?? 0
      if (meterRef.current) meterRef.current.style.width = `${Math.round(level * 100)}%`
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [phase, sound])

  const startRecording = async () => {
    setNotice(null)
    let screen: MediaStream
    try {
      // Straight from the click: the browser shows its picker only then.
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 15 }, width: { max: 1600 }, height: { max: 900 } },
        // The tab's own sound, if asked for: the picker then offers "Share tab audio".
        audio: wantTabSound,
      })
    } catch (e) {
      const name = (e as { name?: string })?.name
      setNotice(name === "NotAllowedError" || name === "AbortError" ? "Nothing was chosen, so nothing is being recorded." : "Your browser couldn't start recording the screen.")
      return
    }
    // The browser asks for the microphone the first time.
    const mixed = await addSound(screen, wantVoice)
    if (mixed.micError) setNotice(`Recording without your voice: ${mixed.micError}. To add it, allow the microphone for this site (the icon in the address bar) and record again.`)
    else if (wantTabSound && !mixed.tabSound) setNotice("Recording without the tab's sound: tick “Share tab audio” in the browser's picker next time.")
    const stream = mixed.stream
    const withSound = stream.getAudioTracks().length > 0
    const mime = (withSound ? MIME_TYPES_WITH_SOUND : MIME_TYPES).find((m) => MediaRecorder.isTypeSupported(m)) ?? ""
    const recorder = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}),
      videoBitsPerSecond: BITS_PER_SECOND,
      ...(withSound ? { audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : {}),
    })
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
      const transcriber = transcriberRef.current
      transcriberRef.current = null
      if (discardRef.current) {
        transcriber?.abort()
        return
      }
      // The last words arrive a moment after the recorder stops.
      const spoken = transcriber ? await transcriber.finish() : null
      if (spoken) {
        setTranscript(spoken.text)
        setLive(null)
        // Nothing was written: say why when the browser said, and that one can be typed in.
        if (!spoken.text) {
          setNotice((n) => n ?? `${spoken.problem ?? "No speech was picked up for the transcript."} You can type or paste one below, or save without.`)
        }
      }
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
    streamRef.current = screen // its tracks, the tab's sound included, stop with it
    soundRef.current = mixed
    setSound({ voice: mixed.voice, tabSound: mixed.tabSound })
    recorderRef.current = recorder
    // Writing down what is said, next to the recording. It listens to the voice only.
    dropTranscriber()
    setTranscript("")
    setLive(null)
    // Only what the checkbox shows as ticked: it is greyed out (and unticked) without the voice or browser support.
    if (wantTranscript && wantVoice && canTranscribe()) {
      const transcriber = mixed.voice ? startTranscribing({ startedAt, onUpdate: setLive }) : null
      if (transcriber) {
        transcriberRef.current = transcriber
        setLive({ lines: [], interim: "", problem: null })
      } else {
        setNotice((n) => n ?? (mixed.voice ? "Recording without a transcript: your browser couldn't start speech recognition." : "Recording without a transcript: it needs your voice."))
      }
    }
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
        transcript: transcript.trim() || undefined,
        durationSeconds: duration ?? undefined,
        onProgress: setProgress,
      },
      {
        onSuccess: async (video) => {
          if (link) {
            setLinking(true)
            try {
              await addLink.mutateAsync({ videoId: video.id, itemType: link.type, itemId: link.itemId })
              toast.success(`Flow video saved and linked to ${link.label}.`)
            } catch (e) {
              // The video is safe in the project; only the link is missing.
              toast.warning(
                `The video was saved, but it couldn't be linked to ${link.label}${e instanceof ApiError ? ` (${e.message})` : ""}. You can link it from the project's Flow Videos tab.`
              )
            } finally {
              setLinking(false)
            }
          } else {
            toast.success("Flow video saved. Everyone on the project can watch it now.")
          }
          onSaved?.(video)
          onOpenChange(false)
        },
        onError: (e) => {
          setProgress(null)
          toast.error(e instanceof ApiError ? e.message : "Couldn't save the video. Check your connection and try again.")
        },
      }
    )
  }

  const busy = phase !== "choose" || working
  const tooBig = Boolean(file && file.size > MAX_BYTES)

  return (
    <Dialog open={open} onOpenChange={(next) => !working && onOpenChange(next)}>
      <DialogContent
        // A column with only the middle scrolling, so Cancel and Save to project
        // stay on screen however short the window is.
        className="flex flex-col sm:max-w-2xl"
        // A click beside the dialog mustn't throw a recording away.
        onPointerDownOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
        data-cy="new-flow-video-dialog"
      >
        <DialogHeader>
          <DialogTitle>{link ? `Flow video for ${link.label}` : "New flow video"}</DialogTitle>
          <DialogDescription>
            {phase === "choose" &&
              (link
                ? `Show how it happens. Record your screen while you do it, or upload a video you already have. It is linked to ${link.label} when you save.`
                : "Show your team how something is done. Record your screen while you do it, or upload a video you already have.")}
            {phase === "recording" && "Recording your screen."}
            {phase === "review" && (link ? `Watch it back and give it a title. Saving it adds it to the project and links it to ${link.label}.` : "Watch it back, give it a title, and save it to the project.")}
          </DialogDescription>
        </DialogHeader>

        <Steps at={phase === "choose" ? 1 : phase === "recording" ? 2 : 3} />

        {/* The negative margin leaves room for the fields' focus rings. */}
        <div className="-mx-1 min-h-24 space-y-4 overflow-y-auto px-1" data-cy="flow-video-body">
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
                    ? "Your browser asks what to share: pick the tab or window with your app. Then do the steps and come back here to stop. Up to about 13 minutes."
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
              {canRecord() && (
                <div className="space-y-2 rounded-lg bg-muted/50 p-3 sm:col-span-2" data-cy="flow-video-sound">
                  <p className="text-sm font-medium">Sound, when you record</p>
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox checked={wantVoice} onCheckedChange={(v) => setWantVoice(v === true)} className="mt-0.5" data-cy="flow-video-voice" />
                    <span>
                      <Mic className="mr-1 inline size-3.5" />
                      Record my voice
                      <span className="block text-muted-foreground">Talk people through it as you go. Your browser asks for the microphone the first time.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox checked={wantTabSound} onCheckedChange={(v) => setWantTabSound(v === true)} className="mt-0.5" data-cy="flow-video-tab-sound" />
                    <span>
                      <Volume2 className="mr-1 inline size-3.5" />
                      Include the tab&rsquo;s sound
                      <span className="block text-muted-foreground">For apps that play sounds. In the browser&rsquo;s picker, choose a tab and tick &ldquo;Share tab audio&rdquo;.</span>
                    </span>
                  </label>
                  <label className={cn("flex items-start gap-2 text-sm", !canTranscribe() || !wantVoice ? "opacity-60" : "")}>
                    <Checkbox
                      checked={wantTranscript && canTranscribe() && wantVoice}
                      disabled={!canTranscribe() || !wantVoice}
                      onCheckedChange={(v) => setWantTranscript(v === true)}
                      className="mt-0.5"
                      data-cy="flow-video-transcript-option"
                    />
                    <span>
                      <FileText className="mr-1 inline size-3.5" />
                      Write a transcript as I talk <span className="text-muted-foreground">(optional)</span>
                      <span className="block text-muted-foreground" data-cy="flow-video-transcript-hint">
                        {!canTranscribe()
                          ? "This browser can't write one while you record (Chrome, Edge and Safari can). You can still add one after."
                          : !wantVoice
                            ? "It needs “Record my voice”."
                            : "People can read it and jump to a line. It's done by your browser's speech service, which in Chrome and Edge is online (your voice is sent to Google or Microsoft), so it's off unless you tick this. You can fix it before saving."}
                      </span>
                    </span>
                  </label>
                </div>
              )}
              {/* Recording here can only see this tab, so a picture at every click is the extension's job. */}
              <p className="flex items-start gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground sm:col-span-2" data-cy="flow-video-shots-hint">
                <Camera className="mt-0.5 size-4 shrink-0" />
                <span>
                  <span className="font-medium text-foreground">Want a screenshot at every click?</span> Record from the ServiceDesk4u Chrome extension instead: open it, find &ldquo;Record a flow video&rdquo; on the Explore tab and tick &ldquo;Take a screenshot at every click&rdquo;. Recording here can&rsquo;t see clicks outside this tab, so it doesn&rsquo;t take them. The pictures show up in the video&rsquo;s Screenshots tab once it&rsquo;s saved.
                </span>
              </p>
            </div>
          )}

          {phase === "recording" && (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50/50 p-6 text-center dark:border-red-900 dark:bg-red-950/20">
              <div className="flex items-center gap-2 text-2xl font-semibold tabular-nums text-red-600">
                <span className="size-3 animate-pulse rounded-full bg-red-600" /> {clock(elapsed)}
              </div>
              {sound?.voice ? (
                <div className="flex w-full max-w-xs items-center gap-2 text-sm" data-cy="flow-video-voice-meter">
                  <Mic className="size-4 shrink-0 text-red-600" />
                  <span className="shrink-0">Your voice</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <span ref={meterRef} className="block h-full w-0 rounded-full bg-emerald-500 transition-[width] duration-75" />
                  </span>
                </div>
              ) : (
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  {sound?.tabSound ? <><Volume2 className="size-4" /> Recording the tab&rsquo;s sound</> : <><MicOff className="size-4" /> No sound is being recorded</>}
                </p>
              )}
              {live && (
                <div className="w-full max-w-md rounded-md border bg-background/60 px-3 py-2 text-left text-sm" aria-live="polite" data-cy="flow-video-live-transcript">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <FileText className="size-3.5" />
                    {live.problem ? `Transcript · ${live.lines.length} ${live.lines.length === 1 ? "line" : "lines"} so far` : `Writing a transcript · ${live.lines.length} ${live.lines.length === 1 ? "line" : "lines"}`}
                  </p>
                  {live.problem ? (
                    <p className="mt-1 text-amber-700 dark:text-amber-400">{live.problem}</p>
                  ) : (
                    <p className="mt-1 min-h-5 truncate text-muted-foreground">
                      {live.interim || (live.lines.length ? live.lines[live.lines.length - 1].replace(/^\[[\d:]+\]\s*/, "") : "Listening…")}
                    </p>
                  )}
                </div>
              )}
              <ol className="max-w-md list-decimal space-y-1 pl-5 text-left text-sm">
                <li>Go to your app&rsquo;s tab and do the steps, at a steady pace{sound?.voice ? ", saying what you're doing" : ""}.</li>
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
                  // Shorter on a short screen, so the fields under it are in view.
                  className="aspect-video max-h-[30dvh] w-full rounded-lg bg-black"
                  onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration
                    if (duration === null && Number.isFinite(d)) setDuration(d)
                  }}
                />
              )}
              <p className="text-xs text-muted-foreground">
                {duration !== null && `${clock(duration)} · `}
                {sound && `${sound.voice && sound.tabSound ? "With your voice and the tab's sound" : sound.voice ? "With your voice" : sound.tabSound ? "With the tab's sound" : "No sound"} · `}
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
              <div className="space-y-1.5">
                <Label htmlFor="new-flow-video-transcript">Transcript (optional)</Label>
                <Textarea
                  id="new-flow-video-transcript"
                  value={transcript}
                  maxLength={TRANSCRIPT_MAX}
                  rows={5}
                  className="font-mono text-xs"
                  placeholder={"[0:05] First I open the cart.\n[0:12] Then I press checkout."}
                  onChange={(e) => setTranscript(e.target.value)}
                  data-cy="flow-video-transcript"
                />
                <CleanTranscriptField projectId={projectId} title={title} description={description} transcript={transcript} onChange={setTranscript} />
                <p className="text-xs text-muted-foreground">
                  What is said in the video, a line for each stretch of speech. Start a line with its time, like [0:05], and people can press it to jump there. Leave it empty for none.
                </p>
              </div>
            </div>
          )}

          {notice && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{notice}</p>}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={working}>
            Cancel
          </Button>
          {phase === "review" && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={reset} disabled={working}>
                Start over
              </Button>
              <Button onClick={save} disabled={!title.trim() || tooBig || working} data-cy="flow-video-save">
                {create.isPending
                  ? progress !== null && progress < 1
                    ? `Uploading ${Math.round(progress * 100)}%…`
                    : "Saving…"
                  : linking
                    ? "Linking…"
                    : link
                      ? "Save and link"
                      : "Save to project"}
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
