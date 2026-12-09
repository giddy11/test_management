// components/browserLog/ClickTraceRow.tsx — under a click in the log's
// timeline (FR-20261208-424): element → handler → component → source file →
// the requests it started, and a badge for what the click did. The extension reads the handler and components in
// the page (React fibers, Vue component instances) and writes them into the
// log; the source file opens in VS Code, in the folder whose git remote is one
// of the project's repositories.
import { Fragment, type ReactNode } from "react"
import { clickOutcome, isClickStep, isFailed, splitUrl, type BrowserLog, type LogRequest, type LogStep } from "@/lib/browserLog"
import { vscodeOpenLink } from "@/lib/sourceMap"
import { cn } from "@/lib/utils"
import { useInspector } from "./inspectorContext"
import { EffectBadge } from "./ClickEffects"

const FRAMEWORK = { react: "React", vue: "Vue", vue2: "Vue 2" } as const

export function ClickTraceRow({ step, log, onShow }: { step: LogStep; log: BrowserLog; onShow: (r: LogRequest) => void }) {
  const { repositories = [] } = useInspector()
  const t = step.trace
  // What the click did (FR-20261208-417): its badge, the answers on hover.
  const outcome = isClickStep(step) ? clickOutcome(log, step) : null
  const sent = outcome?.requests ?? []
  if (!t && !sent.length && !outcome?.verdict) return null

  const parts: ReactNode[] = []
  if (t?.handler) {
    parts.push(
      <span key="handler" className="font-mono" title="The event handler on the element">
        {t.handler.event} → {t.handler.name}
      </span>
    )
  }
  if (t?.components.length) {
    parts.push(
      <span key="components" className="font-mono" title={`${t.components.map((c) => `<${c.name}>${c.file ? ` ${c.file}` : ""}`).join("\n")}\n(innermost first)`}>
        <span className="text-primary">&lt;{t.components[0]!.name}&gt;</span>
        {t.components.length > 1 && (
          <span className="text-muted-foreground">
            {" "}
            in {t.components.slice(1, 3).map((c) => `<${c.name}>`).join(" in ")}
            {t.components.length > 3 && " …"}
          </span>
        )}
      </span>
    )
  }
  if (t?.source) {
    const s = t.source
    const at = { path: s.path, line: s.line ?? 1, ...(s.column ? { column: s.column } : {}), resolved: !s.bundled }
    parts.push(
      <a
        key="source"
        href={vscodeOpenLink(at, repositories)}
        className={cn("font-mono underline decoration-dotted hover:text-primary", !s.bundled && "text-primary")}
        title={s.bundled ? "A script position (the site published no source map): VS Code tries your local build" : "Where the element is written: open in VS Code"}
        data-cy="click-trace-source"
      >
        {s.path}
        {s.line ? `:${s.line}` : ""}
        {s.line && s.column ? `:${s.column}` : ""}
      </a>
    )
  }
  for (const r of sent.slice(0, 3)) {
    parts.push(
      <button key={`r-${r.t}-${r.url}`} type="button" onClick={() => onShow(r)} className={cn("font-mono hover:underline", isFailed(r) ? "text-destructive" : "text-muted-foreground")} title="The request this click started: show it">
        {r.method} {splitUrl(r.url).path} → {r.status || "no answer"}
      </button>
    )
  }

  return (
    // A span: the timeline puts it inside the step's text.
    <span className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px] font-normal" data-cy="click-trace">
      {outcome && <EffectBadge outcome={outcome} className="ml-0" />}
      {t && <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{FRAMEWORK[t.framework]}</span>}
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-[10px] text-muted-foreground">→</span>}
          {p}
        </Fragment>
      ))}
    </span>
  )
}
