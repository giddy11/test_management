import { useState } from "react"
import { Play } from "lucide-react"
import { useFlowVideosLinkedTo } from "@/hooks/useFlowVideos"
import { timeAgo } from "@/lib/timeAgo"
import type { FlowVideo } from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"
import { FlowVideoPlayerDialog } from "./FlowVideoPlayerDialog"
import { Poster } from "./Poster"
import { clock } from "./media"

// The flow videos linked to a bug, feature request or ticket, on its page: watch
// how it happens, right where you are. Picking one plays it in a dialog over the
// page, so nothing is left behind. Nothing at all when there are none. Videos are
// linked from the video itself (project → Flow Videos → the video → Link).
// `onNavigate`: for a host that is itself a dialog; called when the player's link
// to the project's Flow Videos tab is followed.
export function LinkedFlowVideos({ type, itemId, onNavigate }: { type: TicketType; itemId: string; onNavigate?: () => void }) {
  const { data: videos = [] } = useFlowVideosLinkedTo(type, itemId)
  const [playing, setPlaying] = useState<FlowVideo | null>(null)
  if (videos.length === 0) return null

  return (
    <section className="space-y-3" data-cy="linked-flow-videos">
      <h3 className="text-sm font-medium">
        Flow videos <span className="font-normal text-muted-foreground">({videos.length})</span>
      </h3>
      <ul className="space-y-1">
        {videos.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => setPlaying(v)}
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

      <FlowVideoPlayerDialog video={playing} onClose={() => setPlaying(null)} onNavigate={onNavigate} />
    </section>
  )
}
