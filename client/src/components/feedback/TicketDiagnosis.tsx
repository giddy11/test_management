// Code diagnosis of a customer ticket: what it really is, from a developer's
// run of the ticket agent in the ServiceDesk4u VS Code extension against the
// product's code.
//
//   TicketDiagnosisBadge   what the ticket is, for the ticket list
//   TicketDiagnosisPanel   the latest diagnosis in the ticket's manage dialog:
//                          the drafted reply (with "Use as note"), questions to
//                          ask, a workaround, the known bug or feature request it
//                          matches, the suggested next step, and what the code shows
//
// Recording a diagnosis never changes the ticket or emails anyone; the reply
// only goes out when someone saves it here (or in VS Code) themselves.
import { useState } from "react"
import { Link } from "react-router-dom"
import { ChevronDown, ChevronRight, Code2, Stethoscope } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import { useTicketDiagnoses } from "@/hooks/useTicketDiagnoses"
import type {
  LatestTicketDiagnosis,
  TicketConfidence,
  TicketDiagnosis,
  TicketDiagnosisKind,
  TicketNextStep,
} from "@/types/ticketDiagnosis.types"

type Tone = "good" | "info" | "warn" | "neutral" | "bad"

export const DIAGNOSIS: Record<TicketDiagnosisKind, { label: string; tone: Tone; hint: string }> = {
  bug: { label: "Bug", tone: "bad", hint: "The code doesn't do what it should." },
  works_as_designed: { label: "Works as designed", tone: "good", hint: "The product does this on purpose; the customer needs it explained." },
  configuration: { label: "Setup or data", tone: "info", hint: "A setting, permission or the customer's data, not the code." },
  feature_gap: { label: "Missing feature", tone: "warn", hint: "The customer wants something the product doesn't do yet." },
  needs_info: { label: "Needs info", tone: "neutral", hint: "Not enough to go on; ask the customer." },
}

const CONFIDENCE: Record<TicketConfidence, string> = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" }

const NEXT_STEP: Record<TicketNextStep, string> = {
  create_bug: "File a bug for the team",
  link_existing: "Link it to the known ticket",
  create_feature_request: "File a feature request",
  reply: "Reply to the customer",
  ask_customer: "Ask the customer for details",
}

const TONE_BADGE: Record<Tone, string> = {
  good: "border-emerald-500/50 text-emerald-700 dark:text-emerald-400",
  info: "border-sky-500/50 text-sky-700 dark:text-sky-400",
  warn: "border-amber-500/50 text-amber-700 dark:text-amber-400",
  neutral: "text-muted-foreground",
  bad: "border-destructive/50 text-destructive",
}

const FIXED = new Set(["Fixed", "Verified", "Closed"])

// What the customer is told once the bug behind their ticket is fixed (the
// same wording the VS Code extension offers). It goes into the note to edit.
export function fixedReply(title: string): string {
  const t = title.replace(/s+/g, " ").trim().slice(0, 120)
  return `Thank you for reporting this. Good news: the problem you reported ("${t}") has been fixed. Please try again, and let us know if anything still isn't working.`
}

function ToneBadge({ tone, children, title, className }: { tone: Tone; children: React.ReactNode; title?: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-normal", TONE_BADGE[tone], className)} title={title}>
      {children}
    </Badge>
  )
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="break-all rounded bg-muted px-1 py-0.5 text-xs">{children}</code>

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  )
}

const ticketPath = (projectId: string, t: { type: "bug" | "feature_request"; id: string }) =>
  `/projects/${projectId}/${t.type === "bug" ? "bugs" : "feature-requests"}/${t.id}`

export function TicketDiagnosisBadge({ diagnosis }: { diagnosis?: LatestTicketDiagnosis }) {
  if (!diagnosis) return null
  const d = DIAGNOSIS[diagnosis.diagnosis]
  return (
    <span
      className="inline-flex"
      data-cy="ticket-diagnosis-badge"
      title={`${d?.label ?? diagnosis.diagnosis} · ${CONFIDENCE[diagnosis.confidence] ?? diagnosis.confidence}\n${diagnosis.summary}${diagnosis.match ? `\nMatches ${diagnosis.match.referenceCode}` : ""}\nDiagnosed ${timeAgo(diagnosis.createdAt)}${diagnosis.userName ? ` by ${diagnosis.userName}` : ""} in VS Code`}
    >
      <ToneBadge tone={d?.tone ?? "neutral"} className="gap-1 px-1.5 py-0 text-[10px]">
        <Stethoscope className="size-3" />
        {d?.label ?? diagnosis.diagnosis}
        {diagnosis.match && <span className="font-mono">· {diagnosis.match.referenceCode}</span>}
      </ToneBadge>
    </span>
  )
}

