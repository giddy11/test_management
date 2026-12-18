import { useMemo, useRef, useState } from "react"
import { Link, useNavigate, useParams } from "react-router-dom"
import { AlertTriangle, Ban, CheckCircle2, ChevronLeft, Clock, FileUp, Info, Pencil, Send, Trash2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageLoader } from "@/components/shared/PageLoader"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { ProjectBadge } from "@/components/shared/ProjectBadge"
import { GuideStatusBadge } from "@/components/testGuides/GuidesTab"
import { GuideCheckCard, RETEST_STATUSES } from "@/components/testGuides/GuideCheckCard"
import { GuideEditor } from "@/components/testGuides/GuideEditor"
import { GuideTestersPanel } from "@/components/testGuides/GuideTestersPanel"
import { DueBadge, scopeText } from "@/components/testGuides/assignment"
import { useAuth } from "@/contexts/AuthContext"
import { useBugsByIds } from "@/hooks/useBugs"
import { useProject } from "@/hooks/useProjects"
import {
  useDeleteTestGuide,
  useGuideProgress,
  useSetGuideStatus,
  useTestGuide,
  useUpdateTestGuide,
} from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"

// A test account the developer hasn't filled in yet. The AI never invents one.
function NotAdded() {
  return <span className="font-sans italic text-muted-foreground">Not added yet</span>
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className="border-b pb-2 text-xl font-semibold">{children}</h2>
}

