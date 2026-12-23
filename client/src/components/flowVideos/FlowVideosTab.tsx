import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import {
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Mic,
  MonitorPlay,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  Share2,
  SkipForward,
  Trash2,
  Users,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BulkDeleteDialog, type PendingDelete } from "@/components/shared/BulkDeleteDialog"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import { TicketLinkItem } from "@/components/tickets/TicketLinkItem"
import {
  useDeleteFlowVideo,
  useDeleteFlowVideos,
  useFlowVideos,
  useFlowVideoTranscript,
  useRemoveFlowVideoLink,
  useUpdateFlowVideo,
} from "@/hooks/useFlowVideos"
import { ApiError } from "@/transport/http"
import type { FlowVideo, FlowVideoLink } from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"
import { FlowVideoMoveDialog } from "./FlowVideoMoveDialog"
import { LinkFlowVideoDialog } from "./LinkFlowVideoDialog"
import { NewFlowVideoDialog } from "./NewFlowVideoDialog"
import { Poster } from "./Poster"
import { ShareFlowVideoDialog } from "./ShareFlowVideoDialog"
import { SPEEDS, clock, initials, longDuration, megabytes, mp4Url, posterUrl } from "./media"
import { CleanTranscriptField } from "./CleanTranscript"
import { FlowVideoTranscript } from "./TranscriptPanel"
import { FlowVideoVoice } from "./FlowVideoVoice"

const PAGE_SIZE = 12
// What a linked item is called in a sentence.
const TICKET_NOUN: Record<TicketType, string> = { bug: "bug", feature_request: "feature request", feedback: "ticket" }

type Sort = "newest" | "oldest" | "title" | "longest"
const SORTS: { value: Sort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Title A–Z" },
  { value: "longest", label: "Longest first" },
]

// Who may rename, move or delete a video: the project's team lead, or whoever shared it (the server decides).
const mayChange = (v: FlowVideo, canManage: boolean, userId?: string) => canManage || (Boolean(userId) && v.createdById === userId)

