// Feature Fit: how worth building a feature request is, from a developer's
// analysis in the ServiceDesk4u VS Code extension against the product's code.
//
//   FeatureFitBadge     the score and verdict, for the request list
//   OpportunityMatrix   every analysed request on a value / ease 2×2, with top picks
//   FeatureFitPanel     the full analysis on the request's page: the score and why,
//                       a twist to make it stand out, the user story, acceptance
//                       criteria, what already exists, the plan, risks, questions
//                       for the requester, related requests and cheaper options
//
// The score is worked out by the server from the agent's ratings and the
// request's real votes and comments — the agent can't just call a feature
// "awesome". Recording an analysis never changes the request.
import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ChevronDown, ChevronRight, Code2, Sparkles, Target } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import { usePersistedState } from "@/hooks/usePersistedState"
import { useFeatureAssessments } from "@/hooks/useFeatureAssessments"
import type {
  FeatureAssessment,
  FitDimension,
  FitQuadrant,
  FitVerdict,
  LatestFeatureAssessment,
} from "@/types/featureAssessment.types"

type Tone = "good" | "info" | "warn" | "neutral" | "bad"

export const VERDICT: Record<FitVerdict, { label: string; tone: Tone; hint: string }> = {
  build_now: { label: "Build it", tone: "good", hint: "High value, and this codebase is ready for it." },
  worth_it: { label: "Worth building", tone: "info", hint: "A good investment, with some cost." },
  maybe_later: { label: "Maybe later", tone: "warn", hint: "Some value, but other work comes first." },
  not_now: { label: "Not now", tone: "neutral", hint: "The cost outweighs the value for now." },
  needs_info: { label: "Needs more detail", tone: "warn", hint: "Too vague to build as written — see the questions." },
}

export const QUADRANT: Record<FitQuadrant, { label: string; tone: Tone; hint: string }> = {
  quick_win: { label: "Quick win", tone: "good", hint: "High value, easy to build." },
  big_bet: { label: "Big bet", tone: "info", hint: "High value, but a big piece of work." },
  fill_in: { label: "Fill-in", tone: "neutral", hint: "Easy, but modest value." },
  money_pit: { label: "Money pit", tone: "bad", hint: "Hard to build for modest value." },
}

const DIMENSIONS: { key: FitDimension; label: string; hint: string }[] = [
  { key: "value", label: "Value", hint: "How much it helps the people using the product" },
  { key: "fit", label: "Product fit", hint: "How well it fits what the product is for" },
  { key: "ease", label: "Ease", hint: "How small the work is in this codebase" },
  { key: "safety", label: "Safety", hint: "How little it can break" },
  { key: "reuse", label: "Reuse", hint: "How much existing code it builds on" },
  { key: "clarity", label: "Clarity", hint: "How clear the request is to build" },
]

const RELATION: Record<string, { label: string; tone: Tone }> = {
  duplicate: { label: "Duplicate", tone: "warn" },
  builds_on: { label: "Builds on", tone: "info" },
  unlocks: { label: "Unlocks", tone: "good" },
  conflicts: { label: "Conflicts with", tone: "bad" },
}

const TONE_BADGE: Record<Tone, string> = {
  good: "border-emerald-500/50 text-emerald-700 dark:text-emerald-400",
  info: "border-sky-500/50 text-sky-700 dark:text-sky-400",
  warn: "border-amber-500/50 text-amber-700 dark:text-amber-400",
  neutral: "text-muted-foreground",
  bad: "border-destructive/50 text-destructive",
}

const scoreTone = (n: number): Tone => (n >= 80 ? "good" : n >= 65 ? "info" : n >= 45 ? "warn" : "neutral")
const STROKE: Record<Tone, string> = {
  good: "stroke-emerald-500",
  info: "stroke-sky-500",
  warn: "stroke-amber-500",
  neutral: "stroke-muted-foreground",
  bad: "stroke-destructive",
}
const FILL: Record<Tone, string> = {
  good: "fill-emerald-500",
  info: "fill-sky-500",
  warn: "fill-amber-500",
  neutral: "fill-muted-foreground",
  bad: "fill-destructive",
}
const BAR: Record<number, string> = {
  1: "w-1/5 bg-destructive",
  2: "w-2/5 bg-amber-500",
  3: "w-3/5 bg-muted-foreground",
  4: "w-4/5 bg-sky-500",
  5: "w-full bg-emerald-500",
}

