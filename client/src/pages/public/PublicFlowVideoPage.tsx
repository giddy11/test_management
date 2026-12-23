// Public, unauthenticated flow video — what the link in a share email (or an
// "anyone with the link" address) opens. No account, no app chrome: the video and
// who shared it. The token in the address is the only credential, so the page
// keeps it to itself: not indexed, not passed on in a Referer header.
import { useEffect, useRef, useState } from "react"
import { useParams } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { RefreshCw, Sparkles, VideoOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Logo } from "@/components/shared/Logo"
import { SPEEDS, clock, mp4Url, posterUrl } from "@/components/flowVideos/media"
import { NotesTabs, type NotesTab } from "@/components/flowVideos/NotesTabs"
import { NOTES_ORDER } from "@/components/flowVideos/notesOrder"
import { ShotStepsPanel } from "@/components/flowVideos/ShotSteps"
import { TranscriptPanel } from "@/components/flowVideos/TranscriptPanel"
import { UserFlowBody } from "@/components/flowVideos/UserFlowBody"
import { VoiceControl } from "@/components/flowVideos/VoiceControl"
import { seekTo, useVideoTime } from "@/components/flowVideos/videoClock"
import { PublicFlowVideoEndpoints } from "@/endpoints/flowVideo.endpoints"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { PublicFlowVideo } from "@/types/flowVideo.types"

// Keeps the page out of search results and the token out of Referer headers, for
// as long as the page is open.
function useKeepPrivate(title: string) {
  useEffect(() => {
    const metas = [
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ].map(({ name, content }) => {
      const meta = document.createElement("meta")
      meta.name = name
      meta.content = content
      document.head.appendChild(meta)
      return meta
    })
    return () => metas.forEach((m) => m.remove())
  }, [])

  useEffect(() => {
    const before = document.title
    document.title = title
    return () => {
      document.title = before
    }
  }, [title])
}

// What the video says, the steps written from it and the screenshots taken at each
// click, one at a time behind a switcher when there is more than one (the steps first),
// each in a box that scrolls by itself. The notes the team keeps about the steps never
// reach this page.
function PublicNotes({ video, current, onSeek }: { video: PublicFlowVideo; current: number; onSeek: (seconds: number) => void }) {
  const has: Record<NotesTab, boolean> = { flow: Boolean(video.userFlow), shots: video.shots.length > 0, transcript: Boolean(video.transcript) }
  const tabs = NOTES_ORDER.filter((t) => has[t])
  const [tab, setTab] = useState<NotesTab>(tabs[0] ?? "transcript")
  const shown: NotesTab = tabs.includes(tab) ? tab : (tabs[0] ?? "transcript")
  const switcher = tabs.length > 1 ? <NotesTabs tabs={tabs} value={shown} onChange={setTab} /> : undefined

  if (shown === "shots" && video.shots.length) {
    return <ShotStepsPanel shots={video.shots} title={video.title} current={current} onSeek={onSeek} heading={switcher} className="bg-background" />
  }

  if (shown === "flow" && video.userFlow) {
    return (
      <section className="rounded-xl border bg-background" aria-label="User flow" data-cy="public-flow-video-user-flow">
        <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
          {switcher ?? (
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="size-4 text-primary" /> User flow
            </h2>
          )}
        </header>
        <div data-scroll-box className="max-h-[min(28rem,55dvh)] space-y-3 overflow-y-auto p-3">
          <UserFlowBody flow={video.userFlow} current={current} onSeek={onSeek} shots={video.shots} />
          <p className="text-xs text-muted-foreground">Written by AI from what is said in the video{video.userFlow.edited ? " and edited by the team" : ""}. Check it against the video.</p>
        </div>
      </section>
    )
  }
  return video.transcript ? <TranscriptPanel text={video.transcript} current={current} onSeek={onSeek} heading={switcher} className="bg-background" /> : null
}

