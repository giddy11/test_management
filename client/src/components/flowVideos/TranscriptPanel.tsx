import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { Check, Copy } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useFlowVideoTranscript } from "@/hooks/useFlowVideos"
import { activeLine, parseTranscript, stamp } from "@/lib/transcript"
import { cn } from "@/lib/utils"
import type { FlowVideo } from "@/types/flowVideo.types"
import { NotesTabs, type NotesTab } from "./NotesTabs"
import { NOTES_ORDER } from "./notesOrder"
import { VideoShots } from "./ShotSteps"
import { useCanChangeVideo } from "./useCanChangeVideo"
import { useCleanSavedTranscript } from "./useCleanSavedTranscript"
import { GenerateUserFlow, UserFlowPanel } from "./UserFlowPanel"
import { seekTo, useVideoTime } from "./videoClock"

// What is said in a video, line by line. A line that starts with a time can be
// pressed to jump there (`onSeek`), and the line being said now (`current`, the
// player's time) is marked and kept in view. `footer` is for what goes with it
// (the "Generate user flow" row); `tools` are buttons next to Copy (for the people who
// may change the video) and `notice` is what they report, under the header.
export function TranscriptPanel({
  text,
  current = 0,
  onSeek,
  heading,
  tools,
  notice,
  footer,
  className,
}: {
  text: string
  current?: number
  onSeek?: (seconds: number) => void
  // Replaces the title (the switcher between the transcript and the user flow).
  heading?: ReactNode
  tools?: ReactNode
  notice?: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const lines = useMemo(() => parseTranscript(text), [text])
  const active = onSeek ? activeLine(lines, current) : -1
  const list = useRef<HTMLOListElement>(null)
  const [copied, setCopied] = useState(false)

  // Keep the line being said in view, inside the list only (the page doesn't move).
  useEffect(() => {
    const box = list.current
    const line = active >= 0 ? box?.children[active] : undefined
    if (!box || !(line instanceof HTMLElement)) return
    const top = line.offsetTop - box.clientHeight / 2 + line.clientHeight / 2
    box.scrollTo({ top: Math.max(0, top), behavior: "smooth" })
  }, [active])

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      /* the browser refused; nothing to tell */
    }
  }

  return (
    <section className={cn("rounded-xl border", className)} aria-label="Transcript" data-cy="flow-video-transcript">
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-3 py-1.5">
        {heading ?? <h3 className="text-sm font-semibold">Transcript</h3>}
        <div className="ml-auto flex items-center gap-1">
          {tools}
          <Button variant="ghost" size="sm" onClick={() => void copy()} data-cy="flow-video-transcript-copy">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </header>
      {notice}
      <ol ref={list} className="relative max-h-[min(28rem,55dvh)] space-y-0.5 overflow-y-auto p-1.5 text-sm">
        {lines.map((line, i) => {
          const body = (
            <>
              <span className="w-12 shrink-0 pt-px text-xs tabular-nums text-muted-foreground">{line.at !== null ? stamp(line.at) : ""}</span>
              <span className="min-w-0 whitespace-pre-wrap break-words">{line.text}</span>
            </>
          )
          const style = cn("flex w-full gap-2 rounded-md px-2 py-1 text-left", i === active ? "bg-primary/10" : "")
          return (
            <li key={i} aria-current={i === active ? "true" : undefined} data-cy="flow-video-transcript-line">
              {line.at !== null && onSeek ? (
                <button type="button" onClick={() => onSeek(line.at as number)} className={cn(style, "transition-colors hover:bg-muted")} title={`Jump to ${stamp(line.at)}`}>
                  {body}
                </button>
              ) : (
                <div className={style}>{body}</div>
              )}
            </li>
          )
        })}
      </ol>
      {footer}
    </section>
  )
}

// What a video comes with, loaded when it has it: what is said in it (the transcript),
// the user flow written from that, and the screenshots taken at each click while it was
// recorded; nothing at all when it has none of them. `player` is the video they belong
// to, so a line or a step can seek it. When it has more than one, a switcher shows ONE
// of them at a time (each scrolls inside its own box), so the page stays short. Under
// the transcript, the person who may change the video gets "Generate user flow" until
// there is one; the flow is then shown first.
export function FlowVideoTranscript({ video, player, className }: { video: FlowVideo; player: RefObject<HTMLVideoElement | null>; className?: string }) {
  const { data: text } = useFlowVideoTranscript(video.id, Boolean(video.hasTranscript))
  const time = useVideoTime(player, video.id)
  const canChange = useCanChangeVideo(video)
  // "Clean up": for a video recorded before the AI could tidy a transcript, or any whose words
  // still have the "um"s in. It cleans and saves; the original can be put back.
  const clean = useCleanSavedTranscript(video, text, canChange)
  const has: Record<NotesTab, boolean> = {
    flow: Boolean(video.hasUserFlow),
    shots: Boolean(video.shotCount),
    transcript: Boolean(video.hasTranscript && text),
  }
  const tabs = NOTES_ORDER.filter((t) => has[t])
  const hasFlow = has.flow
  const first: NotesTab = hasFlow ? "flow" : has.shots ? "shots" : "transcript"
  const [tab, setTab] = useState<NotesTab>(first)

  // A flow that has just been written takes the view, and a different video starts over.
  useEffect(() => {
    setTab(first)
  }, [video.id, first])

  if (!tabs.length) return null
  const shown: NotesTab = tabs.includes(tab) ? tab : (tabs[0] as NotesTab)
  const switcher = tabs.length > 1 ? <NotesTabs tabs={tabs} value={shown} onChange={setTab} /> : undefined
  const seek = (seconds: number) => seekTo(player, seconds)
  return (
    <div className={className}>
      {shown === "transcript" && text && (
        <TranscriptPanel
          text={text}
          current={time}
          onSeek={seek}
          heading={switcher}
          tools={clean.tool}
          notice={clean.notice}
          footer={canChange && !hasFlow ? <GenerateUserFlow video={video} /> : null}
        />
      )}
      {shown === "flow" && <UserFlowPanel key={video.id} video={video} canChange={canChange} current={time} onSeek={seek} heading={switcher} />}
      {shown === "shots" && <VideoShots key={video.id} video={video} current={time} onSeek={seek} heading={switcher} />}
    </div>
  )
}
