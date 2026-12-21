import { useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Camera, Check, ChevronLeft, ChevronRight, Copy, Loader2, Pencil, Play, Trash2, X } from "lucide-react"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useFlowVideoShots, useRemoveFlowVideoShot, useUpdateFlowVideoShot } from "@/hooks/useFlowVideos"
import { copyRich } from "@/lib/clipboard"
import { activeShot, markedPictures, shotGuideHtml, shotGuideText } from "@/lib/shots"
import { stamp } from "@/lib/transcript"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { FlowVideo, PublicFlowVideoShot } from "@/types/flowVideo.types"
import { useCanChangeVideo } from "./useCanChangeVideo"

// Where the click was, drawn over the picture: a ring with a dot, placed by the
// fractions the extension stored (so it stays right at any size).
type PictureSize = "sm" | "md" | "lg"

function ClickMarker({ x, y, size }: { x: number; y: number; size: PictureSize }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-rose-500 bg-rose-500/25 shadow-[0_0_0_2px_rgba(255,255,255,0.85)]",
        size === "lg" ? "size-10 border-2" : size === "md" ? "size-7 border-2" : "size-3.5 border"
      )}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      data-cy="flow-video-shot-marker"
    >
      <span className={cn("absolute inset-0 m-auto rounded-full bg-rose-500", size === "sm" ? "size-1" : "size-1.5")} />
    </span>
  )
}

function ShotPicture({ shot, size = "md" }: { shot: PublicFlowVideoShot; size?: PictureSize }) {
  return (
    <span className="relative block overflow-hidden rounded-md border bg-muted" style={{ aspectRatio: `${shot.width} / ${shot.height}` }}>
      <img src={shot.url} alt={shot.label || "Screenshot"} width={shot.width} height={shot.height} loading="lazy" decoding="async" className="block size-full object-cover" />
      {shot.x !== null && shot.y !== null && <ClickMarker x={shot.x} y={shot.y} size={size} />}
    </span>
  )
}

// A small picture of a screenshot, for under a step of the user flow: pressed, it opens the
// full-size view. `more` (a number) turns it into a "+N more" tile.
export function ShotThumb({ shot, onOpen, more }: { shot: PublicFlowVideoShot; onOpen: () => void; more?: number }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={more ? `${more} more screenshot${more === 1 ? "" : "s"}` : shot.label}
      aria-label={more ? `Show ${more} more screenshot${more === 1 ? "" : "s"}` : `Enlarge: ${shot.label || "screenshot"}`}
      className="relative block w-24 shrink-0 cursor-zoom-in rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      data-cy="flow-video-step-thumb"
    >
      <ShotPicture shot={shot} size="sm" />
      {more ? <span className="absolute inset-0 flex items-center justify-center rounded-md bg-black/55 text-xs font-semibold text-white">+{more}</span> : null}
    </button>
  )
}