function ToneBadge({ tone, children, title, className }: { tone: Tone; children: React.ReactNode; title?: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-normal", TONE_BADGE[tone], className)} title={title}>
      {children}
    </Badge>
  )
}

// A ring that fills to the score. pathLength=100 makes the dash the score itself.
export function ScoreRing({ score, size = 40, className }: { score: number; size?: number; className?: string }) {
  const tone = scoreTone(score)
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }} title={`Feature Fit ${score}/100`}>
      <svg viewBox="0 0 40 40" className="size-full" aria-hidden>
        <circle cx="20" cy="20" r="16" className="fill-none stroke-muted" strokeWidth="4" />
        <circle
          cx="20"
          cy="20"
          r="16"
          className={cn("fill-none", STROKE[tone])}
          strokeWidth="4"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${Math.max(0, Math.min(100, score))} 100`}
          transform="rotate(-90 20 20)"
        />
      </svg>
      <span className={cn("absolute inset-0 flex items-center justify-center font-semibold tabular-nums", size >= 56 ? "text-lg" : "text-xs")}>
        {score}
      </span>
    </div>
  )
}

export function FeatureFitBadge({ assessment }: { assessment?: LatestFeatureAssessment }) {
  if (!assessment) return null
  const v = VERDICT[assessment.verdict]
  const q = QUADRANT[assessment.quadrant]
  return (
    <span
      className="inline-flex"
      data-cy="feature-fit-badge"
      title={`Feature Fit ${assessment.score}/100 · ${v?.label} · ${q?.label}\n${assessment.summary}\nAnalysed ${timeAgo(assessment.createdAt)}${assessment.userName ? ` by ${assessment.userName}` : ""} in VS Code`}
    >
      <ToneBadge tone={scoreTone(assessment.score)} className="gap-1 px-1.5 py-0 text-[11px]">
        <Target className="size-3" />
        <span className="tabular-nums">{assessment.score}</span> · {v?.label ?? assessment.verdict}
      </ToneBadge>
    </span>
  )
}

// ── Opportunity matrix ────────────────────────────────────────────────────────

export function OpportunityMatrix({ projectId, latest }: { projectId: string; latest?: Record<string, LatestFeatureAssessment> }) {
  const navigate = useNavigate()
  const [open, setOpen] = usePersistedState(`feature-requests:matrix:${projectId}`, true)
  const points = Object.values(latest ?? {}).filter((a) => a.impact !== null && a.ease !== null)
  if (!points.length) return null

  const W = 520
  const H = 300
  const pad = 32
  const x = (ease: number) => pad + ((ease - 1) / 4) * (W - pad * 2)
  const y = (impact: number) => H - pad - ((impact - 1) / 4) * (H - pad * 2)
  const mid = { x: x(3), y: y(3) }
  const seen: Record<string, number> = {}
  const top = [...points].sort((a, b) => b.score - a.score).slice(0, 5)
  const quickWins = points.filter((p) => p.quadrant === "quick_win").length
  const go = (id: string) => navigate(`/projects/${projectId}/feature-requests/${id}`)

  return (
    <div className="rounded-lg border" data-cy="opportunity-matrix">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-4 py-3 text-left" aria-expanded={open}>
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        <Target className="size-4 text-muted-foreground" />
        <span className="font-semibold">Opportunity matrix</span>
        <span className="text-sm text-muted-foreground">
          {points.length} analysed · {quickWins} quick win{quickWins === 1 ? "" : "s"}
        </span>
      </button>
      {open && (
        <div className="grid gap-4 border-t p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label="Feature requests by value and ease of building">
            <rect x={mid.x} y={pad} width={W - pad - mid.x} height={mid.y - pad} className="fill-emerald-500/10" />
            <rect x={pad} y={pad} width={mid.x - pad} height={mid.y - pad} className="fill-sky-500/10" />
            <rect x={mid.x} y={mid.y} width={W - pad - mid.x} height={H - pad - mid.y} className="fill-muted/60" />
            <rect x={pad} y={mid.y} width={mid.x - pad} height={H - pad - mid.y} className="fill-destructive/5" />
            <line x1={mid.x} y1={pad} x2={mid.x} y2={H - pad} className="stroke-border" strokeDasharray="4 4" />
            <line x1={pad} y1={mid.y} x2={W - pad} y2={mid.y} className="stroke-border" strokeDasharray="4 4" />
            <text x={W - pad - 6} y={pad + 16} textAnchor="end" className="fill-emerald-700 text-[11px] font-semibold dark:fill-emerald-400">Quick wins</text>
            <text x={pad + 6} y={pad + 16} className="fill-sky-700 text-[11px] font-semibold dark:fill-sky-400">Big bets</text>
            <text x={W - pad - 6} y={H - pad - 8} textAnchor="end" className="fill-muted-foreground text-[11px] font-semibold">Fill-ins</text>
            <text x={pad + 6} y={H - pad - 8} className="fill-destructive/80 text-[11px] font-semibold">Money pits</text>
            <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">Easier to build →</text>
            <text x={12} y={H / 2} textAnchor="middle" transform={`rotate(-90 12 ${H / 2})`} className="fill-muted-foreground text-[11px]">More value →</text>
            {points.map((a) => {
              const key = `${a.ease}|${a.impact}`
              const k = (seen[key] = (seen[key] ?? 0) + 1) - 1
              const angle = k * 2.4
              const spread = k ? 9 + k * 2 : 0
              const r = 5 + Math.min(7, Math.log2(1 + a.votes) * 2)
              return (
                <circle
                  key={a.featureRequestId}
                  cx={x(a.ease!) + Math.cos(angle) * spread}
                  cy={y(a.impact!) + Math.sin(angle) * spread}
                  r={r}
                  className={cn(FILL[scoreTone(a.score)], "cursor-pointer stroke-background stroke-2 outline-none hover:stroke-foreground focus-visible:stroke-foreground")}
                  tabIndex={0}
                  role="link"
                  aria-label={`${a.referenceCode}: ${a.title}, fit ${a.score}`}
                  onClick={() => go(a.featureRequestId)}
                  onKeyDown={(e) => e.key === "Enter" && go(a.featureRequestId)}
                >
                  <title>{`${a.referenceCode}: ${a.title}\nFit ${a.score} · ${VERDICT[a.verdict]?.label} · ${a.votes} votes`}</title>
                </circle>
              )
            })}
          </svg>
          <div className="space-y-2">
            <p className="text-sm font-medium">Top picks</p>
            <ol className="space-y-2">
              {top.map((a, i) => (
                <li key={a.featureRequestId} className="flex items-start gap-3">
                  <span className="mt-2 w-4 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                  <ScoreRing score={a.score} size={36} />
                  <div className="min-w-0">
                    <Link to={`/projects/${projectId}/feature-requests/${a.featureRequestId}`} className="text-sm font-medium hover:underline">
                      {a.title}
                    </Link>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{a.summary}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <ToneBadge tone={VERDICT[a.verdict]?.tone ?? "neutral"} className="px-1.5 py-0 text-[11px]">{VERDICT[a.verdict]?.label}</ToneBadge>
                      <ToneBadge tone={QUADRANT[a.quadrant]?.tone ?? "neutral"} className="px-1.5 py-0 text-[11px]">{QUADRANT[a.quadrant]?.label}</ToneBadge>
                      {a.size && <ToneBadge tone="neutral" className="px-1.5 py-0 text-[11px]">{a.size}</ToneBadge>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">Dot size is votes, colour is the Fit score. Analysed by developers in the ServiceDesk4u VS Code extension.</p>
          </div>
        </div>
      )}
    </div>
  )
}

// ── One request ───────────────────────────────────────────────────────────────

function RatingBar({ label, hint, score, reason }: { label: string; hint: string; score: number; reason: string }) {
  const s = Math.max(1, Math.min(5, Math.round(score)))
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium" title={hint}>{label}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{s}/5</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", BAR[s])} />
      </div>
      <p className="text-xs text-muted-foreground">{reason}</p>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  )
}

// Paths are long and unbroken, so they wrap anywhere rather than spill into
// the next column.
const Code = ({ children }: { children: React.ReactNode }) => <code className="break-all rounded bg-muted px-1 py-0.5 text-xs">{children}</code>

function Analysis({ projectId, a }: { projectId: string; a: FeatureAssessment }) {
  const [buildOpen, setBuildOpen] = useState(false)
  const r = a.report.agent
  if (!r) return null
  const fit = a.report.fit
  const signals = a.report.signals
  const v = VERDICT[a.verdict]
  const q = QUADRANT[a.quadrant]
  const demandReason = signals
    ? `${signals.votes} vote${signals.votes === 1 ? "" : "s"}, ${signals.comments} comment${signals.comments === 1 ? "" : "s"}${signals.duplicates ? `, ${signals.duplicates} similar request${signals.duplicates === 1 ? "" : "s"}` : ""}. Worked out from what people did, not by the agent.`
    : "From votes, comments and similar requests."

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-4">
        <ScoreRing score={a.score} size={72} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {v && <ToneBadge tone={v.tone} title={v.hint}>{v.label}</ToneBadge>}
            {q && <ToneBadge tone={q.tone} title={q.hint}>{q.label}</ToneBadge>}
            <ToneBadge tone="neutral" title="Size">{r.size}</ToneBadge>
            {r.estimate && <ToneBadge tone="neutral">⏱ {r.estimate}</ToneBadge>}
          </div>
          <p className="text-base font-semibold leading-snug">{r.headline}</p>
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.summary}</p>
        </div>
      </div>

      {r.wow && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/5 p-3" data-cy="feature-fit-wow">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4 text-sky-600 dark:text-sky-400" /> Make it stand out
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{r.wow}</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Section title="Why this score">
          <div className="space-y-3">
            {DIMENSIONS.map((d) => r.ratings[d.key] && <RatingBar key={d.key} label={d.label} hint={d.hint} score={r.ratings[d.key].score} reason={r.ratings[d.key].reason} />)}
            {fit && <RatingBar label="Demand" hint="From real votes and comments, not the agent" score={fit.demand} reason={demandReason} />}
          </div>
        </Section>
        <div className="space-y-5">
          {r.userStory && (
            <Section title="User story">
              <p className="text-sm italic">{r.userStory}</p>
            </Section>
          )}
          {r.acceptanceCriteria.length > 0 && (
            <Section title="Acceptance criteria">
              <ul className="space-y-1 text-sm">
                {r.acceptanceCriteria.map((c, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-muted-foreground">☐</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {r.openQuestions.length > 0 && (
            <Section title="Questions for the requester">
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {r.openQuestions.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            </Section>
          )}
          {r.related.length > 0 && (
            <Section title="Related requests">
              <ul className="space-y-1.5 text-sm">
                {r.related.map((x, i) => (
                  <li key={i}>
                    <ToneBadge tone={RELATION[x.relation]?.tone ?? "neutral"} className="mr-1.5 px-1.5 py-0 text-[11px]">{RELATION[x.relation]?.label ?? x.relation}</ToneBadge>
                    <Link to={`/projects/${projectId}/feature-requests/ref/${x.code}`} className="font-mono text-xs hover:underline">{x.code}</Link>
                    {x.why && <span className="text-muted-foreground"> — {x.why}</span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>

      {(r.existingSupport.length > 0 || r.plan.length > 0 || r.files.length > 0 || r.risks.length > 0 || r.alternatives.length > 0) && (
        <div className="rounded-lg border">
          <button type="button" onClick={() => setBuildOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium" aria-expanded={buildOpen}>
            {buildOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            How to build it
            <span className="font-normal text-muted-foreground">
              {r.plan.length} step{r.plan.length === 1 ? "" : "s"} · {r.files.length} file{r.files.length === 1 ? "" : "s"} · {r.existingSupport.length} existing piece{r.existingSupport.length === 1 ? "" : "s"} to reuse
            </span>
          </button>
          {buildOpen && (
            <div className="grid gap-5 border-t p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              {r.existingSupport.length > 0 && (
                <Section title="Already in the code">
                  <ul className="space-y-1 text-sm">
                    {r.existingSupport.map((s, i) => (
                      <li key={i}>
                        <Code>{s.path}{s.line ? `:${s.line}` : ""}</Code>
                        {s.what && <span className="text-muted-foreground"> — {s.what}</span>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {r.plan.length > 0 && (
                <Section title="Plan">
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                    {r.plan.map((p, i) => (
                      <li key={i}>
                        {p.step}
                        {p.files.length > 0 && <div className="mt-0.5 flex flex-wrap gap-1">{p.files.map((f) => <Code key={f}>{f}</Code>)}</div>}
                      </li>
                    ))}
                  </ol>
                </Section>
              )}
              {r.files.length > 0 && (
                <Section title="Files">
                  <ul className="space-y-1 text-sm">
                    {r.files.map((f, i) => (
                      <li key={i}>
                        <ToneBadge tone={f.change === "new" ? "good" : "info"} className="mr-1.5 px-1.5 py-0 text-[11px]">{f.change === "new" ? "New" : "Change"}</ToneBadge>
                        <Code>{f.path}</Code>
                        {f.why && <span className="text-muted-foreground"> — {f.why}</span>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {r.risks.length > 0 && (
                <Section title="Risks">
                  <ul className="list-disc space-y-1 pl-5 text-sm">{r.risks.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </Section>
              )}
              {r.alternatives.length > 0 && (
                <Section title="Cheaper ways to get most of it">
                  <ul className="list-disc space-y-1 pl-5 text-sm">{r.alternatives.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </Section>
              )}
            </div>
          )}
        </div>
      )}

      {Array.isArray(a.report.warnings) && a.report.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-400">
          {a.report.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Analysed {timeAgo(a.createdAt)} by {a.user?.name ?? "a developer"} in VS Code
        {[a.repository, a.branch, a.commitHash?.slice(0, 8)].filter(Boolean).length ? ` · ${[a.repository, a.branch, a.commitHash?.slice(0, 8)].filter(Boolean).join(" · ")}` : ""}
        {a.report.filesRead?.length ? ` · ${a.report.filesRead.length} files read` : ""}
      </p>
    </div>
  )
}

export function FeatureFitPanel({ projectId, featureRequestId }: { projectId: string; featureRequestId: string }) {
  const { data: rows = [], isLoading, isError } = useFeatureAssessments(featureRequestId)
  const [showAll, setShowAll] = useState(false)
  // An older server without Feature Fit answers with an error: show nothing.
  if (isLoading || isError) return null
  const [latest, ...earlier] = rows
  const trend = rows.length > 1 ? rows.slice(0, 8).reverse().map((r) => r.score) : []

  return (
    <div className="space-y-4 rounded-lg border p-4" data-cy="feature-fit">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Target className="size-4 text-muted-foreground" /> Feature Fit
        </h3>
        {trend.length > 1 && (
          <span className="text-xs text-muted-foreground" title="Score of each analysis, oldest first">
            Score history: <span className="tabular-nums">{trend.join(" → ")}</span>
          </span>
        )}
      </div>
      {!latest ? (
        <p className="flex gap-2 text-sm text-muted-foreground">
          <Code2 className="mt-0.5 size-4 shrink-0" />
          <span>
            Not analysed yet. From the ServiceDesk4u VS Code extension, a developer can rate this request against the actual code — value,
            fit, ease, safety, reuse and clarity, with real votes as demand — and get a plan to build it. The result shows here.
          </span>
        </p>
      ) : (
        <>
          <Analysis projectId={projectId} a={latest} />
          {earlier.length > 0 && (
            <div className="space-y-1 border-t pt-3">
              <p className="text-xs font-medium text-muted-foreground">Earlier analyses</p>
              <ul className="space-y-1">
                {(showAll ? earlier : earlier.slice(0, 3)).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <ToneBadge tone={scoreTone(r.score)} className="px-1.5 py-0 tabular-nums">{r.score}</ToneBadge>
                    <span>{VERDICT[r.verdict]?.label}</span>
                    <span className="text-xs text-muted-foreground">{timeAgo(r.createdAt)}{r.user ? ` · ${r.user.name}` : ""}</span>
                  </li>
                ))}
              </ul>
              {earlier.length > 3 && !showAll && (
                <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
                  Show all {earlier.length}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
