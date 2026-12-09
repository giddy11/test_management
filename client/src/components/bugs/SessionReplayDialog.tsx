// components/bugs/SessionReplayDialog.tsx — plays a session-replay.zip that the
// Chrome extension attached to a bug: what was on screen and what the reporter
// did in the 30–60 seconds before they reported it, with the steps, console
// errors and requests alongside. Click one to jump to that moment; a request
// also opens below the player with what it sent and got back. Each click is
// marked with what it did (FR-20261208-417): "No effect" when it sent no
// request and nothing on the page changed, the status when its request failed.
// Opening it shows the answers; its requests open below the player too. A red
// marker on the player's timeline shows each click with no effect.
// Loaded lazily: rrweb-player is only fetched when someone opens a replay.
import { useEffect, useMemo, useRef, useState } from "react"
import Player from "rrweb-player"
import "rrweb-player/dist/style.css"
import type { eventWithTime } from "@rrweb/types"
import { AlertTriangle, MousePointerClick, WifiOff } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { InlineLoader } from "@/components/shared/PageLoader"
import { BugAttachmentEndpoints } from "@/endpoints/bug.endpoints"
import { readZipEntry } from "@/lib/zipReader"
import { clickOutcome, errorsAfter, fromPageLog, isClickStep, type ClickOutcome, type LogConsole, type LogRequest, type LogStep } from "@/lib/browserLog"
import { EffectBadge, EffectFacts } from "@/components/browserLog/ClickEffects"
import { withDeadClickMarkers } from "@/lib/replayMarkers"
import { RequestDetail } from "@/components/browserLog/RequestDetail"
import { InspectorContext, type LogOrigin } from "@/components/browserLog/inspectorContext"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"

interface PageLog {
  console: LogConsole[]
  network: LogRequest[]
  steps: LogStep[]
}

interface Moment {
  t: number
  kind: "step" | "error" | "request"
  text: string
  detail?: string
  request?: LogRequest
  outcome?: ClickOutcome // a click: what it did
}

// Which attachment to play: downloaded through the API (signed in) using either
// a bug attachment id or a direct API path (e.g. a customer ticket's thread).
type ReplayRef =
  | { bugId: string; attachmentId: string }
  | { apiPath: string }

interface Props {
  replay: ReplayRef | null
  /** The bug or ticket it's attached to, for "Explain this failure". */
  origin?: LogOrigin
  title: string
  onOpenChange: (open: boolean) => void
}