function Diagnosis({
  projectId,
  ticketTitle,
  d,
  onUseReply,
  onNavigate,
}: {
  projectId: string
  ticketTitle?: string
  d: TicketDiagnosis
  onUseReply?: (text: string) => void
  onNavigate?: () => void
}) {
  const [codeOpen, setCodeOpen] = useState(false)
  const r = d.report.agent
  if (!r) return null
  const meta = DIAGNOSIS[d.diagnosis]
  const matched = d.report.matched ?? []
  const fixed = matched.find((m) => m.type === "bug" && FIXED.has(m.status))

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          {meta && <ToneBadge tone={meta.tone} title={meta.hint}>{meta.label}</ToneBadge>}
          <ToneBadge tone="neutral">{CONFIDENCE[d.confidence] ?? d.confidence}</ToneBadge>
        </div>
        <p className="font-semibold leading-snug">{r.headline}</p>
        <p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.summary}</p>
      </div>

      {fixed && (
        <div className="space-y-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-sm" data-cy="ticket-diagnosis-fixed">
          <p>
            The matching bug{" "}
            <Link to={ticketPath(projectId, fixed)} onClick={onNavigate} className="font-mono text-xs hover:underline">{fixed.referenceCode}</Link>{" "}
            is {fixed.status.toLowerCase()}, so this customer can be told it's fixed.
          </p>
          {onUseReply && ticketTitle && (
            <Button type="button" size="sm" variant="outline" onClick={() => onUseReply(fixedReply(ticketTitle))} data-cy="ticket-diagnosis-use-fixed">
              Use the "it's fixed" reply
            </Button>
          )}
        </div>
      )}

      <div className="space-y-2 rounded-md border border-sky-500/40 bg-sky-500/5 p-3" data-cy="ticket-diagnosis-reply">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">Suggested reply to the customer</p>
          {onUseReply && (
            <Button type="button" size="sm" variant="outline" onClick={() => onUseReply(r.customerReply)} data-cy="ticket-diagnosis-use-reply">
              Use as note
            </Button>
          )}
        </div>
        <p className="whitespace-pre-wrap break-words text-sm">{r.customerReply}</p>
        <p className="text-xs text-muted-foreground">Drafted by the agent: check it before it's sent. Nothing goes to the customer until you save.</p>
      </div>

      {r.missingInfo.length > 0 && (
        <Section title="Questions to ask">
          <ul className="list-disc space-y-0.5 pl-5 text-sm">{r.missingInfo.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </Section>
      )}
      {r.workaround && (
        <Section title="Workaround for now">
          <p className="whitespace-pre-wrap text-sm">{r.workaround}</p>
        </Section>
      )}
      {matched.length > 0 && (
        <Section title="Known tickets it matches">
          <ul className="space-y-1 text-sm">
            {matched.map((m) => {
              const why = r.matches.find((x) => x.code.toUpperCase() === m.referenceCode.toUpperCase())?.why
              return (
                <li key={m.id} className="min-w-0">
                  <Link to={ticketPath(projectId, m)} onClick={onNavigate} className="font-mono text-xs hover:underline">{m.referenceCode}</Link>{" "}
                  <span>{m.title}</span>{" "}
                  <ToneBadge tone={FIXED.has(m.status) ? "good" : "neutral"} className="px-1.5 py-0 text-[10px]">{m.status}</ToneBadge>
                  {why && <span className="text-muted-foreground"> — {why}</span>}
                </li>
              )
            })}
          </ul>
        </Section>
      )}
      <Section title="Suggested next step">
        <p className="text-sm">
          {NEXT_STEP[d.nextStep] ?? d.nextStep}
          {d.nextStep === "create_bug" && r.bugDraft && <span className="text-muted-foreground"> — “{r.bugDraft.title}” ({r.bugDraft.severity}, {r.bugDraft.priority})</span>}
          {d.nextStep === "create_feature_request" && r.featureDraft && <span className="text-muted-foreground"> — “{r.featureDraft.title}”</span>}
        </p>
        {(d.nextStep === "create_bug" || d.nextStep === "create_feature_request" || d.nextStep === "link_existing") && (
          <p className="text-xs text-muted-foreground">The drafted ticket can be filed and linked in one click from the VS Code extension.</p>
        )}
      </Section>

      {(r.cause || r.evidence.length > 0) && (
        <div className="rounded-md border">
          <button type="button" onClick={() => setCodeOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium" aria-expanded={codeOpen}>
            {codeOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            What the code shows
            <span className="font-normal text-muted-foreground">{r.evidence.length} place{r.evidence.length === 1 ? "" : "s"}</span>
          </button>
          {codeOpen && (
            <div className="space-y-2 border-t p-3">
              {r.cause && <p className="whitespace-pre-wrap text-sm">{r.cause}</p>}
              {r.evidence.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {r.evidence.map((e, i) => (
                    <li key={i}>
                      <Code>{e.path}{e.line ? `:${e.line}` : ""}</Code>
                      {e.what && <span className="text-muted-foreground"> — {e.what}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {Array.isArray(d.report.warnings) && d.report.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-400">
          {d.report.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Diagnosed {timeAgo(d.createdAt)} by {d.user?.name ?? "a developer"} in VS Code
        {[d.repository, d.branch, d.commitHash?.slice(0, 8)].filter(Boolean).length ? ` · ${[d.repository, d.branch, d.commitHash?.slice(0, 8)].filter(Boolean).join(" · ")}` : ""}
        {d.report.filesRead?.length ? ` · ${d.report.filesRead.length} files read` : ""}
      </p>
    </div>
  )
}

export function TicketDiagnosisPanel({
  projectId,
  feedbackId,
  ticketTitle,
  onUseReply,
  onNavigate,
}: {
  projectId: string
  feedbackId: string
  ticketTitle?: string
  onUseReply?: (text: string) => void
  onNavigate?: () => void
}) {
  const { data: rows = [], isLoading, isError } = useTicketDiagnoses(feedbackId)
  const [open, setOpen] = useState(true)
  // An older server without code diagnosis answers with an error: show nothing.
  if (isLoading || isError) return null
  const [latest, ...earlier] = rows

  if (!latest) {
    return (
      <p className="flex gap-2 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground" data-cy="ticket-diagnosis-empty">
        <Code2 className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Not diagnosed yet. From the ServiceDesk4u VS Code extension, a developer can check this ticket against the code — bug, works as
          designed, setup, or a missing feature — and get a reply drafted for the customer.
        </span>
      </p>
    )
  }

  return (
    <div className="min-w-0 rounded-md border" data-cy="ticket-diagnosis">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-left" aria-expanded={open}>
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        <Stethoscope className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">Code diagnosis</span>
        {!open && DIAGNOSIS[latest.diagnosis] && (
          <ToneBadge tone={DIAGNOSIS[latest.diagnosis].tone} className="px-1.5 py-0 text-[10px]">{DIAGNOSIS[latest.diagnosis].label}</ToneBadge>
        )}
      </button>
      {open && (
        <div className="space-y-3 border-t p-3">
          <Diagnosis projectId={projectId} ticketTitle={ticketTitle} d={latest} onUseReply={onUseReply} onNavigate={onNavigate} />
          {earlier.length > 0 && (
            <div className="space-y-1 border-t pt-2">
              <p className="text-xs font-medium text-muted-foreground">Earlier diagnoses</p>
              <ul className="space-y-0.5">
                {earlier.slice(0, 5).map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <ToneBadge tone={DIAGNOSIS[e.diagnosis]?.tone ?? "neutral"} className="px-1.5 py-0 text-[10px]">{DIAGNOSIS[e.diagnosis]?.label ?? e.diagnosis}</ToneBadge>
                    <span className="min-w-0 truncate">{e.summary}</span>
                    <span className="text-muted-foreground">{timeAgo(e.createdAt)}{e.user ? ` · ${e.user.name}` : ""}</span>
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
