// Dashboard cards for testing guides: where every published guide's steps
// stand, the guides most recently tested, and the guides the viewer was asked
// to test.
import { Link } from "react-router-dom"
import { BookOpenCheck, ChevronRight, ClipboardCheck } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AssigneeProgressBar, DueBadge, isFinished } from "@/components/testGuides/assignment"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import type { DashboardMyGuide, DashboardTestGuides, GuideStepCounts } from "@/types/testMgmt.types"

const SEGMENTS = [
  { key: "passed", label: "Passed", className: "bg-emerald-500" },
  { key: "failing", label: "Failing", className: "bg-destructive" },
  { key: "retest", label: "To retest", className: "bg-sky-500" },
  { key: "untested", label: "Untested", className: "bg-muted-foreground/30" },
] as const

const guideLink = (projectId: string, guideId: string) => `/projects/${projectId}/guides/${guideId}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

function StepsBar({ counts, className }: { counts: GuideStepCounts; className?: string }) {
  if (!counts.checks) return null
  return (
    <div
      className={cn("flex h-2.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="img"
      aria-label={`${counts.passed} of ${counts.checks} steps passed, ${counts.failing} failing, ${counts.retest} to retest, ${counts.untested} untested`}
    >
      {SEGMENTS.map((s) =>
        counts[s.key] ? (
          <div key={s.key} className={s.className} style={{ width: `${(counts[s.key] / counts.checks) * 100}%` }} />
        ) : null
      )}
    </div>
  )
}

// Every published guide's steps together, like "Execution summary" for runs.
export function GuideResultsCard({ data }: { data: DashboardTestGuides }) {
  const { steps } = data
  return (
    <Card data-cy="dashboard-guide-results">
      <CardHeader className="pb-0">
        <CardTitle className="text-base">Testing guide results</CardTitle>
        <CardDescription>
          <span className="text-3xl font-bold text-foreground">{data.passRate}%</span>{" "}
          <span className="text-xs">
            of steps passed · {plural(steps.checks, "step")} in {plural(data.published, "published guide")}
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        {steps.checks === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {data.published === 0 ? "No published guides yet." : "No steps in the published guides yet."}
          </p>
        ) : (
          <>
            <StepsBar counts={steps} />
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {SEGMENTS.map((s) => (
                <div key={s.key} className="flex items-center gap-1.5 text-xs">
                  <span className={cn("size-2.5 shrink-0 rounded-full", s.className)} />
                  <span className="text-muted-foreground">{s.label}</span>
                  <span className="ml-auto font-medium tabular-nums text-foreground">
                    {steps[s.key]}{" "}
                    <span className="text-muted-foreground">({Math.round((steps[s.key] / steps.checks) * 100)}%)</span>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="grid grid-cols-2 gap-2 border-t pt-3 text-xs">
          <Fact label="Published" value={data.published} />
          <Fact label="Drafts" value={data.drafts} />
          <Fact label="Testers" value={data.testers} />
          <Fact label="Code changed" value={data.needsUpdate} warn={data.needsUpdate > 0} />
        </div>
      </CardContent>
    </Card>
  )
}

function Fact({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-md bg-muted/50 px-2 py-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-semibold tabular-nums", warn && "text-amber-600 dark:text-amber-400")}>{value}</span>
    </div>
  )
}

// The guides most recently tested, each with its own progress.
export function GuideProgressCard({ data, className }: { data: DashboardTestGuides; className?: string }) {
  return (
    <Card className={className} data-cy="dashboard-guide-progress">
      <CardHeader className="flex flex-row items-center gap-2">
        <BookOpenCheck className="size-4 text-primary" />
        <div>
          <CardTitle className="text-base">Testing guides</CardTitle>
          <CardDescription>
            {data.published > data.guides.length
              ? `The ${data.guides.length} most recently tested of ${data.published} published guides`
              : "Published guides, most recently tested first"}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {data.guides.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground">
            No published guides yet. Guides written in VS Code or uploaded to a project appear here once they're published.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Guide</TableHead>
                <TableHead className="w-[32%]">Steps</TableHead>
                <TableHead className="text-right">Testers</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Last tested</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.guides.map((g) => (
                <TableRow key={g.id} data-cy="dashboard-guide-row">
                  <TableCell>
                    <Link to={guideLink(g.projectId, g.id)} className="font-medium hover:underline">
                      {g.title}
                    </Link>
                    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      <span>{g.projectName}</span>
                      {g.needsUpdate && (
                        <Badge
                          variant="outline"
                          className="h-5 border-amber-500/60 px-1.5 text-[11px] text-amber-700 dark:text-amber-400"
                          title="The code changed since this guide was written"
                        >
                          Code changed
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StepsBar counts={g} className="h-1.5" />
                    <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {g.passed}/{g.checks} passed
                      {g.failing > 0 && <span className="text-destructive">, {g.failing} failing</span>}
                      {g.retest > 0 && <span className="text-sky-600 dark:text-sky-400">, {g.retest} to retest</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground" title={`${plural(g.assignees, "person")} asked to test it`}>
                    {g.testers}
                    {g.assignees > 0 && <span className="text-xs"> / {g.assignees}</span>}
                  </TableCell>
                  <TableCell className="hidden text-right text-xs text-muted-foreground sm:table-cell">
                    {g.lastActivityAt ? timeAgo(g.lastActivityAt) : "Not yet"}
                  </TableCell>
                  <TableCell>
                    <Link to={guideLink(g.projectId, g.id)} aria-label={`Open ${g.title}`}>
                      <ChevronRight className="size-4 text-muted-foreground hover:text-foreground" />
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

// The guides the viewer was asked to test, unfinished ones first.
export function MyGuidesCard({ guides }: { guides: DashboardMyGuide[] }) {
  const ordered = [...guides].sort((a, b) => Number(isFinished(a.progress)) - Number(isFinished(b.progress)))
  const open = guides.filter((g) => !isFinished(g.progress)).length
  return (
    <Card data-cy="dashboard-my-guides">
      <CardHeader className="flex flex-row items-center gap-2">
        <ClipboardCheck className="size-4 text-primary" />
        <div>
          <CardTitle className="text-base">Guides assigned to you</CardTitle>
          <CardDescription>
            {open > 0 ? `${plural(open, "guide")} still to finish` : "You've finished every guide you were given"}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {ordered.map((g) => (
          <div key={g.id} className="grid gap-1.5" data-cy="dashboard-my-guide">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={guideLink(g.projectId, g.id)} className="font-medium hover:underline">
                {g.title}
              </Link>
              <span className="text-xs text-muted-foreground">
                {g.projectName}
                {g.someSections ? " · some sections" : ""}
              </span>
              <span className="ml-auto flex items-center gap-2">
                <DueBadge dueDate={g.dueDate} progress={g.progress} />
                <span className="text-xs tabular-nums text-muted-foreground">
                  {g.progress.done + g.progress.issues}/{g.progress.total} steps
                  {g.progress.issues > 0 && <span className="text-destructive"> · {plural(g.progress.issues, "issue")}</span>}
                </span>
              </span>
            </div>
            <AssigneeProgressBar progress={g.progress} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
