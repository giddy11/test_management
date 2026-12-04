import { useState } from "react"
import { Ban, CheckCircle2, AlertTriangle, Code2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { useSetGuideCheck } from "@/hooks/useTestGuides"
import type { GuideCheck, GuideCheckMark, GuidePersona } from "@/types/testGuide.types"

interface Props {
  guideId: string
  check: GuideCheck
  persona?: GuidePersona
  mark?: GuideCheckMark
  canTick: boolean
  showSource: boolean
}

// One tickable unit of a guide ("1.2 Admin and co-owner"): who to log in as,
// the numbered steps with what should happen, and the tester's Done / Issue.
export function GuideCheckCard({ guideId, check, persona, mark, canTick, showSource }: Props) {
  const setCheck = useSetGuideCheck(guideId)
  const [reporting, setReporting] = useState(false)
  const [note, setNote] = useState(mark?.note ?? "")

  const save = (status: "done" | "issue" | null, n?: string) =>
    setCheck.mutate(
      { checkId: check.id, status, note: n ?? null },
      {
        onSuccess: () => {
          setReporting(false)
          if (status === "issue") toast.success("Issue noted on this step")
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
      }
    )

  const isDone = mark?.status === "done"
  const hasIssue = mark?.status === "issue"

  return (
    <div
      id={`check-${check.id}`}
      className={cn(
        "rounded-lg border p-4",
        isDone && "border-emerald-500/40 bg-emerald-500/5",
        hasIssue && "border-destructive/40 bg-destructive/5"
      )}
      data-cy="guide-check"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="font-semibold">{check.title}</h4>
        {persona && (
          <Badge variant="outline" className="font-normal">
            Log in as {persona.name}
          </Badge>
        )}
      </div>
      {check.context && <p className="mt-1 text-sm text-muted-foreground">{check.context}</p>}

      <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
        {check.items.map((item, i) => (
          <li key={i} className="pl-1">
            <span>{item.action}</span>
            {item.expected && (
              <span
                className={cn(
                  "mt-0.5 flex items-start gap-1.5",
                  item.kind === "blocked" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {item.kind === "blocked" ? (
                  <Ban className="mt-0.5 size-4 shrink-0" aria-label="The app should stop you" />
                ) : (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-label="This should work" />
                )}
                <span>{item.expected}</span>
              </span>
            )}
            {showSource && item.sourceRef && (
              <span className="mt-0.5 flex items-center gap-1 font-mono text-xs text-muted-foreground">
                <Code2 className="size-3" /> {item.sourceRef}
              </span>
            )}
          </li>
        ))}
      </ol>
      {showSource && check.sourceRefs && check.sourceRefs.length > 0 && (
        <p className="mt-2 font-mono text-xs text-muted-foreground">{check.sourceRefs.join(" · ")}</p>
      )}

      {hasIssue && !reporting && (
        <div className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span className="flex-1">{mark?.note}</span>
        </div>
      )}

      {canTick && (
        <div className="mt-3 border-t pt-3">
          {reporting ? (
            <div className="space-y-2">
              <Textarea
                value={note}
                maxLength={2000}
                rows={3}
                placeholder="Which step, which account, which record, and what happened"
                onChange={(e) => setNote(e.target.value)}
                data-cy="guide-issue-note"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setReporting(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={!note.trim() || setCheck.isPending}
                  onClick={() => save("issue", note.trim())}
                  data-cy="guide-issue-save"
                >
                  Save issue
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={isDone}
                  disabled={setCheck.isPending}
                  onCheckedChange={(v) => save(v ? "done" : null)}
                  data-cy="guide-done"
                />
                Done
              </label>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setNote(mark?.note ?? "")
                  setReporting(true)
                }}
                data-cy="guide-report-issue"
              >
                <AlertTriangle className="mr-1 size-4" /> {hasIssue ? "Edit issue" : "Report issue"}
              </Button>
              {hasIssue && (
                <Button size="sm" variant="ghost" onClick={() => save(null)} disabled={setCheck.isPending}>
                  Clear
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
