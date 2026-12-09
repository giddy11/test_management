// components/browserLog/BrowserLogDialog.tsx — the browser log the ServiceDesk4u
// extension attached to a bug or a ticket (browser-log.txt), as a developer
// would want it: a Network view like DevTools with what each request sent and
// got back, the console errors with the request that most likely caused them,
// one timeline of what the tester did, and a HAR file to open elsewhere.
// Loaded lazily, when someone opens a log.
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Copy, Download, Gauge, MousePointerClick, Search, Timer, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { InlineLoader } from "@/components/shared/PageLoader"
import {
  asHar,
  errorsAfter,
  groupConsole,
  isFailed,
  likelyCause,
  operationName,
  parseBrowserLog,
  SLOW_MS,
  splitUrl,
  startOf,
  type BrowserLog,
  type LogRequest,
  type LogStep,
} from "@/lib/browserLog"
import { buildAgentPrompt, consoleEvidence } from "@/lib/agentPrompt"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import { clockTime, copyText, downloadText } from "./actions"
import { AgentPromptMenu } from "./AgentPromptMenu"
import { ExplainConsoleError } from "./ExplainFailure"
import { consoleExplanation } from "./explanationCache"
import { InspectorContext, type LogOrigin } from "./inspectorContext"
import { RequestDetail, StatusBadge } from "./RequestDetail"
import { StackFrames } from "./StackFrames"
import { ClickTraceRow } from "./ClickTraceRow"

interface Props {
  /** Where the API serves the file. */
  source: { apiPath: string } | null
  title: string
  /** The bug or ticket it's attached to, for "Explain this failure". */
  origin?: LogOrigin
  onOpenChange: (open: boolean) => void
}

export default function BrowserLogDialog({ source, title, origin, onOpenChange }: Props) {
  return (
    <Dialog open={Boolean(source)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl" data-cy="browser-log-dialog">
        {source && <LogBody apiPath={source.apiPath} title={title} origin={origin} />}
      </DialogContent>
    </Dialog>
  )
}

function LogBody({ apiPath, title, origin }: { apiPath: string; title: string; origin?: LogOrigin }) {
  const [state, setState] = useState<{ text: string; log: BrowserLog | null } | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { fetchBytes } = await import("@/transport/http")
        const bytes = await fetchBytes(apiPath).catch((e: unknown) => {
          throw new Error(`Couldn't download the log (${e instanceof ApiError && e.statusCode ? e.statusCode : "no connection"}).`)
        })
        const text = new TextDecoder().decode(bytes)
        if (!cancelled) setState({ text, log: parseBrowserLog(text) })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't open the log.")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [apiPath])

  return (
    <>
      <DialogHeader>
        <DialogTitle>Browser log</DialogTitle>
        <DialogDescription className="break-words [overflow-wrap:anywhere]">
          {state?.log
            ? [state.log.title, state.log.page, state.log.browser].filter(Boolean).join(" · ")
            : `${title} · recorded by the ServiceDesk4u browser extension`}
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>
      ) : !state ? (
        <InlineLoader className="py-16" />
      ) : state.log ? (
        <InspectorContext.Provider value={{ ...origin, log: state.log }}>
          <Inspector log={state.log} text={state.text} fileName={title} />
        </InspectorContext.Provider>
      ) : (
        <RawText text={state.text} />
      )}
    </>
  )
}

type Filter = "all" | "failed" | "slow" | "bodies"

