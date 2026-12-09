// components/browserLog/StackFrames.tsx — a console error's stack frames in the
// web app's log inspector (FR-20261208-424, code-to-browser traceability). Each
// frame opens in VS Code at that file and line, in the folder whose git remote
// is one of the project's repositories (the ServiceDesk4u VS Code extension).
//
// The extension writes each frame's original file:line into the log when the
// bug is reported (where the site's source maps allow), so those show as they
// are. "Find original lines" reads the site's source maps here: for frames the
// log has no original for, and for the code around each frame, shown when
// hovering it (when the maps carry the source). Only on that click: a log is
// an uploaded file, and opening it shouldn't make the browser contact the
// sites it names. Most sites only allow it when they send CORS headers.
import { useState } from "react"
import { Code2, Loader2, MapPinned } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { frameAddresses, mappedFrames, type BrowserLog, type ConsoleGroup } from "@/lib/browserLog"
import { createFrameResolver, vscodeOpenLink, type SourceSnippet, type TracedFrame } from "@/lib/sourceMap"
import { cn } from "@/lib/utils"
import { useInspector } from "./inspectorContext"

const MAX_FRAMES = 8

const resolver = createFrameResolver(async (url) => {
  const res = await fetch(url, { mode: "cors", credentials: "omit" }).catch(() => null)
  if (!res?.ok) return null
  const text = await res.text().catch(() => null)
  return text === null ? null : { text, header: res.headers.get("SourceMap") ?? res.headers.get("X-SourceMap") }
})

const where = (path: string, line: number, column?: number) => `${path}:${line}${column ? `:${column}` : ""}`

// The originals the extension wrote into the log, as resolved frames.
function fromLog(message: string, count: number): (TracedFrame | null)[] {
  return mappedFrames(message)
    .slice(0, count)
    .map((m) =>
      m
        ? {
            at: { path: m.path, line: m.line, ...(m.column ? { column: m.column } : {}), resolved: true },
            status: "resolved" as const,
            original: null,
            library: /(?:^|\/)node_modules\//.test(m.path),
          }
        : null
    )
}

/** The five lines around the frame, the frame's own line marked. */
export function SnippetView({ snippet }: { snippet: SourceSnippet }) {
  const width = String(snippet.start + snippet.lines.length - 1).length
  return (
    <pre className="max-w-[min(90vw,640px)] overflow-hidden font-mono text-[11px] leading-snug whitespace-pre" data-cy="frame-snippet">
      {snippet.lines.map((l, i) => {
        const n = snippet.start + i
        return (
          <div key={n} className={cn(n === snippet.focus && "rounded-sm bg-background/20 font-semibold")}>
            <span className="mr-3 inline-block text-right opacity-60" style={{ width: `${width}ch` }}>
              {n}
            </span>
            {l || " "}
          </div>
        )
      })}
    </pre>
  )
}

export function StackFrames({ group, log }: { group: ConsoleGroup; log: BrowserLog }) {
  const { repositories = [] } = useInspector()
  const frames = group.frames.slice(0, MAX_FRAMES)
  const [logged] = useState(() => fromLog(group.first.message, frames.length))
  const [fetched, setFetched] = useState<TracedFrame[] | null>(null)
  const [busy, setBusy] = useState(false)
  if (!frames.length) return null
  // A frame the site's maps resolved here wins (it has the code around it); else the log's original.
  const traced = frames.map((_, i) => (fetched?.[i]?.status === "resolved" ? fetched[i] : (logged[i] ?? fetched?.[i] ?? null)))
  const mapped = traced.filter((t) => t?.status === "resolved").length
  const fromLogCount = logged.filter(Boolean).length

  const findOriginal = async () => {
    setBusy(true)
    const addresses = frameAddresses(group.first.message, log.page)
    setFetched(await Promise.all(frames.map((f, i) => resolver.resolve(f, addresses[i] ?? f.file))))
    setBusy(false)
  }

  return (
    <div className="space-y-1" data-cy="stack-frames">
      <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
        <span>
          Stack ({frames.length}) · click a frame to open it in VS Code
          {mapped > 0 && ` · ${mapped} of ${frames.length} from source maps`}
          {fetched && !mapped && " · no source maps could be read: VS Code looks in your local build"}
          {fetched?.some((t) => t.original?.snippet) && " · hover a frame for its code"}
        </span>
        {!fetched && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-[10px]"
            disabled={busy}
            onClick={() => void findOriginal()}
            title="Reads the site's source maps for the original file and line, and the code around each frame. The site must allow it (CORS)."
            data-cy="find-original-lines"
          >
            {busy ? <Loader2 className="mr-1 size-3 animate-spin" /> : <MapPinned className="mr-1 size-3" />}
            {busy ? "Reading source maps…" : fromLogCount ? "Show the code" : "Find original lines"}
          </Button>
        )}
      </div>
      <TooltipProvider delayDuration={150}>
        <ol className="list-decimal space-y-0.5 pl-5 font-mono text-[11px]">
          {frames.map((f, i) => {
            const t = traced[i]
            const at = t?.at ?? { path: f.file, line: f.line, ...(f.col ? { column: f.col } : {}), resolved: false }
            const fn = t?.original?.name || f.fn
            const snippet = t?.original?.snippet
            const link =
              t?.status === "not-a-script" ? (
                <span>
                  {fn && <span className="mr-1.5 font-semibold">{fn}</span>}
                  {where(at.path, at.line, at.column)}
                </span>
              ) : (
                <a
                  href={vscodeOpenLink(at, repositories)}
                  className="group inline-flex items-baseline gap-1.5 hover:text-primary"
                  title={snippet ? undefined : t?.status === "resolved" ? `Open in VS Code. In the bundle: ${where(f.file, f.line, f.col)}` : "Open in VS Code"}
                >
                  {fn && <span className="font-semibold">{fn}</span>}
                  <span className={cn("group-hover:underline", t?.status === "resolved" && "text-primary")}>{where(at.path, at.line, at.column)}</span>
                  <Code2 className="size-3 self-center opacity-0 group-hover:opacity-100" aria-hidden />
                </a>
              )
            return (
              <li key={i} className={cn("break-all", t?.library && "opacity-60")} data-cy="stack-frame">
                {snippet ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="bottom" align="start" className="text-left">
                      <p className="mb-1 font-mono text-[10px] opacity-70">{where(at.path, at.line, at.column)} · click to open in VS Code</p>
                      <SnippetView snippet={snippet} />
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  link
                )}
                {t?.status === "resolved" && <span className="ml-2 text-[10px] text-muted-foreground">{where(f.file, f.line, f.col)}</span>}
              </li>
            )
          })}
        </ol>
      </TooltipProvider>
    </div>
  )
}