export default function SessionReplayDialog({ replay, title, origin, onOpenChange }: Props) {
  return (
    <Dialog open={Boolean(replay)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Session replay</DialogTitle>
          <DialogDescription>
            {title ? `${title} · ` : ""}What the reporter saw and did, recorded by the ServiceDesk4u browser extension. Typed text is hidden.
          </DialogDescription>
        </DialogHeader>
        {replay && <ReplayBody replay={replay} origin={origin} />}
      </DialogContent>
    </Dialog>
  )
}

function ReplayBody({ replay, origin }: { replay: ReplayRef; origin?: LogOrigin }) {
  const [data, setData] = useState<{ events: eventWithTime[]; log: PageLog | null } | null>(null)
  const [error, setError] = useState("")
  const path = "apiPath" in replay ? replay.apiPath : BugAttachmentEndpoints.filePath(replay.bugId, replay.attachmentId)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { fetchBytes } = await import("@/transport/http")
        const buffer = await fetchBytes(path).catch((e: unknown) => {
          throw new Error(`Couldn't download the replay (${e instanceof ApiError && e.statusCode ? e.statusCode : "no connection"}).`)
        })
        const replayBytes = await readZipEntry(buffer, (n) => n === "session-replay.json")
        if (!replayBytes) throw new Error("That file has no session replay in it.")
        const logBytes = await readZipEntry(buffer, (n) => n === "page-log.json")
        const decode = (b: Uint8Array) => new TextDecoder().decode(b)
        const events = JSON.parse(decode(replayBytes)) as eventWithTime[]
        if (events.length < 2) throw new Error("This replay is empty.")
        if (!cancelled) setData({ events, log: logBytes ? (JSON.parse(decode(logBytes)) as PageLog) : null })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't open the replay.")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [path])

  if (error) return <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>
  if (!data) return <InlineLoader className="py-16" />
  return <ReplayPlayer events={data.events} log={data.log} origin={origin} />
}

function ReplayPlayer({ events, log, origin }: { events: eventWithTime[]; log: PageLog | null; origin?: LogOrigin }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<Player | null>(null)
  const [offset, setOffset] = useState(0)
  const [inspected, setInspected] = useState<LogRequest | null>(null)
  const [openStep, setOpenStep] = useState<number | null>(null)
  const fullLog = useMemo(() => (log ? fromPageLog(log) : null), [log])
  const marked = useMemo(() => withDeadClickMarkers(events, fullLog), [events, fullLog])
  const start = events[0]!.timestamp
  const end = events[events.length - 1]!.timestamp

  const moments = useMemo<Moment[]>(() => {
    if (!log || !fullLog) return []
    return [
      ...fullLog.steps.map((s) => ({ t: s.t, kind: "step" as const, text: s.text, ...(isClickStep(s) ? { outcome: clickOutcome(fullLog, s) } : {}) })),
      ...log.console.filter((c) => c.level !== "warn").map((c) => ({ t: c.t, kind: "error" as const, text: c.message })),
      ...log.network.map((n) => ({
        t: n.t,
        kind: "request" as const,
        text: `${n.method} ${n.url.replace(/^https?:\/\/[^/]+/, "")} → ${n.status || "no response"}${n.ms != null ? ` (${n.ms}ms)` : ""}`,
        detail: n.response ? `${n.response}${n.responseCut ? " …" : ""}` : n.error,
        request: n,
      })),
    ]
      .filter((m) => m.t >= start - 1000 && m.t <= end + 1000)
      .sort((a, b) => a.t - b.t)
  }, [log, fullLog, start, end])

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const width = Math.max(320, box.clientWidth)
    const player = new Player({
      target: box,
      // A red marker on the timeline at each click that did nothing (FR-20261208-417).
      props: { events: marked.events, tags: marked.tags, width, height: Math.round(width * 0.58), autoPlay: true, skipInactive: true, showController: true },
    })
    playerRef.current = player
    player.addEventListener("ui-update-current-time", (p) => setOffset((p as { payload: number }).payload))
    return () => {
      player.pause()
      // A Svelte component underneath; its typings don't list $destroy.
      ;(player as unknown as { $destroy?: () => void }).$destroy?.()
      playerRef.current = null
    }
  }, [marked])

  const dead = moments.filter((m) => m.outcome?.verdict === "no-effect").length
  let current = -1
  moments.forEach((m, i) => {
    if (m.t - start <= offset) current = i
  })

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div ref={boxRef} className="min-w-0 overflow-hidden rounded-md border bg-muted/30" />
      <div className="max-h-[70vh] overflow-auto rounded-md border">
        <div className="sticky top-0 z-10 flex items-center border-b bg-background px-3 py-2 text-sm font-medium">
          What happened
          {dead > 0 && (
            <span className="ml-auto rounded-full bg-destructive/10 px-1.5 text-[10px] font-semibold text-destructive" title="Clicks that sent no request and changed nothing on the page" data-cy="dead-clicks">
              {dead} with no effect · red on the timeline
            </span>
          )}
        </div>
        {moments.length === 0 && <p className="p-3 text-sm text-muted-foreground">No steps or errors were recorded in this stretch.</p>}
        {moments.map((m, i) => (
          <div key={`${m.t}-${i}`} className="border-b last:border-b-0">
            <button
              type="button"
              title={m.request ? "Jump here and see what it sent and got back" : m.outcome?.verdict ? "Jump here and see what it did" : "Jump here"}
              aria-expanded={m.outcome?.verdict ? openStep === i : undefined}
              onClick={() => {
                playerRef.current?.goto(Math.max(0, m.t - start - 1500), true)
                if (m.request) setInspected(m.request)
                // A click: what it did, under it (FR-20261208-417).
                if (m.outcome?.verdict) setOpenStep(openStep === i ? null : i)
              }}
              className={cn(
                "flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-muted/60",
                i === current && "bg-primary/10",
                m.outcome?.verdict === "no-effect" && "shadow-[inset_3px_0_0_var(--destructive)]",
                m.request && m.request === inspected && "ring-1 ring-inset ring-primary",
                m.kind === "error" && "text-destructive",
                m.kind === "request" && "text-amber-600 dark:text-amber-400"
              )}
            >
              <span className="w-9 shrink-0 font-mono text-muted-foreground">{clock(m.t - start)}</span>
              {m.kind === "step" && <MousePointerClick className="mt-0.5 size-3.5 shrink-0" />}
              {m.kind === "error" && <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}
              {m.kind === "request" && <WifiOff className="mt-0.5 size-3.5 shrink-0" />}
              <div className="min-w-0 flex-1">
                <span className="block break-words [overflow-wrap:anywhere]">
                  {m.text}
                  {m.outcome && <EffectBadge outcome={m.outcome} />}
                </span>
                {m.detail && (
                  <span className="mt-0.5 line-clamp-3 block font-mono text-[10px] text-muted-foreground break-words [overflow-wrap:anywhere]">
                    ↳ {m.detail}
                  </span>
                )}
              </div>
            </button>
            {m.outcome && openStep === i && (
              <div className="px-3 pb-2 pl-14" data-cy="replay-step-effects">
                <EffectFacts outcome={m.outcome} onShow={setInspected} />
              </div>
            )}
          </div>
        ))}
      </div>
      {inspected && fullLog && (
        <div className="rounded-md border p-3 lg:col-span-2" data-cy="replay-request-detail">
          <InspectorContext.Provider value={{ ...origin, log: fullLog }}>
            <RequestDetail key={`${inspected.t}-${inspected.url}`} r={inspected} errors={errorsAfter(fullLog, inspected)} />
          </InspectorContext.Provider>
        </div>
      )}
    </div>
  )
}

function clock(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}
