// components/browserLog/ExplainFailure.tsx — "Explain this failure" in the
// request inspector. The AI reads the request (what was sent, the answer), the
// console errors after it, the requests around it and the tester's steps, and
// says what most likely went wrong, which side to fix, where to look, how to
// confirm it and a test that would catch it. The developer can copy it, or post
// it to the bug as a comment. Nothing is saved unless they do.
import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Copy, Loader2, MessageSquarePlus, RefreshCw, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAddBugComment } from "@/hooks/useBugComments"
import { useAiStatus, useExplainFailure } from "@/hooks/useAi"
import { explainContext, isFailed, splitUrl, type LogRequest } from "@/lib/browserLog"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import type { FailureExplanation, FailureSide } from "@/types/ai.types"
import { copyText } from "./actions"
import { useInspector } from "./inspectorContext"

// Kept while the page is open, so switching between requests doesn't lose an answer.
const answers = new WeakMap<LogRequest, FailureExplanation>()

const SIDE: Record<FailureSide, { label: string; tone: string }> = {
  frontend: { label: "Fix in the page's code", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  backend: { label: "Fix on the server", tone: "bg-violet-500/15 text-violet-700 dark:text-violet-400" },
  both: { label: "Fix on both sides", tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  network: { label: "Network or setup", tone: "bg-slate-500/15 text-slate-700 dark:text-slate-300" },
  unclear: { label: "Side unclear", tone: "bg-muted text-muted-foreground" },
}

function explanationText(e: FailureExplanation, r: LogRequest, markdown: boolean): string {
  const h = (title: string) => (markdown ? `**${title}**` : `${title}:`)
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n")
  const parts = [
    markdown
      ? `### AI explanation: \`${r.method} ${splitUrl(r.url).path}\` → ${r.status || "no answer"}`
      : `AI explanation of ${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"}`,
    e.summary,
    `${SIDE[e.side].label} · ${e.confidence} confidence`,
    e.likelyCause && `${h("Likely cause")}\n${e.likelyCause}`,
    e.evidence.length ? `${h("Evidence")}\n${list(e.evidence)}` : "",
    e.whereToLook.length ? `${h("Where to look")}\n${list(e.whereToLook)}` : "",
    e.suggestedFix && `${h("Suggested fix")}\n${e.suggestedFix}`,
    e.howToConfirm.length ? `${h("How to confirm")}\n${list(e.howToConfirm)}` : "",
    e.regressionTest && `${h("Test to add")}\n${e.regressionTest}`,
  ]
  return parts.filter(Boolean).join("\n\n")
}

export function ExplainFailure({ r }: { r: LogRequest }) {
  const { projectId, bugId, ticket, log } = useInspector()
  const status = useAiStatus("failure_explain", Boolean(projectId))
  const explain = useExplainFailure()
  const comment = useAddBugComment(bugId ?? "")
  const [answer, setAnswer] = useState<FailureExplanation | undefined>(() => answers.get(r))
  const [error, setError] = useState("")
  const [posted, setPosted] = useState(false)

  if (!projectId || !log) return null
  const failed = isFailed(r)
  const unavailable = status.data && !status.data.available

  const run = () => {
    setError("")
    setPosted(false)
    explain.mutate(
      {
        projectId,
        request: {
          method: r.method,
          url: r.url,
          status: r.status,
          ms: r.ms,
          ...(r.error ? { error: r.error.slice(0, 300) } : {}),
          ...(r.request ? { sent: r.request.slice(0, 4000), sentCut: r.requestCut } : {}),
          ...(r.response ? { answer: r.response.slice(0, 4000), answerCut: r.responseCut } : {}),
        },
        ...explainContext(log, r),
        ...(ticket ? { ticket: { title: ticket.title?.slice(0, 200), description: ticket.description?.slice(0, 3000) } } : {}),
        ...(log.page ? { page: log.page.slice(0, 500) } : {}),
        ...(log.browser ? { browser: log.browser.slice(0, 255) } : {}),
      },
      {
        onSuccess: (data) => {
          answers.set(r, data)
          setAnswer(data)
        },
        onError: (e) => setError(e instanceof ApiError || e instanceof Error ? e.message : "The AI couldn't answer. Try again."),
      }
    )
  }

  if (!answer) {
    return (
      <div className={cn("flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2", failed && "border-primary/40 bg-primary/5")}>
        <Button
          type="button"
          size="sm"
          variant={failed ? "default" : "outline"}
          className="h-7 px-2.5 text-xs"
          disabled={explain.isPending || unavailable}
          onClick={run}
          data-cy="explain-failure"
        >
          {explain.isPending ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Sparkles className="mr-1 size-3.5" />}
          {explain.isPending ? "Reading the log…" : failed ? "Explain this failure" : "Ask AI about this request"}
        </Button>
        <span className="min-w-0 flex-1 text-[11px] text-muted-foreground">
          {unavailable
            ? "AI isn't set up for you. An admin can add a key in Settings → AI."
            : "The likely cause, which side to fix, where to look and how to check, from this request and what happened around it."}
        </span>
        {error && <p className="w-full text-xs text-destructive">{error}</p>}
      </div>
    )
  }

  const side = SIDE[answer.side]
  return (
    <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs" data-cy="failure-explanation">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="size-4 text-primary" />
        <span className="font-semibold">AI explanation</span>
        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", side.tone)}>{side.label}</span>
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[11px] font-medium",
            answer.confidence === "high" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : answer.confidence === "medium" ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-muted text-muted-foreground"
          )}
        >
          {answer.confidence} confidence
        </span>
        <div className="ml-auto flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => copyText(explanationText(answer, r, true), "Explanation")}>
            <Copy className="mr-1 size-3.5" /> Copy
          </Button>
          {bugId && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={comment.isPending || posted}
              onClick={() =>
                comment.mutate(
                  { body: explanationText(answer, r, false) },
                  {
                    onSuccess: () => {
                      setPosted(true)
                      toast.success("Posted to the bug's comments")
                    },
                    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't post the comment"),
                  }
                )
              }
              data-cy="post-explanation"
            >
              <MessageSquarePlus className="mr-1 size-3.5" /> {posted ? "Posted" : "Post to the bug"}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={explain.isPending} onClick={run} title="Ask again">
            {explain.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
        </div>
      </div>

      <p className="text-sm font-medium">{answer.summary}</p>
      {answer.likelyCause && <Part title="Likely cause">{answer.likelyCause}</Part>}
      {answer.evidence.length > 0 && <Part title="Evidence from the log" items={answer.evidence} />}
      {answer.whereToLook.length > 0 && <Part title="Where to look" items={answer.whereToLook} mono />}
      {answer.suggestedFix && <Part title="Suggested fix">{answer.suggestedFix}</Part>}
      {answer.howToConfirm.length > 0 && <Part title="How to confirm" items={answer.howToConfirm} />}
      {answer.regressionTest && <Part title="Test to add">{answer.regressionTest}</Part>}
      {error && <p className="text-destructive">{error}</p>}
      <p className="text-[10px] text-muted-foreground">
        Written by {answer.model} from the browser log only; it hasn't seen your code. Check before acting on it.
      </p>
    </div>
  )
}

function Part({ title, children, items, mono }: { title: string; children?: ReactNode; items?: string[]; mono?: boolean }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</p>
      {items ? (
        <ul className="space-y-1">
          {items.map((item, i) => (
            <li key={i} className="flex gap-1.5">
              <span className="text-primary">•</span>
              <span className={cn("min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]", mono && "font-mono text-[11px]")}>
                <Code text={item} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
          <Code text={String(children)} />
        </p>
      )}
    </div>
  )
}

// `code` in the AI's text shows as code.
function Code({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`\n]+`)/g).map((part, i) =>
        /^`[^`]+`$/.test(part) ? (
          <code key={i} className="rounded bg-muted px-1 font-mono text-[11px]">
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        )
      )}
    </>
  )
}