function sortVideos(videos: FlowVideo[], sort: Sort): FlowVideo[] {
  const list = [...videos]
  if (sort === "oldest") return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (sort === "title") return list.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }))
  if (sort === "longest") return list.sort((a, b) => (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0))
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// The project's flow videos: screen recordings of how something is done
// (signing up, paying, reporting a bug), recorded or uploaded here with
// "New flow video", or shared from the browser extension.
//   - The gallery: cards with a still, search, sort and pages.
//   - The watch view (?video=<id>, so a link to a video can be shared): a big
//     player with speeds, what's next, and the actions.
// The person who shared a video, or the project's team lead, can rename or
// delete it (the server decides); the videos they can delete have a checkbox, to
// delete several at once. Anyone who takes part in the project can link
// it to the bugs, feature requests and tickets it shows, and the person who made
// a link, or the team lead, can take it off.
// `isNew` says which videos to mark "New" (shared by someone else since this
// person last had the tab open: see useFlowVideoNews).
export function FlowVideosTab({
  projectId,
  canManage,
  userId,
  isNew,
}: {
  projectId: string
  canManage: boolean
  userId?: string
  isNew: (video: FlowVideo) => boolean
}) {
  const { data: videos = [], isLoading } = useFlowVideos(projectId)
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<Sort>("newest")
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<FlowVideo | null>(null)
  const [deleting, setDeleting] = useState<FlowVideo | null>(null)
  const [moving, setMoving] = useState<FlowVideo | null>(null)
  // By id, so the dialog reads the video as it is now (a link just made shows at once).
  const [linkingId, setLinkingId] = useState<string | null>(null)
  // Likewise the video whose Share dialog is open.
  const [sharingId, setSharingId] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState<{ video: FlowVideo; link: FlowVideoLink } | null>(null)
  const remove = useDeleteFlowVideo(projectId)
  const removeMany = useDeleteFlowVideos(projectId)
  const removeLink = useRemoveFlowVideoLink(projectId)
  // Ticked videos (by id), and what the delete confirmation is about to remove.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>({ ids: [], hidden: 0 })

  // Forget ticks on videos that are gone (deleted, moved away) or no longer the user's to delete.
  useEffect(() => {
    setSelected((prev) => {
      const keep = new Set(videos.filter((v) => prev.has(v.id) && mayChange(v, canManage, userId)).map((v) => v.id))
      return keep.size === prev.size ? prev : keep
    })
  }, [videos, canManage, userId])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const found = q
      ? videos.filter((v) => {
          const linked = (v.links ?? []).map((l) => `${l.ticket.referenceCode} ${l.ticket.title}`).join(" ")
          return `${v.title} ${v.description ?? ""} ${v.pageUrl ?? ""} ${v.createdByName ?? ""} ${linked}`.toLowerCase().includes(q)
        })
      : videos
    return sortVideos(found, sort)
  }, [videos, query, sort])

  // A new search or order starts again on the first page.
  useEffect(() => setPage(1), [query, sort])
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const current = Math.min(page, pages)
  const onPage = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)

  const watchingId = searchParams.get("video")
  const watching = watchingId ? (videos.find((v) => v.id === watchingId) ?? null) : null
  const watch = (id: string | null) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (id) next.set("video", id)
        else next.delete("video")
        return next
      },
      { replace: false }
    )

  const canChange = (v: FlowVideo) => mayChange(v, canManage, userId)
  // The shown videos that can be ticked (all pages of the search, not just this one).
  const deletable = shown.filter(canChange)
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const askToDelete = () => {
    const ids = [...selected]
    setPendingDelete({ ids, hidden: ids.filter((id) => !onPage.some((v) => v.id === id)).length })
    setBulkOpen(true)
  }
  const deleteSelected = () =>
    removeMany.mutate(pendingDelete.ids, {
      onSuccess: ({ deleted, skipped }) => {
        if (deleted > 0) toast.success(`Deleted ${deleted} video${deleted === 1 ? "" : "s"}`)
        if (skipped > 0) toast.info(`${skipped} couldn't be deleted (not yours to delete, already gone, or the file couldn't be removed)`)
        setSelected(new Set())
        setBulkOpen(false)
      },
      onError: (e) => {
        toast.error(e instanceof ApiError ? e.message : "Couldn't delete the videos")
        setBulkOpen(false)
      },
    })
  // Whoever made a link, or the team lead, can take it off (the server decides).
  const canUnlink = (l: FlowVideoLink) => canManage || (Boolean(userId) && l.linkedById === userId)
  const totalSeconds = videos.reduce((n, v) => n + (v.durationSeconds ?? 0), 0)
  const newCount = videos.filter(isNew).length
  const linkingVideo = linkingId ? (videos.find((v) => v.id === linkingId) ?? null) : null
  const sharingVideo = sharingId ? (videos.find((v) => v.id === sharingId) ?? null) : null

  const dialogs = (
    <>
      <NewFlowVideoDialog projectId={projectId} open={creating} onOpenChange={setCreating} onSaved={(v) => watch(v.id)} />
      <EditVideoDialog projectId={projectId} video={editing} onClose={() => setEditing(null)} />
      <ShareFlowVideoDialog video={sharingVideo} onClose={() => setSharingId(null)} />
      <LinkFlowVideoDialog open={Boolean(linkingVideo)} onOpenChange={(open) => !open && setLinkingId(null)} video={linkingVideo} />
      <ConfirmDialog
        open={Boolean(unlinking)}
        onOpenChange={(open) => !open && setUnlinking(null)}
        title="Remove this link?"
        description={`“${unlinking?.video.title ?? ""}” will no longer be linked to ${unlinking?.link.ticket.referenceCode ?? "it"}. Neither the video nor the ${unlinking ? TICKET_NOUN[unlinking.link.ticket.type] : "item"} is deleted.`}
        confirmLabel="Remove link"
        loading={removeLink.isPending}
        onConfirm={() =>
          unlinking &&
          removeLink.mutate(
            { videoId: unlinking.video.id, linkId: unlinking.link.linkId },
            {
              onSuccess: () => {
                toast.success("Link removed")
                setUnlinking(null)
              },
              onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't remove the link"),
            }
          )
        }
      />
      {moving && (
        <FlowVideoMoveDialog
          open
          onOpenChange={(open) => !open && setMoving(null)}
          video={moving}
          // The video has left this gallery: close its watch page rather than leave a link to nothing.
          onMoved={() => {
            if (watchingId === moving.id) watch(null)
            setMoving(null)
          }}
        />
      )}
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
              if (watchingId === deleting.id) watch(null)
              setDeleting(null)
            },
            onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't delete the video"),
          })
        }
      />
      <BulkDeleteDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        pending={pendingDelete}
        noun={{ singular: "video", plural: "videos" }}
        permanent
        loading={removeMany.isPending}
        onConfirm={deleteSelected}
      />
    </>
  )

  if (isLoading) return <GallerySkeleton />

  if (!videos.length) {
    return (
      <>
        <EmptyState onCreate={() => setCreating(true)} />
        {dialogs}
      </>
    )
  }

  if (watching) {
    return (
      <>
        <WatchView
          video={watching}
          queue={shown.some((v) => v.id === watching.id) ? shown : sortVideos(videos, sort)}
          onBack={() => watch(null)}
          onWatch={(id) => watch(id)}
          canChange={canChange(watching)}
          canMove={canManage}
          canUnlink={canUnlink}
          onEdit={() => setEditing(watching)}
          onShare={() => setSharingId(watching.id)}
          onMove={() => setMoving(watching)}
          onDelete={() => setDeleting(watching)}
          onLink={() => setLinkingId(watching.id)}
          onUnlink={(link) => setUnlinking({ video: watching, link })}
        />
        {dialogs}
      </>
    )
  }

  return (
    <div className="space-y-5" data-cy="flow-videos">
      {/* Header: what this is, how much there is, and the tools. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-0.5">
          <h2 className="text-lg font-semibold tracking-tight">Flow videos</h2>
          <p className="text-sm text-muted-foreground">
            {videos.length} video{videos.length === 1 ? "" : "s"}
            {newCount > 0 && ` (${newCount} new)`}
            {totalSeconds > 0 && ` · ${longDuration(totalSeconds)} of walkthroughs`} · Watch how things are done in this project.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search videos or linked items" className="pl-8" />
          </div>
          <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
            <SelectTrigger className="sm:w-40" aria-label="Sort videos">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button onClick={() => setCreating(true)} data-cy="flow-video-new">
            <Plus className="size-4" /> New flow video
          </Button>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm" data-cy="flow-videos-bulk-bar">
          <span className="font-medium">{selected.size} selected</span>
          {deletable.some((v) => !selected.has(v.id)) && (
            <Button size="sm" variant="outline" onClick={() => setSelected(new Set(deletable.map((v) => v.id)))} data-cy="flow-videos-select-all">
              Select all {deletable.length}
              {query.trim() ? " matching" : ""}
            </Button>
          )}
          <Button size="sm" variant="destructive" onClick={askToDelete} data-cy="flow-videos-bulk-delete">
            <Trash2 className="size-4" /> Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {shown.length ? (
        <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" data-cy="flow-video-list">
          {onPage.map((v) => (
            <VideoCard
              key={v.id}
              video={v}
              isNew={isNew(v)}
              onOpen={() => watch(v.id)}
              selectable={canChange(v)}
              selected={selected.has(v.id)}
              onToggle={() => toggle(v.id)}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          No video matches “{query}”.{" "}
          <button type="button" className="font-medium text-primary hover:underline" onClick={() => setQuery("")}>
            Clear the search
          </button>
        </div>
      )}

      {pages > 1 && <Pager page={current} pages={pages} total={shown.length} onPage={setPage} />}
      {dialogs}
    </div>
  )
}

// ── Gallery ───────────────────────────────────────────────────────────────────

// A card in the gallery. `selectable`: the user may delete this video, so it has a
// checkbox. The checkbox sits beside the card's button, not inside it.
function VideoCard({
  video,
  isNew,
  onOpen,
  selectable,
  selected,
  onToggle,
}: {
  video: FlowVideo
  isNew: boolean
  onOpen: () => void
  selectable: boolean
  selected: boolean
  onToggle: () => void
}) {
  const linkCount = video.links?.length ?? 0
  return (
    <div className="relative" data-cy="flow-video-item">
      {selectable && (
        <span className="absolute right-2 top-2 z-10 rounded-md bg-background/90 p-1 shadow-sm ring-1 ring-border">
          <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={`Select ${video.title}`} data-cy="flow-video-select" />
        </span>
      )}
      <CardButton video={video} isNew={isNew} onOpen={onOpen} linkCount={linkCount} selected={selected} />
    </div>
  )
}

function CardButton({ video, isNew, onOpen, linkCount, selected }: { video: FlowVideo; isNew: boolean; onOpen: () => void; linkCount: number; selected: boolean }) {
  const shotCount = video.shotCount ?? 0
  // Says who outside the organisation can watch it (the card is the only place the gallery shows it).
  const sharedOutside =
    video.shareAccess === "anyone"
      ? "Anyone with the link can watch this video"
      : video.inviteCount
        ? `Shared by email with ${video.inviteCount} ${video.inviteCount === 1 ? "person" : "people"}`
        : null
  return (
    <button type="button" onClick={onOpen} className="group flex w-full flex-col gap-2.5 text-left focus-visible:outline-none" data-cy="flow-video-card">
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-xl transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-primary",
          selected ? "ring-2 ring-primary" : "ring-1 ring-border group-hover:ring-primary/50"
        )}
      >
        <Poster video={video} className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.03]" />
        <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
          <span className="flex size-12 scale-90 items-center justify-center rounded-full bg-white/95 text-slate-900 opacity-0 shadow-lg transition-all group-hover:scale-100 group-hover:opacity-100">
            <Play className="ml-0.5 size-5 fill-current" />
          </span>
        </div>
        {isNew && (
          <span className="absolute left-2 top-2 rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground" data-cy="flow-video-new-badge">New</span>
        )}
        {(linkCount > 0 || sharedOutside || shotCount > 0) && (
          <div className="absolute bottom-2 left-2 flex items-center gap-1">
            {shotCount > 0 && (
              <span
                className="flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white"
                title={`${shotCount} click screenshot${shotCount === 1 ? "" : "s"}`}
                data-cy="flow-video-shot-count"
              >
                <Camera className="size-3" /> {shotCount}
              </span>
            )}
            {linkCount > 0 && (
              <span
                className="flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white"
                title={`Linked to ${linkCount} bug${linkCount === 1 ? "" : "s"}, feature request${linkCount === 1 ? "" : "s"} or ticket${linkCount === 1 ? "" : "s"}`}
                data-cy="flow-video-link-count"
              >
                <Link2 className="size-3" /> {linkCount}
              </span>
            )}
            {sharedOutside && (
              <span
                className="flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white"
                title={sharedOutside}
                data-cy="flow-video-shared-badge"
              >
                {video.shareAccess === "anyone" ? <Globe className="size-3" /> : <Users className="size-3" />}
                {video.shareAccess === "anyone" ? "Public link" : video.inviteCount}
              </span>
            )}
          </div>
        )}
        {video.durationSeconds !== null && (
          <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">{clock(video.durationSeconds)}</span>
        )}
      </div>
      <div className="flex gap-2.5">
        <Avatar name={video.createdByName} />
        <div className="min-w-0 space-y-0.5">
          <p className="line-clamp-2 font-medium leading-snug group-hover:text-primary">{video.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {video.createdByName ?? "Someone"} · {timeAgo(video.createdAt)}
          </p>
        </div>
      </div>
    </button>
  )
}

function Avatar({ name, size = "size-8" }: { name: string | null; size?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary", size)} aria-hidden>
      {initials(name)}
    </span>
  )
}

// Page numbers with the ends and the neighbours of the current page: 1 … 4 5 6 … 9
function pageList(page: number, pages: number): (number | "…")[] {
  const wanted = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages))
  const sorted = [...wanted].sort((a, b) => a - b)
  const out: (number | "…")[] = []
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1]! > 1) out.push("…")
    out.push(p)
  })
  return out
}

function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  const first = (page - 1) * PAGE_SIZE + 1
  const last = Math.min(page * PAGE_SIZE, total)
  const go = (p: number) => {
    onPage(p)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  return (
    // The space below keeps the last buttons clear of the floating chat button.
    <div className="flex flex-col items-center justify-between gap-3 border-t pb-16 pt-4 sm:flex-row" data-cy="flow-video-pager">
      <p className="text-sm text-muted-foreground">
        Showing <span className="font-medium text-foreground">{first}–{last}</span> of <span className="font-medium text-foreground">{total}</span>
      </p>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => go(page - 1)} aria-label="Previous page">
          <ChevronLeft className="size-4" />
        </Button>
        {pageList(page, pages).map((p, i) =>
          p === "…" ? (
            <span key={`gap-${i}`} className="px-1.5 text-sm text-muted-foreground">
              …
            </span>
          ) : (
            <Button key={p} variant={p === page ? "default" : "ghost"} size="sm" className="min-w-8 tabular-nums" onClick={() => go(p)} aria-current={p === page ? "page" : undefined}>
              {p}
            </Button>
          )
        )}
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => go(page + 1)} aria-label="Next page">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  )
}

function GallerySkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading flow videos">
      <div className="flex items-end justify-between">
        <div className="space-y-2">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-9 w-40" />
      </div>
      <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="space-y-2.5">
            <Skeleton className="aspect-video w-full rounded-xl" />
            <div className="flex gap-2.5">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  const steps = [
    { icon: MonitorPlay, title: "Record or upload", text: "Press New flow video and pick the tab with your app, or upload a video you already have." },
    { icon: Mic, title: "Show and tell", text: "Do the steps while you talk people through them. Press Stop when you're done." },
    { icon: Save, title: "Save it here", text: "Give it a title and save. Everyone on the project can watch it right away." },
  ]
  return (
    <div className="overflow-hidden rounded-2xl border bg-gradient-to-b from-primary/5 to-transparent" data-cy="flow-videos-empty">
      <div className="flex flex-col items-center gap-4 px-6 pb-8 pt-10 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Clapperboard className="size-7" />
        </span>
        <div className="max-w-xl space-y-1.5">
          <h2 className="text-xl font-semibold tracking-tight">Show your team how things are done</h2>
          <p className="text-sm text-muted-foreground">
            A flow video is a short screen recording of a task in this project, like signing up or paying. Testers and new
            teammates watch it instead of guessing.
          </p>
        </div>
        <Button size="lg" onClick={onCreate} data-cy="flow-video-new">
          <Plus className="size-4" /> New flow video
        </Button>
      </div>
      <ol className="grid gap-px border-t bg-border sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 bg-background p-5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold">{i + 1}</span>
            <div className="space-y-1">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <s.icon className="size-4 text-muted-foreground" /> {s.title}
              </p>
              <p className="text-sm text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

// ── Watch view ────────────────────────────────────────────────────────────────

function WatchView({
  video,
  queue,
  onBack,
  onWatch,
  canChange,
  canMove,
  canUnlink,
  onEdit,
  onShare,
  onMove,
  onDelete,
  onLink,
  onUnlink,
}: {
  video: FlowVideo
  queue: FlowVideo[]
  onBack: () => void
  onWatch: (id: string) => void
  canChange: boolean
  // Moving needs authority over both projects, so it is the managers', not the sharer's.
  canMove: boolean
  // Whoever made a link, or the team lead, can take it off.
  canUnlink: (link: FlowVideoLink) => boolean
  onEdit: () => void
  // Opens the Share dialog (people outside the organisation, no account needed).
  onShare: () => void
  onMove: () => void
  onDelete: () => void
  onLink: () => void
  onUnlink: (link: FlowVideoLink) => void
}) {
  const player = useRef<HTMLVideoElement>(null)
  const [speed, setSpeed] = useState(1)
  const [ended, setEnded] = useState(false)
  const at = queue.findIndex((v) => v.id === video.id)
  const prev = at > 0 ? queue[at - 1] : undefined
  const next = at >= 0 && at < queue.length - 1 ? queue[at + 1] : undefined
  const upNext = [...queue.slice(at + 1), ...queue.slice(0, Math.max(0, at))].slice(0, 8)
  const mp4 = mp4Url(video.fileUrl)
  const links = video.links ?? []

  // A new video starts at the chosen speed, from the top.
  useEffect(() => {
    setEnded(false)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [video.id])
  useEffect(() => {
    if (player.current) player.current.playbackRate = speed
  }, [speed, video.id])

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      toast.success("Link copied. Anyone on the project can open it.")
    } catch {
      toast.error("Couldn't copy the link")
    }
  }

  return (
    <div className="space-y-4" data-cy="flow-video-watch">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft className="size-4" /> All flow videos
        </Button>
        {queue.length > 1 && at >= 0 && (
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <span className="mr-1 tabular-nums">
              {at + 1} of {queue.length}
            </span>
            <Button variant="outline" size="icon" className="size-8" disabled={!prev} onClick={() => prev && onWatch(prev.id)} aria-label="Previous video">
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="outline" size="icon" className="size-8" disabled={!next} onClick={() => next && onWatch(next.id)} aria-label="Next video">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <div className="relative overflow-hidden rounded-xl bg-black shadow-sm ring-1 ring-border">
            <video
              ref={player}
              key={video.id}
              controls
              autoPlay
              playsInline
              preload="metadata"
              poster={posterUrl(video.fileUrl) ?? undefined}
              className="aspect-video w-full"
              onLoadedMetadata={(e) => (e.currentTarget.playbackRate = speed)}
              onPlay={() => setEnded(false)}
              onEnded={() => setEnded(true)}
              data-cy="flow-video-player"
            >
              <source src={video.fileUrl} type={video.mimeType} />
              {mp4 && <source src={mp4} type="video/mp4" />}
            </video>
            {ended && next && (
              <div className="absolute inset-x-0 bottom-14 flex justify-center px-4">
                <button
                  type="button"
                  onClick={() => onWatch(next.id)}
                  className="flex max-w-md items-center gap-3 rounded-xl bg-black/80 p-2 pr-4 text-left text-white shadow-lg ring-1 ring-white/10 backdrop-blur hover:bg-black/90"
                >
                  <Poster video={next} className="aspect-video w-24 shrink-0 rounded-md" iconSize="size-5" />
                  <span className="min-w-0">
                    <span className="block text-[11px] uppercase tracking-wide text-white/60">Up next</span>
                    <span className="line-clamp-1 text-sm font-medium">{next.title}</span>
                  </span>
                  <SkipForward className="size-4 shrink-0" />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg border p-0.5" role="group" aria-label="Playback speed">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors",
                    speed === s ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                  aria-pressed={speed === s}
                >
                  {s}×
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="outline" size="sm" onClick={() => void copyLink()}>
                <Link2 className="size-4" /> Copy link
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={video.fileUrl} target="_blank" rel="noreferrer" download={video.fileName}>
                  <Download className="size-4" /> Download
                </a>
              </Button>
              {canChange && (
                <>
                  <Button variant="outline" size="sm" onClick={onShare} data-cy="video-share">
                    <Share2 className="size-4" /> Share
                  </Button>
                  <Button variant="outline" size="sm" onClick={onEdit}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  {canMove && (
                    <Button variant="outline" size="sm" onClick={onMove} data-cy="video-move">
                      <ArrowRightLeft className="size-4" /> Move
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={onDelete} aria-label="Delete video" className="text-destructive hover:text-destructive">
                    <Trash2 className="size-4" />
                  </Button>
                </>
              )}
            </div>
          </div>

          <FlowVideoVoice video={video} player={player} />

          <div className="space-y-3">
            <h2 className="text-xl font-semibold leading-tight tracking-tight">{video.title}</h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <Avatar name={video.createdByName} size="size-7" />
              <span className="font-medium text-foreground">{video.createdByName ?? "Someone"}</span>
              <span>·</span>
              <span title={new Date(video.createdAt).toLocaleString()}>{timeAgo(video.createdAt)}</span>
              {video.durationSeconds !== null && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{clock(video.durationSeconds)}</span>
                </>
              )}
              <span>·</span>
              <span>{megabytes(video.fileSizeBytes)}</span>
            </div>
            {(video.description || video.pageUrl) && (
              <div className="space-y-2 rounded-xl bg-muted/50 p-4 text-sm">
                {video.description && <p className="whitespace-pre-wrap">{video.description}</p>}
                {video.pageUrl && (
                  <a href={video.pageUrl} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-primary hover:underline">
                    <ExternalLink className="size-3.5 shrink-0" />
                    <span className="truncate">Starts on {video.pageUrl.replace(/^https?:\/\//, "")}</span>
                  </a>
                )}
              </div>
            )}

            {/* What is said in it, when it has a transcript: a line jumps the video there. */}
            <FlowVideoTranscript video={video} player={player} />

            <div className="space-y-2" data-cy="flow-video-links">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Linked to{links.length > 0 && <span className="ml-1 font-normal text-muted-foreground">({links.length})</span>}
                </h3>
                <Button variant="outline" size="sm" onClick={onLink} data-cy="flow-video-link">
                  <Link2 className="size-4" /> Link bug, feature or ticket
                </Button>
              </div>
              {links.length > 0 ? (
                <ul className="space-y-2" data-cy="flow-video-link-list">
                  {links.map((l) => (
                    <li key={l.linkId} className="flex items-center gap-2 rounded-lg border p-2.5" data-cy="flow-video-linked-item">
                      <div className="min-w-0 flex-1">
                        <TicketLinkItem ticket={l.ticket} />
                      </div>
                      {canUnlink(l) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                          aria-label={`Remove link to ${l.ticket.referenceCode}`}
                          onClick={() => onUnlink(l)}
                          data-cy="flow-video-unlink"
                        >
                          <X className="size-3.5" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground" data-cy="flow-video-no-links">
                  Not linked to anything yet. Link it to the bug, feature request or ticket it shows, so people reading that can watch it.
                </p>
              )}
            </div>
          </div>
        </div>

        {upNext.length > 0 && (
          <aside className="space-y-3" aria-label="More flow videos">
            <h3 className="text-sm font-semibold">Up next</h3>
            <ul className="space-y-2">
              {upNext.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => onWatch(v.id)} className="group flex w-full gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-muted">
                    <div className="relative w-36 shrink-0 overflow-hidden rounded-md">
                      <Poster video={v} className="aspect-video w-full" iconSize="size-5" />
                      {v.durationSeconds !== null && (
                        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-medium tabular-nums text-white">{clock(v.durationSeconds)}</span>
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5 py-0.5">
                      <p className="line-clamp-2 text-sm font-medium leading-snug group-hover:text-primary">{v.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{v.createdByName ?? "Someone"}</p>
                      <p className="text-xs text-muted-foreground">{timeAgo(v.createdAt)}</p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  )
}

// ── Editing ───────────────────────────────────────────────────────────────────

function EditVideoDialog({ projectId, video, onClose }: { projectId: string; video: FlowVideo | null; onClose: () => void }) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [transcript, setTranscript] = useState("")
  const update = useUpdateFlowVideo(projectId)
  // The transcript isn't on the list (it can be long): it is read for this video.
  const { data: savedTranscript, isLoading: loadingTranscript } = useFlowVideoTranscript(video?.id, Boolean(video?.hasTranscript))

  useEffect(() => {
    if (video) {
      setTitle(video.title)
      setDescription(video.description ?? "")
    }
  }, [video])
  useEffect(() => {
    setTranscript(savedTranscript ?? "")
  }, [video?.id, savedTranscript])

  // Sent only when it was changed, so saving a new title can't touch a transcript.
  const transcriptChanged = transcript.trim() !== (savedTranscript ?? "").trim()

  const save = () => {
    if (!video || !title.trim() || loadingTranscript) return
    update.mutate(
      {
        id: video.id,
        title: title.trim(),
        description: description.trim() || null,
        ...(transcriptChanged ? { transcript: transcript.trim() || null } : {}),
      },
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
          <DialogDescription>What people see on the card and under the video.</DialogDescription>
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
          <div className="space-y-1.5">
            <Label htmlFor="flow-video-transcript">Transcript</Label>
            <Textarea
              id="flow-video-transcript"
              value={loadingTranscript ? "" : transcript}
              disabled={loadingTranscript}
              maxLength={100_000}
              rows={6}
              className="font-mono text-xs"
              placeholder={loadingTranscript ? "Loading…" : "[0:05] First I open the cart.\n[0:12] Then I press checkout."}
              onChange={(e) => setTranscript(e.target.value)}
              data-cy="flow-video-transcript-edit"
            />
            {video && !loadingTranscript && <CleanTranscriptField projectId={video.projectId} title={title} description={description} transcript={transcript} onChange={setTranscript} />}
            <p className="text-xs text-muted-foreground">
              What is said in the video, a line for each stretch of speech. Start a line with its time, like [0:05], and people can press it to jump there. Empty means no transcript.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!title.trim() || update.isPending || loadingTranscript}>
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