function Inspector({ log, text, fileName }: { log: BrowserLog; text: string; fileName: string }) {
  const failed = log.network.filter(isFailed).length
  const slow = log.network.filter((r) => r.ms >= SLOW_MS).length
  const errors = log.console.filter((c) => c.level !== "warn").length
  const [tab, setTab] = useState("network")
  // A failed request is what a developer opens a log for: start there.
  const firstFailed = log.network.findIndex(isFailed)
  const [selected, setSelected] = useState(firstFailed >= 0 ? firstFailed : log.network.length - 1)
  const [filter, setFilter] = useState<Filter>(failed ? "failed" : "all")

  const show = (r: LogRequest) => {
    setFilter("all")
    setSelected(log.network.indexOf(r))
    setTab("network")
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          <TabsTrigger value="network" data-cy="log-tab-network">
            Network <Count n={log.network.length} bad={failed} />
          </TabsTrigger>
          <TabsTrigger value="console" data-cy="log-tab-console">
            Console <Count n={log.console.length} bad={errors} />
          </TabsTrigger>
          <TabsTrigger value="timeline" data-cy="log-tab-timeline">
            Timeline
          </TabsTrigger>
          <TabsTrigger value="raw">As text</TabsTrigger>
        </TabsList>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {failed > 0 && (
            <span className="flex items-center gap-1 text-destructive">
              <XCircle className="size-3.5" /> {failed} failed
            </span>
          )}
          {slow > 0 && (
            <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
              <Timer className="size-3.5" /> {slow} slow
            </span>
          )}
          {errors > 0 && (
            <span className="flex items-center gap-1 text-destructive">
              <AlertTriangle className="size-3.5" /> {errors} console {errors === 1 ? "error" : "errors"}
            </span>
          )}
          {log.network.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              title="Open it in Chrome DevTools (Network → Import HAR), Postman, Charles or Fiddler"
              onClick={() => downloadText(asHar(log), fileName.replace(/\.txt$/i, "") + ".har", "application/json")}
              data-cy="download-har"
            >
              <Download className="mr-1 size-3.5" /> HAR
            </Button>
          )}
        </div>
      </div>

      <TabsContent value="network" className="mt-2">
        <NetworkView log={log} selected={selected} onSelect={setSelected} filter={filter} onFilter={setFilter} />
      </TabsContent>
      <TabsContent value="console" className="mt-2">
        <ConsoleView log={log} onShow={show} />
      </TabsContent>
      <TabsContent value="timeline" className="mt-2">
        <TimelineView log={log} onShow={show} />
      </TabsContent>
      <TabsContent value="raw" className="mt-2">
        <RawText text={text} />
      </TabsContent>
    </Tabs>
  )
}

function Count({ n, bad }: { n: number; bad: number }) {
  return (
    <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", bad ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground")}>
      {bad ? `${bad}/${n}` : n}
    </span>
  )
}

function matches(r: LogRequest, q: string) {
  if (!q) return true
  const needle = q.toLowerCase()
  return [r.method, r.url, String(r.status), r.request, r.response, r.error, operationName(r)].some((s) => s?.toLowerCase().includes(needle))
}

