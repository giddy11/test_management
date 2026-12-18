import { useState } from "react"
import { Play, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useFlowVideosLinkedTo } from "@/hooks/useFlowVideos"
import { timeAgo } from "@/lib/timeAgo"
import type { TicketType } from "@/types/ticketLink.types"
import { FlowVideoPlayerDialog } from "./FlowVideoPlayerDialog"
import { NewFlowVideoDialog } from "./NewFlowVideoDialog"
import { Poster } from "./Poster"
import { clock } from "./media"

// The flow videos of a bug, feature request or ticket, on its page: watch how it
// happens, right where you are, or record one. Picking a video plays it in a dialog
// over the page, so nothing is left behind. "Record a flow video" records the
// screen (or takes an uploaded file) and links it to this item as it is saved.
// (A video made in the project's Flow Videos tab is linked from the video itself.)
// Nothing at all until the videos are known, and for an item that can't take
// links (the API refuses its list).
// `onNavigate`: for a host that is itself a dialog; called when the player's link
// to the project's Flow Videos tab is followed.
export function LinkedFlowVideos({
  type,
  itemId,
  projectId,
  referenceCode,
  title,
  onNavigate,
}: {
  type: TicketType
  itemId: string
  projectId: string
  // "BF-…", "FR-…" or "TKT-…": how the item is named in the recorder.
  referenceCode: string
  // Where a recording's title starts from.
  title: string
  onNavigate?: () => void
}) {
  const { data: videos = [], isSuccess } = useFlowVideosLinkedTo(type, itemId)
  // Only which video is open, not a copy of it: the player reads the live row, so what
  // changes while it is open (a user flow written from its transcript) shows at once.
  const [playingId, setPlayingId] = useState<string | null>(null)
  const playing = videos.find((v) => v.id === playingId) ?? null
  const [recording, setRecording] = useState(false)
  if (!isSuccess) return null

  return (
    <section className="space-y-3" data-cy="linked-flow-videos">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          Flow videos {videos.length > 0 && <span className="font-normal text-muted-foreground">({videos.length})</span>}
        </h3>
        <Button type="button" variant="outline" size="sm" onClick={() => setRecording(true)} data-cy="record-flow-video">
          <Video className="size-4" /> Record a flow video
        </Button>
      </div>

      {videos.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-cy="linked-flow-videos-empty">
          Show how this happens: record your screen while you do it, or upload a video. It is attached here.
        </p>
      ) : (
        <ul className="space-y-1">
          {videos.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => setPlayingId(v.id)}
                className="group flex w-full gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-muted"
                aria-label={`Play ${v.title}`}
                data-cy="linked-flow-video"
              >
                <div className="relative w-32 shrink-0 overflow-hidden rounded-md">
                  <Poster video={v} className="aspect-video w-full" iconSize="size-5" />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/30">
                    <span className="flex size-8 items-center justify-center rounded-full bg-black/60 text-white opacity-90 transition-transform group-hover:scale-110">
                      <Play className="size-4 fill-current" />
                    </span>
                  </span>
                  {v.durationSeconds !== null && (
                    <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-medium tabular-nums text-white">{clock(v.durationSeconds)}</span>
                  )}
                </div>
                <div className="min-w-0 space-y-0.5 py-0.5">
                  <p className="line-clamp-2 text-sm font-medium leading-snug group-hover:text-primary">{v.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {v.createdByName ?? "Someone"} · {timeAgo(v.createdAt)}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <FlowVideoPlayerDialog video={playing} onClose={() => setPlayingId(null)} onNavigate={onNavigate} />
      <NewFlowVideoDialog
        projectId={projectId}
        open={recording}
        onOpenChange={setRecording}
        link={{ type, itemId, label: referenceCode }}
        defaultTitle={title}
      />
    </section>
  )
}