export default function TestGuidePage() {
  const { projectId = "", guideId = "" } = useParams()
  const navigate = useNavigate()
  const { data: project } = useProject(projectId)
  const { data: guide, isLoading, error } = useTestGuide(guideId)
  const setStatus = useSetGuideStatus(guideId)
  const update = useUpdateTestGuide(guideId)
  const del = useDeleteTestGuide(projectId)
  const replaceRef = useRef<HTMLInputElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const [editing, setEditing] = useState(false)
  const { user } = useAuth()
  const { data: progress = [] } = useGuideProgress(guideId, Boolean(guide?.permissions.canManage && guide.status === "published"))

  const marks = useMemo(() => new Map((guide?.myChecks ?? []).map((m) => [m.checkId, m])), [guide])
  const personas = useMemo(() => new Map((guide?.content.personas ?? []).map((p) => [p.key, p])), [guide])
  const checkTitles = useMemo(
    () => new Map((guide?.content.sections ?? []).flatMap((s) => s.checks.map((c) => [c.id, c.title] as const))),
    [guide]
  )

  // My issues whose bug has since been fixed: steps to follow again.
  const issueMarks = (guide?.myChecks ?? []).filter((m) => m.status === "issue" && m.bugId)
  const issueBugs = useBugsByIds(issueMarks.map((m) => m.bugId as string))
  const toRetest = issueMarks.filter((_, i) => {
    const b = issueBugs[i]
    return b && RETEST_STATUSES.includes(b.status)
  })

  const outdatedChecks = useMemo(() => new Set(guide?.drift?.affectedChecks ?? []), [guide])

  if (isLoading) return <PageLoader />
  if (!guide) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        {error instanceof Error ? error.message : "Testing guide not found"}
      </div>
    )
  }

  const { content, permissions } = guide
  const mine = guide.assignees.find((a) => a.userId === user?.id)
  const done = guide.myChecks.filter((m) => m.status === "done").length
  const issues = guide.myChecks.filter((m) => m.status === "issue").length
  const onError = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "Something went wrong")

  // Replacing the content keeps the guide (and testers' ticks on checks whose
  // ids are unchanged) — the way a regenerated guide comes back from VS Code.
  const onReplace = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (replaceRef.current) replaceRef.current.value = ""
    if (!file) return
    let json: Record<string, unknown>
    try {
      json = JSON.parse(await file.text())
    } catch {
      toast.error("Could not read that file — is it valid JSON?")
      return
    }
    update.mutate(
      { content: "content" in json ? json.content : json },
      {
        onSuccess: () => toast.success("Guide content replaced"),
        onError: (err) => {
          const first = err instanceof ApiError ? err.errors[0] : undefined
          toast.error(first ? `${first.field}: ${first.message}` : err instanceof Error ? err.message : "Failed")
        },
      }
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 pb-16">
      <div>
        <Link
          to={`/projects/${projectId}?tab=guides`}
          className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" /> {project?.name ? `Back to ${project.name}` : "Back to project"}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ProjectBadge name={project?.name} to={`/projects/${projectId}?tab=guides`} />
              <h1 className="text-2xl font-bold" data-cy="guide-title-heading">{guide.title}</h1>
              <GuideStatusBadge status={guide.status} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {guide.feature && <>{guide.feature} · </>}
              {guide.checkCount} steps · added by {guide.createdByName || "—"}
              {guide.source?.tool && <> · generated {guide.source.tool === "web-spec" ? "from a spec" : guide.source.tool === "flow-video" ? "from a flow video" : `with ${guide.source.tool}`}</>}
              {guide.source?.commitHash && <> at commit {guide.source.commitHash.slice(0, 8)}</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {permissions.canManage &&
              (guide.status === "draft" ? (
                <Button size="sm" onClick={() => setStatus.mutate("published", { onError, onSuccess: () => toast.success("Published — testers can follow it now") })} disabled={setStatus.isPending} data-cy="guide-publish">
                  <Send className="mr-1 size-4" /> Publish
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setStatus.mutate("draft", { onError })} disabled={setStatus.isPending}>
                  <Undo2 className="mr-1 size-4" /> Back to draft
                </Button>
              ))}
            {permissions.canEdit && (
              <>
                <Button size="sm" variant={editing ? "secondary" : "outline"} onClick={() => setEditing((e) => !e)} data-cy="guide-edit">
                  <Pencil className="mr-1 size-4" /> {editing ? "Back to the guide" : "Edit guide"}
                </Button>
                <input ref={replaceRef} type="file" accept=".json,application/json" hidden onChange={onReplace} />
                <Button size="sm" variant="outline" onClick={() => replaceRef.current?.click()} disabled={update.isPending}>
                  <FileUp className="mr-1 size-4" /> Replace content
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" aria-label="Delete guide" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="size-4" />
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {editing && permissions.canEdit ? (
        <GuideEditor guide={guide} onClose={() => setEditing(false)} />
      ) : (
      <>
      {guide.status === "draft" && (
        <div className="flex gap-2 rounded-lg border border-amber-400/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
          <Info className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>
            <strong>Draft.</strong> Testers can't see this yet.
            {guide.source &&
              (guide.source.tool === "web-spec"
                ? " It was written by AI from a spec — check the steps and button labels against the running app before publishing."
                : guide.source.tool === "flow-video"
                  ? " It was made from a flow video's user flow, which an AI wrote from what was said in the video — check the steps against the running app before publishing."
                  : " It was generated from the code — check the expected results against the running app before publishing.")}
          </span>
        </div>
      )}

      {permissions.canEdit && guide.source && guide.source.tool !== "flow-video" && (
        <p className="text-sm text-muted-foreground" data-cy="guide-extend-hint">
          Missing something? In VS Code, open the ServiceDesk4u panel and click <span className="font-medium">Extend</span> next to
          this guide, then say what else it should cover.
        </p>
      )}

      {guide.drift && (guide.drift.changedFiles.length > 0 || guide.drift.affectedChecks.length > 0) && (
        <div
          className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
          data-cy="guide-drift"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <p>
              <span className="font-medium">The code changed since this guide was written.</span>{" "}
              {guide.drift.affectedChecks.length > 0
                ? `${guide.drift.affectedChecks.length} step${guide.drift.affectedChecks.length === 1 ? "" : "s"} may be outdated (marked below).`
                : `${guide.drift.changedFiles.length} file${guide.drift.changedFiles.length === 1 ? "" : "s"} it was written from changed.`}{" "}
              Checked {new Date(guide.drift.checkedAt).toLocaleString()} at commit {guide.drift.headCommit.slice(0, 8)}
              {guide.drift.branch ? ` on ${guide.drift.branch}` : ""}.
            </p>
            <p className="text-muted-foreground">
              To update it, open the ServiceDesk4u panel in VS Code, click "Check guides for code changes", then "Refresh this
              guide".
            </p>
          </div>
        </div>
      )}

      {mine && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" data-cy="guide-assigned-to-me">
          <span className="font-medium">Assigned to you:</span>
          <span>{scopeText(content.sections, mine.sectionIds)}</span>
          <DueBadge dueDate={mine.dueDate} progress={mine.progress} />
          <span className="ml-auto tabular-nums text-muted-foreground">
            {mine.progress.done} of {mine.progress.total} done
          </span>
        </div>
      )}

      {guide.status === "published" && <GuideTestersPanel guide={guide} />}

      {permissions.canTick && (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3 text-sm" data-cy="guide-my-progress">
          <span className="font-medium">Your progress:</span>
          <span className="text-emerald-700 dark:text-emerald-400">{done} of {guide.checkCount} done</span>
          {issues > 0 && <span className="text-destructive">{issues} with issues</span>}
          {toRetest.length > 0 && (
            <span className="text-sky-700 dark:text-sky-400" data-cy="guide-retest-count">
              {toRetest.length} fixed, retest:{" "}
              {toRetest.map((m, i) => (
                <span key={m.checkId}>
                  {i > 0 && ", "}
                  <a className="underline" href={`#check-${m.checkId}`}>
                    {m.checkId}
                  </a>
                </span>
              ))}
            </span>
          )}
        </div>
      )}

      <div className="space-y-3">
        {content.intro && <p className="whitespace-pre-line">{content.intro}</p>}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 text-emerald-600" /> means <strong>"This should work."</strong></span>
          <span className="flex items-center gap-1.5"><Ban className="size-4 text-destructive" /> means <strong>"The app should block or stop you."</strong></span>
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-muted-foreground">
            <Checkbox checked={showSource} onCheckedChange={(v) => setShowSource(Boolean(v))} /> Show code references
          </label>
        </div>
      </div>

      {(content.personas.length > 0 || content.setup.links.length > 0 || content.setup.preconditions.length > 0 || content.setup.warnings.length > 0) && (
        <section className="space-y-4">
          <Heading>Part 0: Accounts &amp; setup</Heading>
          {permissions.canEdit && content.personas.some((p) => !p.login || !p.password) && (
            <p className="text-sm text-muted-foreground" data-cy="guide-accounts-hint">
              Some test accounts are blank. Click <span className="font-medium">Edit guide</span> and add the real logins
              testers should use.
            </p>
          )}
          {content.personas.length > 0 && (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Who</TableHead>
                    <TableHead>Log in with</TableHead>
                    <TableHead>Password</TableHead>
                    <TableHead>What they do in this guide</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {content.personas.map((p) => (
                    <TableRow key={p.key}>
                      <TableCell className="font-medium">{p.name}{p.role && <div className="text-xs font-normal text-muted-foreground">{p.role}</div>}</TableCell>
                      <TableCell className="font-mono text-xs">{p.login || <NotAdded />}</TableCell>
                      <TableCell className="font-mono text-xs">{p.password || <NotAdded />}</TableCell>
                      <TableCell className="text-sm">{p.purpose || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {content.setup.links.length > 0 && (
            <ul className="space-y-1 text-sm">
              {content.setup.links.map((l, i) => (
                <li key={i}><span className="font-medium">{l.label}:</span> <span className="break-all font-mono text-xs">{l.url}</span></li>
              ))}
            </ul>
          )}
          {content.setup.preconditions.length > 0 && (
            <div>
              <h3 className="mb-1 font-semibold">What must already exist</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">{content.setup.preconditions.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}
          {content.setup.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-400/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
              <h3 className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4 text-amber-600" /> Read this before you start</h3>
              <ol className="list-decimal space-y-1 pl-5">{content.setup.warnings.map((w, i) => <li key={i}>{w}</li>)}</ol>
            </div>
          )}
          {/* Developer-facing (commands to reset test data): testers don't need it, and shouldn't run it. */}
          {content.setup.resetInstructions && permissions.canEdit && (
            <p className="text-sm text-muted-foreground" data-cy="guide-reset">
              <strong>For developers, to reset the test data:</strong> {content.setup.resetInstructions}
            </p>
          )}
        </section>
      )}

      {content.sections.map((section) => (
        <section key={section.id} className="space-y-3" id={`section-${section.id}`}>
          <Heading>
            {section.title}
            {section.estimatedMinutes && (
              <span className="ml-2 inline-flex items-center gap-1 align-middle text-sm font-normal text-muted-foreground">
                <Clock className="size-3.5" /> {section.estimatedMinutes} min
              </span>
            )}
          </Heading>
          {section.intro && <p className="text-sm">{section.intro}</p>}
          {section.checks.map((check) => (
            <GuideCheckCard
              key={check.id}
              guideId={guide.id}
              guideTitle={guide.title}
              projectId={guide.projectId}
              check={check}
              persona={check.persona ? personas.get(check.persona) : undefined}
              mark={marks.get(check.id)}
              canTick={permissions.canTick}
              showSource={showSource}
              outdated={outdatedChecks.has(check.id)}
            />
          ))}
        </section>
      ))}

      {content.knownBehaviours.length > 0 && (
        <section className="space-y-2">
          <Heading>Known behaviours that are NOT bugs</Heading>
          <ul className="list-disc space-y-1 pl-5 text-sm">{content.knownBehaviours.map((k, i) => <li key={i}>{k}</li>)}</ul>
        </section>
      )}

      {content.suspectedIssues.length > 0 && (
        <section className="space-y-2">
          <Heading>Suspected issues found in the code</Heading>
          <p className="text-sm text-muted-foreground">Likely bugs — confirm each by following the steps, and report it if it happens.</p>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            {content.suspectedIssues.map((s, i) => (
              <li key={i}>
                <strong>{s.title}</strong> — {s.detail}
                {showSource && s.sourceRef && <div className="font-mono text-xs text-muted-foreground">{s.sourceRef}</div>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="space-y-2">
        <Heading>How to report an issue you find</Heading>
        <p className="text-sm">Click <strong>Report issue</strong> on the step and write down:</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {(content.reportChecklist.length > 0
            ? content.reportChecklist
            : ["Which step you were on", "Which account you were logged in as", "Which record you were working on", "What happened — one sentence or a screenshot"]
          ).map((r, i) => <li key={i}>{r}</li>)}
        </ol>
      </section>

      {permissions.canManage && guide.status === "published" && (
        <section className="space-y-2">
          <Heading>Team progress</Heading>
          {progress.length === 0 ? (
            <p className="text-sm text-muted-foreground">No one has ticked off a step yet.</p>
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tester</TableHead>
                    <TableHead>Step</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead>When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {progress.map((p) => (
                    <TableRow key={`${p.userId}-${p.checkId}`}>
                      <TableCell className="font-medium">{p.userName}</TableCell>
                      <TableCell>
                        <a href={`#check-${p.checkId}`} className="hover:underline">{checkTitles.get(p.checkId) ?? p.checkId}</a>
                      </TableCell>
                      <TableCell className={p.status === "issue" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}>
                        {p.status === "issue" ? <>Issue: {p.note}</> : "Done"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{new Date(p.updatedAt).toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      )}

      </>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this testing guide?"
        description="Testers' progress on it is removed too."
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() =>
          del.mutate(guide.id, {
            onError,
            onSuccess: () => {
              toast.success("Testing guide deleted")
              navigate(`/projects/${projectId}?tab=guides`)
            },
          })
        }
      />
    </div>
  )
}
