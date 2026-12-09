// components/browserLog/ClickEffects.tsx — what a click did (FR-20261208-417,
// the User Interaction Recorder): a badge on the step ("No effect", "Failed ·
// 500", "1 request · UI updated") and, when the step is opened, the answers:
// whether a listener ran, the requests it sent (each opens), whether the app's
// state and the page changed. Worked out by clickOutcome from what the
// extension saw after the click and the log around it.
import { Ban, CheckCircle2, Circle, XCircle } from "lucide-react"
import { outcomeBadge, type ClickOutcome, type LogRequest } from "@/lib/browserLog"
import { cn } from "@/lib/utils"

const BADGE: Record<NonNullable<ClickOutcome["verdict"]>, string> = {
  "no-effect": "bg-destructive/10 text-destructive",
  failed: "bg-destructive/10 text-destructive",
  error: "bg-destructive/10 text-destructive",
  worked: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
}

export function EffectBadge({ outcome, className }: { outcome: ClickOutcome; className?: string }) {
  if (!outcome.verdict) return null
  return (
    <span
      className={cn("ml-1.5 inline-flex items-center gap-1 rounded-full px-1.5 align-[1px] text-[10px] leading-4 font-semibold whitespace-nowrap", BADGE[outcome.verdict], className)}
      title={outcome.facts.map((f) => f.text).join("\n")}
      data-cy="click-effect"
      data-verdict={outcome.verdict}
    >
      {outcome.verdict === "no-effect" && <Ban className="size-2.5" aria-hidden />}
      {outcomeBadge(outcome)}
    </span>
  )
}

export function EffectFacts({ outcome, onShow }: { outcome: ClickOutcome; onShow?: (r: LogRequest) => void }) {
  if (!outcome.facts.length) return null
  return (
    <ul className="space-y-0.5 text-[11px]" data-cy="click-effect-facts">
      {outcome.facts.map((f, i) => {
        const Icon = f.tone === "good" ? CheckCircle2 : f.tone === "bad" ? XCircle : Circle
        const r = f.request
        return (
          <li key={i} className={cn("flex items-start gap-1.5", f.tone === "bad" ? "text-destructive" : f.tone === "good" ? "text-foreground" : "text-muted-foreground")}>
            <Icon className={cn("mt-0.5 size-3 shrink-0", f.tone === "good" && "text-emerald-600 dark:text-emerald-400")} aria-hidden />
            {r && onShow ? (
              <button type="button" className="min-w-0 text-left font-mono break-all hover:underline" onClick={() => onShow(r)} title="Show what it sent and got back" data-cy="click-effect-request">
                {f.text}
              </button>
            ) : (
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">{f.text}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
