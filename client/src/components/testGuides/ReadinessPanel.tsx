import { useState } from "react"
import { Link } from "react-router-dom"
import { ChevronDown, ChevronUp, Gauge, RotateCcw, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { useAiStatus } from "@/hooks/useAi"
import { useReadiness, useReadinessSummary } from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"
import type { Readiness, ReadinessSummary, ReadinessVerdict } from "@/types/testGuide.types"

const VERDICT: Record<ReadinessVerdict, { label: string; className: string }> = {
  ready: { label: "Ready to ship", className: "bg-emerald-600 text-white hover:bg-emerald-600" },
  at_risk: { label: "At risk", className: "bg-amber-500 text-white hover:bg-amber-500" },
  not_ready: { label: "Not ready", className: "bg-destructive text-white hover:bg-destructive" },
  no_data: { label: "No results yet", className: "" },
}

const SEGMENTS = [
  { key: "passed", label: "passed", className: "bg-emerald-500" },
  { key: "failing", label: "failing", className: "bg-destructive" },
  { key: "retest", label: "to retest", className: "bg-sky-500" },
  { key: "untested", label: "untested", className: "bg-muted-foreground/30" },
] as const

function ProgressBar({ counts, total }: { counts: Readiness["totals"]; total: number }) {
  if (!total) return null
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="Testing progress">
      {SEGMENTS.map((s) =>
        counts[s.key] ? (
          <div key={s.key} className={s.className} style={{ width: `${(counts[s.key] / total) * 100}%` }} />
        ) : null
      )}
    </div>
  )
}

// "Can we ship?" for the whole project: every published guide's results, the
// steps that fail or need a retest, who has tested, and an optional AI verdict.
export function ReadinessPanel({ projectId }: { projectId: string }) {
  const { data, isLoading } = useReadiness(projectId)
  const ask = useReadinessSummary(projectId)
  const { data: ai } = useAiStatus("release_readiness")
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<ReadinessSummary["summary"]>(null)

  if (isLoading || !data || data.verdict === "no_data") return null
  const v = VERDICT[summary?.verdict ?? data.verdict]

  const runAi = () =>
    ask.mutate(undefined, {
      onSuccess: (r) => {
        setSummary(r.summary)
        setOpen(true)
      },
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't get the AI summary"),
    })

  return (
    <div className="space-y-3 rounded-lg border p-4" data-cy="readiness-panel">
      <div className="flex flex-wrap items-center gap-3">
        <Gauge className="size-5 text-muted-foreground" />
        <h3 className="font-semibold">Release readiness</h3>
        <Badge className={v.className} data-cy="readiness-verdict">
          {v.label}
        </Badge>
        <span className="text-sm text-muted-foreground">
          {data.totals.passed} of {data.totals.checks} steps passed
        </span>
        <div className="ml-auto flex gap-2">
          {ai?.available && (
            <Button size="sm" variant="outline" onClick={runAi} disabled={ask.isPending} data-cy="readiness-ask-ai">
              <Sparkles className="mr-1 size-4" /> {ask.isPending ? "Thinking…" : "Ask AI: ready to ship?"}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            <span className="sr-only">{open ? "Hide details" : "Show details"}</span>
          </Button>
        </div>
      </div>

      <ProgressBar counts={data.totals} total={data.totals.checks} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {SEGMENTS.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span className={cn("inline-block size-2 rounded-full", s.className)} />
            {data.totals[s.key]} {s.label}
          </span>
        ))}
      </div>

      {summary && (
        <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm" data-cy="readiness-ai-summary">
          <p className="font-medium">{summary.headline}</p>
          <p className="whitespace-pre-line text-muted-foreground">{summary.summary}</p>
          {summary.risks.length > 0 && (
            <ul className="list-disc space-y-1 pl-5">
              {summary.risks.map((r, i) => (
                <li key={i}>
                  <span className="font-medium">{r.title}</span>
                  {r.detail && <span className="text-muted-foreground"> — {r.detail}</span>}
                </li>
              ))}
            </ul>
          )}
          {summary.nextSteps.length > 0 && (
            <>
              <p className="font-medium">Next steps</p>
              <ol className="list-decimal space-y-1 pl-5">
                {summary.nextSteps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </>
          )}
          <p className="text-xs text-muted-foreground">AI suggestion — check it against the details below.</p>
        </div>
      )}

      {open && (
        <div className="space-y-4 border-t pt-3 text-sm">
          <ul className="list-disc space-y-0.5 pl-5">
            {data.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>

          <div className="space-y-2">
            <p className="font-medium">By guide</p>
            {data.guides.map((g) => (
              <div key={g.id} className="grid gap-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <Link className="hover:underline" to={`/projects/${projectId}/guides/${g.id}`}>
                    {g.title}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {g.passed}/{g.checks} passed
                    {g.failing ? `, ${g.failing} failing` : ""}
                    {g.retest ? `, ${g.retest} to retest` : ""}
                  </span>
                </div>
                <ProgressBar counts={g} total={g.checks} />
              </div>
            ))}
          </div>

          {data.problems.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium">Failing or waiting for a retest</p>
              <ul className="space-y-1">
                {data.problems.map((p) => (
                  <li key={`${p.guideId}:${p.checkId}`} className="flex flex-wrap items-center gap-2">
                    {p.state === "retest" ? (
                      <RotateCcw className="size-3.5 text-sky-600" aria-label="Fixed, needs a retest" />
                    ) : (
                      <span className="inline-block size-2 rounded-full bg-destructive" aria-label="Failing" />
                    )}
                    <Link className="hover:underline" to={`/projects/${projectId}/guides/${p.guideId}#check-${p.checkId}`}>
                      {p.guideTitle} · {p.checkId} {p.checkTitle}
                    </Link>
                    {p.bug ? (
                      <Link className="text-xs text-muted-foreground hover:underline" to={`/projects/${projectId}/bugs/${p.bug.id}`}>
                        {p.bug.referenceCode} · {p.bug.severity} · {p.bug.status}
                      </Link>
                    ) : (
                      <span className="text-xs text-muted-foreground">no bug filed</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.testers.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium">Testers</p>
              {/* One bordered row per tester, so a status can't read as belonging to
                  the name in the next column. */}
              <ul className="grid gap-2 sm:grid-cols-2" data-cy="readiness-testers">
                {data.testers.map((t) => (
                  <li key={t.userId} className="flex min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-1.5">
                    <span className="truncate">{t.name || "Unnamed"}</span>
                    <span
                      className={cn(
                        "shrink-0 text-xs",
                        t.marks ? "text-muted-foreground" : t.assignedGuides ? "text-amber-600" : "text-muted-foreground"
                      )}
                    >
                      {t.marks
                        ? `${t.marks} steps${t.issues ? `, ${t.issues} issues` : ""}`
                        : t.assignedGuides
                          ? "assigned, not started"
                          : "not started"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
