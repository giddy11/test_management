import { useRef, useState } from "react"
import { Link } from "react-router-dom"
import { Ban, Bug as BugIcon, CheckCircle2, AlertTriangle, Code2, ImagePlus, Lightbulb, RotateCcw, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { useLinkGuideCheck, useSetGuideCheck } from "@/hooks/useTestGuides"
import { useBug } from "@/hooks/useBugs"
import { useFeatureRequest } from "@/hooks/useFeatureRequests"
import { BugFormDialog } from "@/components/bugs/BugFormDialog"
import { FeatureRequestFormDialog } from "@/components/featureRequests/FeatureRequestFormDialog"
import { BugStatusBadge, FeatureRequestStatusBadge } from "@/components/shared/StatusBadge"
import type { BugForm, FeatureRequestForm } from "@/lib/testMgmtValidation"
import type { GuideCheck, GuideCheckMark, GuidePersona } from "@/types/testGuide.types"
import type { BugStatus } from "@/lib/enums"
import { pastedImages } from "@/lib/screenshots"

export const RETEST_STATUSES: BugStatus[] = ["Fixed", "Verified", "Closed"]

interface Props {
  guideId: string
  guideTitle: string
  projectId: string
  check: GuideCheck
  persona?: GuidePersona
  mark?: GuideCheckMark
  canTick: boolean
  showSource: boolean
  // The code this step points at changed since the guide was written.
  outdated?: boolean
}

// One tickable unit of a guide ("1.2 Admin and co-owner"): who to log in as,
// the numbered steps with what should happen, and the tester's Done / Issue.
export function GuideCheckCard({ guideId, guideTitle, projectId, check, persona, mark, canTick, showSource, outdated }: Props) {
  const setCheck = useSetGuideCheck(guideId)
  const link = useLinkGuideCheck(guideId)
  const [filing, setFiling] = useState<"bug" | "feature" | null>(null)
  // Screenshots taken while reporting: kept here until a bug is filed, where
  // they're attached and read by the AI assistant.
  const [shots, setShots] = useState<File[]>([])
  const shotInput = useRef<HTMLInputElement>(null)
  const addShots = (files: File[]) => setShots((s) => [...s, ...files.filter((f) => f.type.startsWith("image/"))].slice(0, 4))
  const [reporting, setReporting] = useState(false)
  const [note, setNote] = useState(mark?.note ?? "")

  const save = (status: "done" | "issue" | null, n?: string, then?: "file-bug") =>
    setCheck.mutate(
      { checkId: check.id, status, note: n ?? null },
      {
        onSuccess: () => {
          setReporting(false)
          if (status === "issue" && then === "file-bug") setFiling("bug")
          else if (status === "issue") toast.success("Issue noted on this step")
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
      }
    )

  const isDone = mark?.status === "done"
  const hasIssue = mark?.status === "issue"
  // The bug filed from this issue has been fixed: time to retest.
  const { data: linkedBug } = useBug(mark?.bugId ?? "")
  const needsRetest = hasIssue && Boolean(linkedBug && RETEST_STATUSES.includes(linkedBug.status))

  // What the tester already wrote, plus the guide's own steps, so filing a bug
  // is a review-and-submit, not a retype.
  // What was just saved (the mark refetches a moment later) or the stored note.
  const issueText = note.trim() || mark?.note || ""
  const where = `Found while following the testing guide "${guideTitle}", step ${check.id} (${check.title}).`
  const asPersona = persona ? ` Signed in as ${persona.name}${persona.login ? ` (${persona.login})` : ""}.` : ""
  const bugInitial: Partial<BugForm> = {
    title: `${check.title}: ${(issueText).split(/[.\n]/)[0].slice(0, 120)}`.slice(0, 200),
    description: `${issueText}\n\n${where}${asPersona}\n${window.location.href}`.slice(0, 3000),
    stepsToReproduceText: check.items.map((i, n) => `${n + 1}. ${i.action}`.slice(0, 500)).join("\n"),
    expectedBehavior: check.items
      .filter((i) => i.expected)
      .map((i) => i.expected)
      .join(" ")
      .slice(0, 2000),
    actualBehavior: (issueText).slice(0, 2000),
  }
  const featureInitial: Partial<FeatureRequestForm> = {
    title: check.title.slice(0, 200),
    description: `${issueText}\n\n${where}${asPersona}\n${window.location.href}`.slice(0, 3000),
  }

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
        {outdated && (
          <Badge variant="outline" className="border-amber-500/60 font-normal text-amber-700 dark:text-amber-400" data-cy="guide-check-outdated">
            Code changed: may be outdated
          </Badge>
        )}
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
      {needsRetest && linkedBug && (
        <div
          className="mt-3 flex items-start gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-sm"
          data-cy="guide-retest"
        >
          <RotateCcw className="mt-0.5 size-4 shrink-0 text-sky-600" />
          <span className="flex-1">
            {linkedBug.referenceCode} is marked {linkedBug.status.toLowerCase()}. Follow this step again: if it works now,
            tick Done. If not, edit the issue and comment on the bug.
          </span>
        </div>
      )}
      {(mark?.bugId || mark?.featureRequestId) && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          {mark.bugId && <LinkedBug projectId={projectId} id={mark.bugId} />}
          {mark.featureRequestId && <LinkedFeatureRequest projectId={projectId} id={mark.featureRequestId} />}
        </div>
      )}

      {filing === "bug" && (
        <BugFormDialog
          open
          onOpenChange={(o) => !o && setFiling(null)}
          projectId={projectId}
          initial={bugInitial}
          initialFiles={shots}
          onCreated={(bug) => {
            setShots([])
            link.mutate({ checkId: check.id, bugId: bug.id })
          }}
        />
      )}
      {filing === "feature" && (
        <FeatureRequestFormDialog
          open
          onOpenChange={(o) => !o && setFiling(null)}
          projectId={projectId}
          initial={featureInitial}
          onCreated={(fr) => link.mutate({ checkId: check.id, featureRequestId: fr.id })}
        />
      )}

      {canTick && (
        <div className="mt-3 border-t pt-3">
          {reporting ? (
            <div className="space-y-2">
              <Textarea
                value={note}
                maxLength={2000}
                rows={3}
                placeholder="Which step, which account, which record, and what happened. Paste a screenshot here too."
                onChange={(e) => setNote(e.target.value)}
                onPaste={(e) => {
                  const imgs = pastedImages(e)
                  if (imgs.length) {
                    e.preventDefault()
                    addShots(imgs)
                  }
                }}
                data-cy="guide-issue-note"
              />
              {shots.length > 0 && (
                <ul className="flex flex-wrap gap-2 text-xs" data-cy="guide-issue-shots">
                  {shots.map((f, i) => (
                    <li key={i} className="flex items-center gap-1 rounded border px-2 py-1">
                      {f.name}
                      <button
                        type="button"
                        aria-label={`Remove ${f.name}`}
                        onClick={() => setShots((s) => s.filter((_, j) => j !== i))}
                      >
                        <X className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <input
                ref={shotInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                onChange={(e) => {
                  addShots(Array.from(e.target.files ?? []))
                  e.target.value = ""
                }}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" className="mr-auto" onClick={() => shotInput.current?.click()}>
                  <ImagePlus className="mr-1 size-4" /> Add screenshot
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setReporting(false)}>
                  Cancel
                </Button>
                {!mark?.bugId && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!note.trim() || setCheck.isPending}
                    onClick={() => save("issue", note.trim(), "file-bug")}
                    data-cy="guide-issue-save-file"
                  >
                    Save & file bug
                  </Button>
                )}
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
              {hasIssue && !mark?.bugId && (
                <Button size="sm" variant="outline" onClick={() => setFiling("bug")} data-cy="guide-file-bug">
                  <BugIcon className="mr-1 size-4" /> File as bug
                </Button>
              )}
              {hasIssue && !mark?.featureRequestId && (
                <Button size="sm" variant="outline" onClick={() => setFiling("feature")} data-cy="guide-file-feature">
                  <Lightbulb className="mr-1 size-4" /> Suggest a feature
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// The bug filed from this step: its code and where it stands, linking to it.
// A bug that was deleted since answers 404 and quietly shows nothing.
export function LinkedBug({ projectId, id }: { projectId: string; id: string }) {
  const { data: bug } = useBug(id)
  if (!bug) return null
  return (
    <Link to={`/projects/${projectId}/bugs/${id}`} className="inline-flex items-center gap-1.5 hover:underline" data-cy="guide-linked-bug">
      <BugIcon className="size-4" /> {bug.referenceCode} <BugStatusBadge value={bug.status} />
    </Link>
  )
}

function LinkedFeatureRequest({ projectId, id }: { projectId: string; id: string }) {
  const { data: fr } = useFeatureRequest(id)
  if (!fr) return null
  return (
    <Link
      to={`/projects/${projectId}/feature-requests/${id}`}
      className="inline-flex items-center gap-1.5 hover:underline"
      data-cy="guide-linked-feature"
    >
      <Lightbulb className="size-4" /> {fr.referenceCode} <FeatureRequestStatusBadge value={fr.status} />
    </Link>
  )
}
