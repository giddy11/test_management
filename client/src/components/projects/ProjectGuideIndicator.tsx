// A project card's testing guides at a glance: how many there are, where their
// steps stand (a mini progress bar), and what needs attention (failing steps,
// fixes to retest, guides the code has moved on from, guides waiting for you).
// Clicking it opens the project's Testing Guides tab.
import { Link } from "react-router-dom"
import { BookOpenCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import type { ProjectGuideSummary } from "@/types/project.types"

const SEGMENTS = [
  { key: "passed", className: "bg-emerald-500" },
  { key: "failing", className: "bg-destructive" },
  { key: "retest", className: "bg-sky-500" },
  { key: "untested", className: "bg-muted-foreground/25" },
] as const

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

function Chip({ children, className, title }: { children: React.ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center rounded-full border px-1.5 py-px text-[11px] leading-4", className)}>
      {children}
    </span>
  )
}

// How the guides are doing, in one word: the most pressing state wins.
function health(s: ProjectGuideSummary): { label: string; className: string; title: string } | null {
  if (!s.checks) return null
  if (s.failing > 0)
    return { label: `${s.failing} failing`, className: "border-destructive/50 text-destructive", title: "Steps whose latest result is an issue" }
  if (s.retest > 0)
    return {
      label: `${s.retest} to retest`,
      className: "border-sky-500/50 text-sky-700 dark:text-sky-400",
      title: "Steps that failed and whose bug has since been fixed",
    }
  if (s.passed === s.checks)
    return { label: "All passed", className: "border-emerald-500/50 text-emerald-700 dark:text-emerald-400", title: "Every step passed" }
  if (s.untested === s.checks) return { label: "Not started", className: "text-muted-foreground", title: "Nobody has ticked a step yet" }
  return null
}

export function ProjectGuideIndicator({
  projectId,
  summary,
  canManage,
}: {
  projectId: string
  summary: ProjectGuideSummary | null | undefined
  canManage?: boolean
}) {
  // Not sent at all (an older server): say nothing rather than "no guides".
  if (summary === undefined) return null
  const to = `/projects/${projectId}?tab=guides`
  const stop = (e: React.MouseEvent) => e.stopPropagation()
  const linkClass = "flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"

  if (!summary || (summary.published === 0 && summary.drafts === 0)) {
    return (
      <Link to={to} onClick={stop} className={linkClass} data-cy="project-guides-none">
        <BookOpenCheck className="size-3" />
        <span className="text-amber-600">No testing guides yet</span>
      </Link>
    )
  }

  if (summary.published === 0) {
    return (
      <Link to={to} onClick={stop} className={linkClass} data-cy="project-guides-drafts">
        <BookOpenCheck className="size-3" />
        <span className="text-amber-600">
          No published guides · {plural(summary.drafts, "draft")}
          {canManage ? " to review" : ""}
        </span>
      </Link>
    )
  }

  const state = health(summary)
  const total = summary.checks
  return (
    <Link
      to={to}
      onClick={stop}
      className="-mx-1.5 block space-y-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/50"
      data-cy="project-guides"
      aria-label={`Testing guides: ${plural(summary.published, "guide")}, ${summary.passed} of ${total} steps passed`}
    >
      <div className="flex items-center gap-1">
        <BookOpenCheck className="size-3" />
        <span>
          {plural(summary.published, "guide")}
          {summary.drafts > 0 && <span> · {plural(summary.drafts, "draft")}</span>}
        </span>
        {total > 0 && (
          <span className="ml-auto tabular-nums">
            <span className="font-medium text-foreground">{summary.passed}</span>/{total} steps passed
          </span>
        )}
      </div>

      {total > 0 && (
        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" role="presentation">
          {SEGMENTS.map((s) =>
            summary[s.key] ? (
              <div key={s.key} className={s.className} style={{ width: `${(summary[s.key] / total) * 100}%` }} />
            ) : null
          )}
        </div>
      )}

      {(state || summary.needsUpdate > 0 || summary.assignedToMe > 0 || summary.lastActivityAt) && (
        <div className="flex flex-wrap items-center gap-1">
          {state && (
            <Chip className={state.className} title={state.title}>
              {state.label}
            </Chip>
          )}
          {summary.needsUpdate > 0 && (
            <Chip
              className="border-amber-500/50 text-amber-700 dark:text-amber-400"
              title={`The code changed since ${summary.needsUpdate === 1 ? "this guide was" : "these guides were"} written`}
            >
              {summary.needsUpdate === summary.published ? "Code changed" : `${summary.needsUpdate} may be outdated`}
            </Chip>
          )}
          {summary.assignedToMe > 0 && (
            <Chip className="border-primary/50 text-primary" title="Published guides you were asked to test">
              {summary.assignedToMe} assigned to you
            </Chip>
          )}
          {summary.lastActivityAt && <span className="ml-auto">tested {timeAgo(summary.lastActivityAt)}</span>}
        </div>
      )}
    </Link>
  )
}
