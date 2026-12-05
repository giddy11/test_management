// What developers found when they ran the ServiceDesk4u VS Code extension's bug
// agent on a bug: investigations, test runs, regression tests, fixes and
// verifications, with who ran them, when, and on which branch.
//
//   BugCodeBadge       one compact badge for the bug list
//   BugCodeChecksPanel the full history on the bug's page
//
// The outcomes are worked out by the extension from the tests that actually
// ran (a "Reproduced" needs a failing test; a "Verified" needs the bug's own
// test to pass). Recording one never changes the bug's status.
import { useState } from "react"
import { ChevronDown, ChevronRight, Code2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import { useBugChecks } from "@/hooks/useBugChecks"
import type { BugCheck, BugCheckKind, BugCheckOutcome, LatestBugCheck } from "@/types/bugCheck.types"

const KIND_LABEL: Record<BugCheckKind, string> = {
  investigate: "Investigation",
  test: "Bug test",
  regression: "Regression test",
  fix: "Fix",
  verify: "Verification",
}

type Tone = "good" | "bad" | "warn" | "info" | "neutral"

const OUTCOME: Record<BugCheckOutcome, { label: string; tone: Tone; hint: string }> = {
  reproduced: { label: "Reproduced", tone: "warn", hint: "A test failed the way the bug describes." },
  suspected: { label: "Cause suspected", tone: "warn", hint: "A likely cause was found in the code, but no test showed it." },
  not_reproduced: { label: "Not reproduced", tone: "neutral", hint: "The tests that ran passed." },
  inconclusive: { label: "Inconclusive", tone: "neutral", hint: "The agent couldn't tell either way." },
  test_passed: { label: "Test passed", tone: "good", hint: "The tests that check this bug passed." },
  test_failed: { label: "Test failed", tone: "bad", hint: "A test that checks this bug failed." },
  no_tests: { label: "No tests", tone: "neutral", hint: "No test checks this bug yet, or none could run." },
  error: { label: "Couldn't run", tone: "bad", hint: "The tests couldn't run on the developer's machine." },
  fix_applied: { label: "Fix applied", tone: "info", hint: "A change was made in the code, not yet shown to work by the bug's test." },
  fix_verified: { label: "Fix verified", tone: "good", hint: "A change was made and the bug's test passed afterwards." },
  fix_failed: { label: "Fix failed", tone: "bad", hint: "A change was made but tests still fail." },
  fix_rejected: { label: "Fix rejected", tone: "neutral", hint: "The developer turned the proposed change down." },
  no_change: { label: "No change", tone: "neutral", hint: "The run ended without a change." },
  verified: { label: "Verified in code", tone: "good", hint: "The bug's regression test ran and passed." },
  not_verified: { label: "Not verified", tone: "bad", hint: "The bug's tests failed, or didn't include its regression test." },
}

const TONE_CLASS: Record<Tone, string> = {
  good: "border-emerald-500/50 text-emerald-700 dark:text-emerald-400",
  bad: "border-destructive/50 text-destructive",
  warn: "border-amber-500/50 text-amber-700 dark:text-amber-400",
  info: "border-sky-500/50 text-sky-700 dark:text-sky-400",
  neutral: "text-muted-foreground",
}

function OutcomeBadge({ outcome, className, prefix }: { outcome: BugCheckOutcome; className?: string; prefix?: React.ReactNode }) {
  const o = OUTCOME[outcome] ?? { label: outcome, tone: "neutral" as Tone, hint: "" }
  return (
    <Badge variant="outline" className={cn("font-normal", TONE_CLASS[o.tone], className)} title={o.hint}>
      {prefix}
      {o.label}
    </Badge>
  )
}

// The one worth showing in a list: the newest fix or verification, else the
// newest test, else the investigation.
function headline(checks: LatestBugCheck[]): LatestBugCheck | undefined {
  const newest = (kinds: BugCheckKind[]) =>
    checks.filter((c) => kinds.includes(c.kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return newest(["fix", "verify"]) ?? newest(["test", "regression"]) ?? newest(["investigate"])
}

export function BugCodeBadge({ checks }: { checks?: LatestBugCheck[] }) {
  if (!checks?.length) return null
  const top = headline(checks)
  if (!top) return null
  const lines = [...checks]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((c) => `${KIND_LABEL[c.kind]}: ${OUTCOME[c.outcome]?.label ?? c.outcome} · ${timeAgo(c.createdAt)}${c.userName ? ` by ${c.userName}` : ""}`)
  return (
    <span title={`Checked in code (VS Code)\n${lines.join("\n")}`} data-cy="bug-code-badge" className="inline-flex">
      <OutcomeBadge outcome={top.outcome} className="gap-1 px-1.5 py-0 text-[11px]" prefix={<Code2 className="size-3" />} />
    </span>
  )
}

function Report({ check }: { check: BugCheck }) {
  const r = check.report ?? {}
  const a = r.agent ?? null
  const runs = Array.isArray(r.runs) ? r.runs : []
  const changes = Array.isArray(r.changes) ? r.changes : []
  const field = (label: string, value?: string | null) =>
    value ? (
      <div className="space-y-0.5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="whitespace-pre-wrap text-sm">{value}</p>
      </div>
    ) : null
  return (
    <div className="space-y-3 pt-2">
      {Array.isArray(r.warnings) && r.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-400">
          {r.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
      {field("Reproduction", a?.reproductionDetail)}
      {field("Root cause", a?.rootCause)}
      {Array.isArray(a?.files) && a!.files!.length > 0 && (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-muted-foreground">Relevant code</p>
          <ul className="space-y-0.5 text-sm">
            {a!.files!.map((f, i) => (
              <li key={i}>
                <code className="rounded bg-muted px-1 py-0.5 text-xs">
                  {f.path}
                  {f.line ? `:${f.line}` : ""}
                </code>
                {f.why && <span className="text-muted-foreground"> — {f.why}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {field("Test coverage", a?.coverage)}
      {field("Recommended fix", a?.recommendedFix)}
      {a?.needsManual && field("Needs a person", a.manualReason || "Yes")}
      {runs.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Tests run</p>
          {runs.map((run, i) => (
            <div key={i} className="rounded-md border p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="text-xs">
                  {run.runner}
                  {run.path ? ` ${run.path}` : " (whole suite)"}
                  {run.pattern ? ` -t "${run.pattern}"` : ""}
                </code>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {run.started
                    ? `${run.passed} passed · ${run.failed} failed · ${run.skipped} skipped · ${(run.durationMs / 1000).toFixed(1)}s`
                    : `Didn't run${run.error ? `: ${run.error}` : ""}`}
                </span>
              </div>
              {Array.isArray(run.failures) &&
                run.failures.slice(0, 5).map((f, j) => (
                  <div key={j} className="mt-1.5 border-l-2 border-destructive/60 pl-2">
                    <p className="text-xs font-medium">
                      {f.name}
                      {f.file && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          — {f.file}
                          {f.line ? `:${f.line}` : ""}
                        </span>
                      )}
                    </p>
                    <pre className="mt-0.5 max-h-32 overflow-auto whitespace-pre-wrap text-[11px] text-muted-foreground">{f.message}</pre>
                  </div>
                ))}
            </div>
          ))}
        </div>
      )}
      {changes.length > 0 && (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-muted-foreground">Changes</p>
          <ul className="space-y-0.5 text-sm">
            {changes.map((c, i) => (
              <li key={i}>
                <span className={c.applied ? "" : "text-muted-foreground line-through"}>
                  {c.applied ? (c.kind === "create" ? "Created " : "Changed ") : "Rejected "}
                  <code className="rounded bg-muted px-1 py-0.5 text-xs">{c.path}</code>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {[check.repository, check.branch, check.commitHash?.slice(0, 8), check.toolVersion].filter(Boolean).join(" · ")}
      </p>
    </div>
  )
}

function CheckRow({ check }: { check: BugCheck }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="py-2" data-cy="bug-code-check">
      <button type="button" className="flex w-full items-start gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" /> : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{KIND_LABEL[check.kind] ?? check.kind}</span>
            <OutcomeBadge outcome={check.outcome} />
            <span className="text-xs text-muted-foreground">
              {check.user?.name ?? "Someone"} · {timeAgo(check.createdAt)}
            </span>
          </div>
          {check.summary && <p className={cn("text-sm text-muted-foreground", !open && "line-clamp-2")}>{check.summary}</p>}
        </div>
      </button>
      {open && (
        <div className="pl-6">
          <Report check={check} />
        </div>
      )}
    </li>
  )
}

export function BugCodeChecksPanel({ bugId }: { bugId: string }) {
  const { data: checks = [], isLoading, isError } = useBugChecks(bugId)
  const [all, setAll] = useState(false)
  // An older server without the bug runner answers with an error: show nothing.
  if (isLoading || isError) return null

  const latest = new Map<BugCheckKind, BugCheck>()
  for (const c of checks) if (!latest.has(c.kind)) latest.set(c.kind, c)
  const shown = all ? checks : checks.slice(0, 5)

  return (
    <div className="space-y-2 rounded-lg border p-4" data-cy="bug-code-checks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Code2 className="size-4 text-muted-foreground" /> Checked in code
        </h3>
        {latest.size > 0 && (
          <div className="flex flex-wrap gap-1">
            {[...latest.values()].map((c) => (
              <OutcomeBadge key={c.kind} outcome={c.outcome} prefix={`${KIND_LABEL[c.kind]}: `} />
            ))}
          </div>
        )}
      </div>
      {checks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No developer has looked at this bug in the code yet. From the ServiceDesk4u VS Code extension they can investigate it,
          run its tests, write a regression test, fix it and verify the fix, and the results show here.
        </p>
      ) : (
        <>
          <ul className="divide-y">
            {shown.map((c) => (
              <CheckRow key={c.id} check={c} />
            ))}
          </ul>
          {checks.length > shown.length && (
            <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
              Show all {checks.length}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