// A screenshot at full size, with the click marked, and the ones before and after it.
export function Lightbox({ shots, index, onIndex, onClose }: { shots: PublicFlowVideoShot[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) {
  const shot = index === null ? undefined : shots[index]
  const step = (by: number) => index !== null && shots[index + by] && onIndex(index + by)
  return (
    <Dialog open={Boolean(shot)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-3 p-3 sm:max-w-5xl"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") step(-1)
          if (e.key === "ArrowRight") step(1)
        }}
        data-cy="flow-video-shot-lightbox"
      >
        {shot && index !== null && (
          <>
            <DialogHeader className="pr-8">
              <DialogTitle className="text-base">
                {index + 1}. {shot.label || "Click"}
              </DialogTitle>
              <DialogDescription className="tabular-nums">
                {stamp(shot.atMs / 1000)} into the video · step {index + 1} of {shots.length}
              </DialogDescription>
            </DialogHeader>
            <ShotPicture shot={shot} size="lg" />
            <div className="flex justify-between">
              <Button type="button" variant="outline" size="sm" onClick={() => step(-1)} disabled={index === 0}>
                <ChevronLeft className="size-4" /> Previous
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => step(1)} disabled={index === shots.length - 1}>
                Next <ChevronRight className="size-4" />
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// The steps the person can change: reword a step, delete a screenshot.
export interface ShotEditing {
  reword: (shot: PublicFlowVideoShot, label: string) => Promise<void>
  remove: (shot: PublicFlowVideoShot) => Promise<void>
}

// The click-by-click guide: one step per click, in order, each with what was clicked,
// a picture of the page with the click marked, and its time in the video (pressed to
// jump there: `onSeek`). The step being shown now (`current`, the player's time) is
// marked and kept in view inside the scrolling box. `editing`: given to people who
// may change the video, for rewording and deleting. `heading` replaces the title (the
// switcher between the video's notes).
export function ShotStepsPanel({
  shots,
  current = 0,
  onSeek,
  heading,
  editing,
  title,
  className,
}: {
  shots: PublicFlowVideoShot[]
  current?: number
  onSeek?: (seconds: number) => void
  heading?: ReactNode
  editing?: ShotEditing
  // The video's title: the heading of the guide when it is copied.
  title: string
  className?: string
}) {
  const active = onSeek ? activeShot(shots, current) : -1
  const list = useRef<HTMLOListElement>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [label, setLabel] = useState("")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<PublicFlowVideoShot | null>(null)
  const [copy, setCopy] = useState<"idle" | "working" | "done">("idle")

  useEffect(() => {
    if (copy !== "done") return
    const t = setTimeout(() => setCopy("idle"), 2500)
    return () => clearTimeout(t)
  }, [copy])

  // The guide as a document: the title, then each step with its picture (the click ringed).
  // The pictures are loaded first, so the copy is handed over as a promise.
  const copyGuide = async () => {
    setCopy("working")
    const ok = await copyRich(
      markedPictures(shots).then((pictures) => shotGuideHtml(title, shots, pictures)),
      shotGuideText(title, shots)
    )
    if (ok) setCopy("done")
    else {
      setCopy("idle")
      toast.error("Couldn't copy: the browser blocked the clipboard")
    }
  }

  // Keep the step being shown in view inside the list only (the page doesn't move).
  useEffect(() => {
    const box = list.current
    const step = active >= 0 ? box?.children[active] : undefined
    if (!box || !(step instanceof HTMLElement)) return
    const top = step.offsetTop - box.clientHeight / 2 + step.clientHeight / 2
    box.scrollTo({ top: Math.max(0, top), behavior: "smooth" })
  }, [active])

  const startRename = (shot: PublicFlowVideoShot) => {
    setRenaming(shot.id)
    setLabel(shot.label)
  }
  const saveRename = async (shot: PublicFlowVideoShot) => {
    const next = label.trim()
    if (!editing || saving) return
    if (!next || next === shot.label) return setRenaming(null)
    setSaving(true)
    try {
      await editing.reword(shot, next)
      setRenaming(null)
    } catch {
      /* the error was shown; the field stays open to try again */
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={cn("rounded-xl border", className)} aria-label="Screenshots" data-cy="flow-video-shots">
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-3 py-1.5">
        {heading ?? (
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Camera className="size-4 text-primary" /> Screenshots
          </h3>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs tabular-nums text-muted-foreground">
            {shots.length} {shots.length === 1 ? "step" : "steps"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void copyGuide()}
            disabled={copy === "working"}
            title="Copy the steps with their pictures, to paste into a document"
            data-cy="flow-video-shots-copy"
          >
            {copy === "done" ? <Check className="size-4" /> : copy === "working" ? <Loader2 className="size-4 animate-spin" /> : <Copy className="size-4" />}
            {copy === "done" ? "Copied" : "Copy"}
          </Button>
        </div>
      </header>
      <ol ref={list} data-scroll-box className="relative max-h-[min(32rem,65dvh)] space-y-2 overflow-y-auto p-2">
        {shots.map((shot, i) => (
          <li
            key={shot.id}
            aria-current={i === active ? "step" : undefined}
            className={cn("space-y-2 rounded-lg border p-2 transition-colors", i === active && "border-primary/40 bg-primary/5")}
            data-cy="flow-video-shot"
          >
            <div className="flex items-start gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary">{i + 1}</span>
              {renaming === shot.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void saveRename(shot)
                  }}
                >
                  <Input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                    maxLength={200}
                    autoFocus
                    aria-label="What this step says"
                    className="h-7 text-sm"
                    data-cy="flow-video-shot-label-input"
                  />
                  <Button type="submit" size="icon" variant="ghost" className="size-7" disabled={saving || !label.trim()} aria-label="Save" data-cy="flow-video-shot-label-save">
                    <Check className="size-4" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="size-7" onClick={() => setRenaming(null)} aria-label="Cancel">
                    <X className="size-4" />
                  </Button>
                </form>
              ) : (
                <p className="min-w-0 flex-1 break-words pt-0.5 text-sm font-medium leading-snug" data-cy="flow-video-shot-label">
                  {shot.label || "Click"}
                </p>
              )}
              {renaming !== shot.id && (
                <div className="flex shrink-0 items-center gap-0.5">
                  {onSeek && (
                    <button
                      type="button"
                      onClick={() => onSeek(shot.atMs / 1000)}
                      title={`Jump to ${stamp(shot.atMs / 1000)} in the video`}
                      className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      data-cy="flow-video-shot-time"
                    >
                      <Play className="size-3" /> {stamp(shot.atMs / 1000)}
                    </button>
                  )}
                  {editing && (
                    <>
                      <Button type="button" variant="ghost" size="icon" className="size-6" onClick={() => startRename(shot)} title="Reword this step" aria-label="Reword this step" data-cy="flow-video-shot-reword">
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="size-6 hover:text-destructive" onClick={() => setDeleting(shot)} title="Delete this screenshot" aria-label="Delete this screenshot" data-cy="flow-video-shot-delete">
                        <Trash2 className="size-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
            <button type="button" onClick={() => setOpen(i)} className="block w-full max-w-md cursor-zoom-in rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={`Enlarge step ${i + 1}`} data-cy="flow-video-shot-image">
              <ShotPicture shot={shot} />
            </button>
          </li>
        ))}
      </ol>

      <Lightbox shots={shots} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this screenshot?"
        description="It is removed from the video's screenshots for everyone, and can't be got back. The video itself is not changed."
        confirmLabel="Delete"
        loading={saving}
        onConfirm={() => {
          const shot = deleting
          if (!shot || !editing) return
          setSaving(true)
          void editing
            .remove(shot)
            .then(
              () => setDeleting(null),
              () => undefined // the error was shown; the question stays up to try again
            )
            .finally(() => setSaving(false))
        }}
      />
    </section>
  )
}

// A video's click screenshots on the team's side: fetched when the video has some,
// and changeable (reword, delete) by who shared the video or manages its project.
// Shows nothing when there are none.
export function VideoShots({ video, current, onSeek, heading, className }: { video: FlowVideo; current?: number; onSeek?: (seconds: number) => void; heading?: ReactNode; className?: string }) {
  const { data: shots, isLoading } = useFlowVideoShots(video.id, Boolean(video.shotCount))
  const canChange = useCanChangeVideo(video)
  const update = useUpdateFlowVideoShot()
  const remove = useRemoveFlowVideoShot(video.projectId)

  if (isLoading) return <p className={cn("rounded-xl border px-3 py-2 text-sm text-muted-foreground", className)}>Loading the screenshots…</p>
  if (!shots?.length) return null

  const failure = (e: unknown, what: string) => toast.error(e instanceof ApiError ? e.message : `Couldn't ${what}`)
  const editing: ShotEditing | undefined = canChange
    ? {
        reword: async (shot, label) => {
          try {
            await update.mutateAsync({ id: video.id, shotId: shot.id, label })
          } catch (e) {
            failure(e, "reword the step")
            throw e
          }
        },
        remove: async (shot) => {
          try {
            await remove.mutateAsync({ id: video.id, shotId: shot.id })
            toast.success("Screenshot deleted")
          } catch (e) {
            failure(e, "delete the screenshot")
            throw e
          }
        },
      }
    : undefined
  return <ShotStepsPanel shots={shots} title={video.title} current={current} onSeek={onSeek} heading={heading} editing={editing} className={className} />
}
