import { Link } from "react-router-dom"
import { useFlowVideosLinkedTo } from "@/hooks/useFlowVideos"
import { timeAgo } from "@/lib/timeAgo"
import type { TicketType } from "@/types/ticketLink.types"
import { Poster } from "./Poster"
import { clock } from "./media"

// The flow videos linked to a bug, feature request or ticket, on its page: watch
// how it happens. Nothing at all when there are none. Videos are linked from the
// video itself (project → Flow Videos → the video → Link).
export function LinkedFlowVideos({ type, itemId, onNavigate }: { type: TicketType; itemId: string; onNavigate?: () => void }) {
  const { data: videos = [] } = useFlowVideosLinkedTo(type, itemId)
  if (videos.length === 0) return null

  return (
    <section className="space-y-3" data-cy="linked-flow-videos">
      <h3 className="text-sm font-medium">
        Flow videos <span className="font-normal text-muted-foreground">({videos.length})</span>
      </h3>
      <ul className="space-y-1">
        {videos.map((v) => (
          <li key={v.id}>
            <Link
              to={`/projects/${v.projectId}?tab=flow-videos&video=${v.id}`}
              onClick={onNavigate}
              className="group flex gap-3 rounded-lg p-1.5 transition-colors hover:bg-muted"
              data-cy="linked-flow-video"
            >
              <div className="relative w-32 shrink-0 overflow-hidden rounded-md">
                <Poster video={v} className="aspect-video w-full" iconSize="size-5" />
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
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