function NetworkView({
  log,
  selected,
  onSelect,
  filter,
  onFilter,
}: {
  log: BrowserLog
  selected: number
  onSelect: (i: number) => void
  filter: Filter
  onFilter: (f: Filter) => void
}) {
  const [query, setQuery] = useState("")
  const rows = useMemo(
    () =>
      log.network
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => matches(r, query))
        .filter(({ r }) => filter === "all" || (filter === "failed" ? isFailed(r) : filter === "slow" ? r.ms >= SLOW_MS : Boolean(r.request || r.response))),
    [log, query, filter]
  )
  // The waterfall: where each request sits between the first start and the last answer.
  const span = useMemo(() => {
    if (!log.network.length) return { from: 0, width: 1 }
    const from = Math.min(...log.network.map(startOf))
    const to = Math.max(...log.network.map((r) => r.t))
    return { from, width: Math.max(1, to - from) }
  }, [log])
  const errorCounts = useMemo(() => log.network.map((r) => (isFailed(r) ? errorsAfter(log, r).length : 0)), [log])
  const current = log.network[selected]

  if (!log.network.length) return <p className="py-10 text-center text-sm text-muted-foreground">No requests were recorded.</p>

  const filters: [Filter, string][] = [
    ["all", "All"],
    ["failed", "Failed"],
    ["slow", "Slow"],
    ["bodies", "With bodies"],
  ]
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-40 flex-1">
            <Search className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search addresses and bodies"
              className="h-8 pl-7 text-xs"
              data-cy="log-search"
            />
          </div>
          <div className="flex rounded-md border p-0.5">
            {filters.map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onFilter(value)}
                className={cn("rounded px-2 py-1 text-xs", filter === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                data-cy={`log-filter-${value}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="max-h-[55dvh] overflow-auto rounded-md border" data-cy="request-list">
          {rows.length === 0 && <p className="p-4 text-center text-xs text-muted-foreground">Nothing matches.</p>}
          {rows.map(({ r, i }) => {
            const { path } = splitUrl(r.url)
            const op = operationName(r)
            const left = ((startOf(r) - span.from) / span.width) * 100
            const width = Math.max(1.5, (r.ms / span.width) * 100)
            return (
              <button
                key={i}
                type="button"
                onClick={() => onSelect(i)}
                className={cn(
                  "grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 border-b px-2 py-1.5 text-left text-xs last:border-b-0 hover:bg-muted/60",
                  i === selected && "bg-primary/10 hover:bg-primary/15",
                  isFailed(r) && "text-destructive"
                )}
                data-cy="request-row"
              >
                <StatusBadge r={r} />
                <span className="w-12 font-mono text-[11px] font-semibold">{r.method}</span>
                <span className="min-w-0">
                  <span className="block truncate font-mono" title={r.url}>
                    {path}
                    {op && <span className="ml-1.5 text-violet-700 dark:text-violet-400">{op}</span>}
                  </span>
                  <span className="relative mt-1 block h-1 rounded-full bg-muted">
                    <span
                      className={cn("absolute inset-y-0 rounded-full", isFailed(r) ? "bg-destructive" : r.ms >= SLOW_MS ? "bg-amber-500" : "bg-primary/60")}
                      style={{ left: `${Math.min(left, 98.5)}%`, width: `${Math.min(width, 100 - Math.min(left, 98.5))}%` }}
                    />
                  </span>
                </span>
                <span className="flex items-center gap-1.5 text-right tabular-nums text-muted-foreground">
                  {errorCounts[i]! > 0 && (
                    <span className="flex items-center gap-0.5 text-destructive" title="Console errors right after this">
                      <AlertTriangle className="size-3" />
                      {errorCounts[i]}
                    </span>
                  )}
                  {(r.request || r.response) && <span title="Has a copy of what was sent or answered">{"{ }"}</span>}
                  <span className={cn(r.ms >= SLOW_MS && "font-semibold text-amber-700 dark:text-amber-400")}>{r.ms >= 1000 ? `${(r.ms / 1000).toFixed(1)} s` : `${r.ms} ms`}</span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <div className="min-w-0 rounded-md border p-3">
        {current ? (
          <RequestDetail key={selected} r={current} errors={errorsAfter(log, current)} />
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">Pick a request to see what it sent and got back.</p>
        )}
      </div>
    </div>
  )
}

// Similar messages (same text once ids and numbers are taken out, same top
// stack frame) show once, with how many times they came up.
function ConsoleView({ log, onShow }: { log: BrowserLog; onShow: (r: LogRequest) => void }) {
  const groups = useMemo(() => groupConsole(log.console), [log])
  if (!log.console.length) return <p className="py-10 text-center text-sm text-muted-foreground">No console errors or warnings were recorded.</p>
  return (
    <ul className="max-h-[60dvh] space-y-1.5 overflow-auto" data-cy="console-list">
      {groups.map((g) => {
        const c = g.first
        const cause = c.level === "warn" ? undefined : likelyCause(log, c)
        const warn = c.level === "warn"
        return (
          <li key={g.key} className={cn("flex gap-2 rounded-md border p-2 text-xs", warn ? "border-amber-500/30 bg-amber-500/5" : "border-destructive/30 bg-destructive/5")} data-cy="console-row">
            <AlertTriangle className={cn("mt-0.5 size-3.5 shrink-0", warn ? "text-amber-600" : "text-destructive")} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <span>
                  {clockTime(c.t)}
                  {g.count > 1 && ` – ${clockTime(g.last.t)}`} · {c.level}
                </span>
                {g.count > 1 && (
                  <span
                    className={cn("rounded-full px-1.5 font-semibold tabular-nums", warn ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-destructive/15 text-destructive")}
                    title={`Happened ${g.count} times`}
                    data-cy="console-count"
                  >
                    ×{g.count}
                  </span>
                )}
              </p>
              <pre className="font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{c.message}</pre>
              <StackFrames group={g} log={log} />
              {cause && (
                <button type="button" onClick={() => onShow(cause)} className="flex items-center gap-1.5 rounded border bg-background px-1.5 py-0.5 text-[11px] hover:bg-muted" data-cy="likely-cause">
                  Probably from <StatusBadge r={cause} className="min-w-0 px-1 py-0" />
                  <span className="font-mono">
                    {cause.method} {splitUrl(cause.url).path}
                  </span>
                </button>
              )}
              <div className="flex flex-wrap items-start gap-2">
                <AgentPromptMenu
                  kinds={["console_error", "regression_test", "broken_interaction"]}
                  build={(kind) => buildAgentPrompt({ kind, evidence: { ...consoleEvidence(log, g), analysis: consoleExplanation(log, g) ?? null } })}
                  size="xs"
                  label="Agent prompt"
                  dataCy="console-agent-prompt"
                />
                <ExplainConsoleError group={g} />
              </div>
            </div>
            <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0" aria-label="Copy the message" onClick={() => copyText(c.message, "Message")}>
              <Copy className="size-3" />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

type Moment = { t: number; kind: "step" | "error" | "request"; text: string; r?: LogRequest; warn?: boolean; step?: LogStep }

function TimelineView({ log, onShow }: { log: BrowserLog; onShow: (r: LogRequest) => void }) {
  const moments = useMemo<Moment[]>(
    () =>
      [
        ...log.steps.map((s) => ({ t: s.t, kind: "step" as const, text: s.text, step: s })),
        ...log.console.map((c) => ({ t: c.t, kind: "error" as const, text: c.message, warn: c.level === "warn" })),
        ...log.network.map((r) => ({ t: startOf(r), kind: "request" as const, text: `${r.method} ${splitUrl(r.url).path}`, r })),
      ].sort((a, b) => a.t - b.t),
    [log]
  )
  if (!moments.length) return <p className="py-10 text-center text-sm text-muted-foreground">Nothing was recorded.</p>
  const first = moments[0]!.t
  return (
    <ol className="max-h-[60dvh] overflow-auto rounded-md border" data-cy="timeline">
      {moments.map((m, i) => (
        <li key={i} className="flex items-start gap-2 border-b px-3 py-1.5 text-xs last:border-b-0">
          <span className="w-14 shrink-0 font-mono text-muted-foreground tabular-nums">+{((m.t - first) / 1000).toFixed(1)}s</span>
          {m.kind === "step" && <MousePointerClick className="mt-0.5 size-3.5 shrink-0 text-primary" />}
          {m.kind === "error" && <AlertTriangle className={cn("mt-0.5 size-3.5 shrink-0", m.warn ? "text-amber-600" : "text-destructive")} />}
          {m.kind === "request" && <Gauge className={cn("mt-0.5 size-3.5 shrink-0", m.r && isFailed(m.r) ? "text-destructive" : "text-muted-foreground")} />}
          {m.kind === "request" && m.r ? (
            <button type="button" onClick={() => onShow(m.r!)} className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline">
              <StatusBadge r={m.r} className="min-w-0 px-1 py-0" />
              <span className={cn("truncate font-mono", !isFailed(m.r) && "text-muted-foreground")}>{m.text}</span>
              <span className="shrink-0 text-muted-foreground">{m.r.ms} ms</span>
            </button>
          ) : (
            <span className={cn("min-w-0 flex-1 break-words [overflow-wrap:anywhere]", m.kind === "error" && !m.warn && "text-destructive", m.kind === "step" && "font-medium")}>
              {m.kind === "error" ? m.text.split("\n")[0] : m.text}
              {m.step && <ClickTraceRow step={m.step} log={log} onShow={onShow} />}
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}

function RawText({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => copyText(text, "Log")}>
          <Copy className="mr-1 size-3.5" /> Copy
        </Button>
      </div>
      <pre className="max-h-[60dvh] overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</pre>
    </div>
  )
}
