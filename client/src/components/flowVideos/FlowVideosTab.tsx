import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Clapperboard, Download, ExternalLink, Pencil, Plus, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { InlineLoader } from "@/components/shared/PageLoader"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import { useDeleteFlowVideo, useFlowVideos, useUpdateFlowVideo } from "@/hooks/useFlowVideos"
import { ApiError } from "@/transport/http"
import type { FlowVideo } from "@/types/flowVideo.types"
import { NewFlowVideoDialog } from "./NewFlowVideoDialog"

// "12:05" or "1:02:03".
function clock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return ""
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`
}

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`

// Recordings are WebM, which Safari can't play, and Chrome can't play most .mov
// files. Cloudinary hands out the same video as MP4 when the address ends in
// .mp4, so that's offered second: each browser plays the first it can.
function mp4Url(url: string): string | null {
  return /\/video\/upload\//.test(url) && /\.(webm|mov)(\?|$)/i.test(url) ? url.replace(/\.(webm|mov)(\?|$)/i, ".mp4$2") : null
}

// The project's flow videos: screen recordings of how something is done
// (signing up, paying, reporting a bug), recorded or uploaded here with
// "New flow video", or shared from the browser extension.
// Pick one on the left to watch it. The person who shared a video, or the
// project's team lead, can rename or delete it (the server decides).
export function FlowVideosTab({ projectId, canManage, userId }: { projectId: string; canManage: boolean; userId?: string }) {
  const { data: videos = [], isLoading } = useFlowVideos(projectId)
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState("")
  const [editing, setEditing] = useState<FlowVideo | null>(null)
  const [deleting, setDeleting] = useState<FlowVideo | null>(null)
  const [creating, setCreating] = useState(false)
  const remove = useDeleteFlowVideo(projectId)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? videos.filter((v) => `${v.title} ${v.description ?? ""} ${v.pageUrl ?? ""}`.toLowerCase().includes(q)) : videos
  }, [videos, query])

  // The video being watched is in the address (?video=…), so a link to it can be shared.
  const selectedId = searchParams.get("video")
  const selected = videos.find((v) => v.id === selectedId) ?? shown[0] ?? null
  const select = (id: string) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set("video", id)
        return next
      },
      { replace: true }
    )

  if (isLoading) return <InlineLoader label="Loading flow videos" />

  const newDialog = (
    <NewFlowVideoDialog projectId={projectId} open={creating} onOpenChange={setCreating} onSaved={(v) => select(v.id)} />
  )

  if (!videos.length) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed p-10 text-center" data-cy="flow-videos-empty">
        <Clapperboard className="size-8 text-muted-foreground" />
        <div className="space-y-1">
          <p className="font-medium">No flow videos yet</p>
          <p className="max-w-lg text-sm text-muted-foreground">
            A flow video shows how something is done in this project, like signing up or paying, so testers and new
            teammates can watch it instead of guessing.
          </p>
        </div>
        <Button onClick={() => setCreating(true)} data-cy="flow-video-new">
          <Plus className="size-4" /> New flow video
        </Button>
        <ol className="max-w-md list-decimal space-y-0.5 pl-5 text-left text-sm text-muted-foreground">
          <li>Press New flow video and choose Record my screen (or upload a video).</li>
          <li>Pick the tab with your app, do the steps, then press Stop.</li>
          <li>Give it a title and press Save. It appears here for everyone on the project.</li>
        </ol>
        {newDialog}
      </div>
    )
  }

  const canChange = (v: FlowVideo) => canManage || (Boolean(userId) && v.createdById === userId)

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]" data-cy="flow-videos">
      {newDialog}
      <div className="flex flex-col gap-2">
        <Button onClick={() => setCreating(true)} data-cy="flow-video-new">
          <Plus className="size-4" /> New flow video
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search flow videos" className="pl-8" />
        </div>
        <ul className="flex flex-col gap-1" data-cy="flow-video-list">
          {shown.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => select(v.id)}
                className={cn(
                  "w-full rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted",
                  selected?.id === v.id && "border-primary bg-muted"
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{v.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock(v.durationSeconds)}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {v.createdByName ?? "Someone"} · {timeAgo(v.createdAt)}
                </div>
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-1 text-sm text-muted-foreground">No video matches “{query}”.</li>}
        </ul>
      </div>

      {selected && (
        <div className="flex min-w-0 flex-col gap-3">
          <video
            key={selected.id}
            controls
            preload="metadata"
            className="aspect-video w-full rounded-lg bg-black"
            data-cy="flow-video-player"
          >
            <source src={selected.fileUrl} type={selected.mimeType} />
            {mp4Url(selected.fileUrl) && <source src={mp4Url(selected.fileUrl)!} type="video/mp4" />}
          </video>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <h3 className="text-lg font-semibold leading-tight">{selected.title}</h3>
              <p className="text-xs text-muted-foreground">
                Shared by {selected.createdByName ?? "someone"} · {new Date(selected.createdAt).toLocaleString()}
                {selected.durationSeconds !== null && ` · ${clock(selected.durationSeconds)}`} · {megabytes(selected.fileSizeBytes)}
              </p>
            </div>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" asChild>
                <a href={selected.fileUrl} target="_blank" rel="noreferrer" download={selected.fileName}>
                  <Download className="size-4" /> Download
                </a>
              </Button>
              {canChange(selected) && (
                <>
                  <Button variant="outline" size="sm" onClick={() => setEditing(selected)}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setDeleting(selected)} aria-label="Delete video">
                    <Trash2 className="size-4" />
                  </Button>
                </>
              )}
            </div>
          </div>
          {selected.pageUrl && (
            <a href={selected.pageUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 truncate text-sm text-primary hover:underline">
              <ExternalLink className="size-3.5 shrink-0" /> Starts on {selected.pageUrl}
            </a>
          )}
          {selected.description && <p className="whitespace-pre-wrap text-sm">{selected.description}</p>}
        </div>
      )}

      <EditVideoDialog projectId={projectId} video={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this video?"
        description={`“${deleting?.title ?? ""}” is removed for everyone on the project. This can't be undone.`}
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success("Video deleted")
              setDeleting(null)
            },
            onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't delete the video"),
          })
        }
      />
    </div>
  )
}

function EditVideoDialog({ projectId, video, onClose }: { projectId: string; video: FlowVideo | null; onClose: () => void }) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const update = useUpdateFlowVideo(projectId)

  useEffect(() => {
    if (video) {
      setTitle(video.title)
      setDescription(video.description ?? "")
    }
  }, [video])

  const save = () => {
    if (!video || !title.trim()) return
    update.mutate(
      { id: video.id, title: title.trim(), description: description.trim() || null },
      {
        onSuccess: () => {
          toast.success("Video updated")
          onClose()
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the changes"),
      }
    )
  }

  return (
    <Dialog open={Boolean(video)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit flow video</DialogTitle>
          <DialogDescription>What people see in the list and under the video.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="flow-video-title">Title</Label>
            <Input id="flow-video-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="flow-video-description">What it shows</Label>
            <Textarea id="flow-video-description" value={description} maxLength={2000} rows={4} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!title.trim() || update.isPending}>
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