export default function PublicFlowVideoPage() {
  const { token = "" } = useParams()
  const player = useRef<HTMLVideoElement>(null)
  const [speed, setSpeed] = useState(1)

  const { data: video, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["public-flow-video", token],
    queryFn: async () => {
      const res = await PublicFlowVideoEndpoints.fetch(token)
      if (!res.success || !res.data) throw new ApiError(res.message, res.statusCode)
      return res.data
    },
    enabled: Boolean(token),
    retry: false,
  })

  useKeepPrivate(video ? `${video.title} — ServiceDesk4u` : "Shared video — ServiceDesk4u")
  // Where the video is, so the transcript can mark the line being said (the player only exists once the video has loaded).
  const time = useVideoTime(player, video?.fileUrl)

  const status = error instanceof ApiError ? error.statusCode : undefined
  // A made-up, switched-off or removed link all answer the same way, on purpose.
  const unavailable = Boolean(error) && (status === 404 || status === 422)
  const busy = Boolean(error) && status === 429
  const mp4 = video ? mp4Url(video.fileUrl) : null
  // With a user flow or a transcript, a wide screen puts it beside the video, so following the steps while watching needs no scrolling.
  const hasNotes = Boolean(video?.userFlow || video?.transcript || video?.shots?.length)
  const width = hasNotes ? "max-w-4xl lg:max-w-6xl" : "max-w-4xl"

  const meta = video
    ? [
        video.sharedBy ? `Shared by ${video.sharedBy}` : "Shared with you",
        new Date(video.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" }),
        video.durationSeconds !== null ? clock(video.durationSeconds) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : ""

  return (
    <div className="flex min-h-svh flex-col bg-muted/40" data-cy="public-flow-video">
      <header className="border-b bg-background">
        <div className={cn("mx-auto flex h-14 items-center px-4", width)}>
          <Logo />
        </div>
      </header>

      <main className={cn("mx-auto w-full flex-1 px-4 py-6 sm:py-8", width)}>
        {isLoading ? (
          <div className="space-y-4" aria-busy="true" aria-label="Loading the video">
            <Skeleton className="aspect-video w-full rounded-xl" />
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ) : error || !video ? (
          <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center" role="status" data-cy="public-flow-video-unavailable">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <VideoOff className="size-6" />
            </div>
            <h1 className="text-lg font-semibold">
              {unavailable ? "This video isn't available" : busy ? "Too many requests" : "Couldn't load the video"}
            </h1>
            <p className="max-w-md text-sm text-muted-foreground">
              {unavailable
                ? "The link may have been turned off, or the video was removed. Ask the person who shared it to send you a new link."
                : busy
                  ? "Please wait a few minutes and try again."
                  : "Check your connection and try again."}
            </p>
            {!unavailable && (
              <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
                <RefreshCw className={cn("size-4", isFetching && "animate-spin")} /> Try again
              </Button>
            )}
          </div>
        ) : (
          <article className={cn("flex flex-col gap-4", hasNotes && "lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-x-6")}>
            <div className="min-w-0 space-y-4">
              <video
                ref={player}
                key={token}
                controls
                playsInline
                preload="metadata"
                poster={posterUrl(video.fileUrl) ?? undefined}
                className="aspect-video max-h-[70dvh] w-full rounded-xl bg-black shadow-sm"
                onLoadedMetadata={(e) => (e.currentTarget.playbackRate = speed)}
                data-cy="public-flow-video-player"
              >
                <source src={video.fileUrl} type={video.mimeType} />
                {mp4 && <source src={mp4} type="video/mp4" />}
              </video>

              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <h1 className="text-xl font-semibold leading-tight tracking-tight" data-cy="public-flow-video-title">
                    {video.title}
                  </h1>
                  <p className="text-sm text-muted-foreground">{meta}</p>
                </div>
                <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5" role="group" aria-label="Playback speed">
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSpeed(s)
                        if (player.current) player.current.playbackRate = s
                      }}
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
              </div>

              <VoiceControl key={token} player={player} narrations={video.narrations ?? []} transcript={video.transcript} />

              {video.description && <p className="whitespace-pre-wrap rounded-xl border bg-background p-4 text-sm">{video.description}</p>}
            </div>

            {hasNotes && (
              <aside className="min-w-0 lg:sticky lg:top-4">
                <PublicNotes video={video} current={time} onSeek={(s) => seekTo(player, s)} />
              </aside>
            )}
          </article>
        )}
      </main>

      <footer className="py-6 text-center text-xs text-muted-foreground">Shared with you through ServiceDesk4u</footer>
    </div>
  )
}
