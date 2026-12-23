import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { ExternalLink, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useAuth } from "@/contexts/AuthContext"
import { useCanManageProject } from "@/hooks/useProjects"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import type { FlowVideo } from "@/types/flowVideo.types"
import { ShareFlowVideoDialog } from "./ShareFlowVideoDialog"
import { SPEEDS, clock, megabytes, mp4Url, posterUrl } from "./media"
import { FlowVideoTranscript } from "./TranscriptPanel"
import { FlowVideoVoice } from "./FlowVideoVoice"

// Plays a flow video where the person already is (a bug, a feature request, a
// ticket), so they can watch it without leaving the page. `video` null = closed.
// It starts playing as it opens and stops the moment it closes. The full
// watch view (up next, edit, move) stays one click away in the project's
// Flow Videos tab.
// `onNavigate`: called when that link is followed, for a caller that is itself a
// dialog and should close.
export function FlowVideoPlayerDialog({ video, onClose, onNavigate }: { video: FlowVideo | null; onClose: () => void; onNavigate?: () => void }) {
  const player = useRef<HTMLVideoElement>(null)
  const [speed, setSpeed] = useState(1)
  const [sharing, setSharing] = useState(false)
  const mp4 = video ? mp4Url(video.fileUrl) : null
  // Sharing outside the organisation is for the one who shared the video and the
  // project's team lead (the server decides again).
  const { user } = useAuth()
  const managesProject = useCanManageProject(video?.projectId ?? "")
  const canShare = Boolean(video) && (managesProject || (Boolean(user?.id) && video?.createdById === user?.id))

  useEffect(() => {
    if (player.current) player.current.playbackRate = speed
  }, [speed, video?.id])

  const meta = video
    ? [video.createdByName ?? "Someone", timeAgo(video.createdAt), video.durationSeconds !== null ? clock(video.durationSeconds) : null, megabytes(video.fileSizeBytes)]
        .filter(Boolean)
        .join(" · ")
    : ""

  return (
    <Dialog open={Boolean(video)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-cy="flow-video-player-dialog">
        <DialogHeader className="pr-6">
          <DialogTitle className="leading-snug">{video?.title}</DialogTitle>
          <DialogDescription>{meta}</DialogDescription>
        </DialogHeader>

        {/* Only while open, so closing the dialog stops the sound at once. */}
        {video && (
          <video
            ref={player}
            key={video.id}
            controls
            autoPlay
            playsInline
            preload="metadata"
            poster={posterUrl(video.fileUrl) ?? undefined}
            className="aspect-video max-h-[60dvh] w-full rounded-lg bg-black"
            onLoadedMetadata={(e) => (e.currentTarget.playbackRate = speed)}
            data-cy="flow-video-player"
          >
            <source src={video.fileUrl} type={video.mimeType} />
            {mp4 && <source src={mp4} type="video/mp4" />}
          </video>
        )}

        {video && <FlowVideoVoice video={video} player={player} />}

        {video?.description && <p className="whitespace-pre-wrap text-sm">{video.description}</p>}

        {/* What is said in it, when it has a transcript: a line jumps the video there. */}
        {video && <FlowVideoTranscript video={video} player={player} />}

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <div className="flex items-center gap-1 self-start rounded-lg border p-0.5 sm:self-auto" role="group" aria-label="Playback speed">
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
          {video && (
            <div className="flex flex-wrap gap-1.5">
              {canShare && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    // The sound would carry on under the Share dialog.
                    player.current?.pause()
                    setSharing(true)
                  }}
                  data-cy="flow-video-share"
                >
                  <Share2 className="size-4" /> Share
                </Button>
              )}
              <Button variant="outline" size="sm" asChild>
                <Link
                  to={`/projects/${video.projectId}?tab=flow-videos&video=${video.id}`}
                  onClick={() => {
                    onClose()
                    onNavigate?.()
                  }}
                  data-cy="flow-video-open-in-tab"
                >
                  <ExternalLink className="size-4" /> Open in Flow Videos
                </Link>
              </Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
      {/* Opens over this one; closing it returns here. */}
      <ShareFlowVideoDialog video={sharing && canShare ? video : null} onClose={() => setSharing(false)} />
    </Dialog>
  )
}
