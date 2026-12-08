// A project's pulse on the projects page: the open work in each area as
// small chips that jump straight to the right tab, a one-word health state,
// and when anything last happened. Shared by the grid cards, the list rows
// and the quick-peek panel.
import { Link } from "react-router-dom"
import { Bug, CircleDot, Lightbulb, MessageSquareWarning, PlayCircle, UserRound } from "lucide-react"
import { cn } from "@/lib/utils"
import { timeAgo } from "@/lib/timeAgo"
import type { Project, ProjectPulse } from "@/types/project.types"

const QUIET_MS = 14 * 24 * 60 * 60 * 1000

export type ProjectHealth = "attention" | "busy" | "clear" | "quiet"

// The same rules the server ranks and filters by (domain/projectPulse.ts).
export function projectHealth(p: Pick<Project, "pulse" | "createdAt">): ProjectHealth {
  const pulse = p.pulse
  if (!pulse) return "clear"
  if (pulse.criticalBugs > 0 || pulse.newTickets > 0) return "attention"
  const last = new Date(pulse.lastActivityAt ?? p.createdAt).getTime()
  if (Date.now() - last > QUIET_MS) return "quiet"
  if (pulse.openBugs + pulse.openTickets + pulse.openRequests + pulse.runsInProgress > 0) return "busy"
  return "clear"
}

export const HEALTH: Record<ProjectHealth, { label: string; dot: string; bar: string; title: string }> = {
  attention: {
    label: "Needs attention",
    dot: "bg-destructive",
    bar: "before:bg-destructive",
    title: "A critical bug is open, or a ticket nobody has acknowledged yet",
  },
  busy: { label: "In progress", dot: "bg-amber-500", bar: "before:bg-amber-500", title: "Open work, nothing urgent" },
  clear: { label: "All clear", dot: "bg-emerald-500", bar: "before:bg-emerald-500", title: "Nothing open right now" },
  quiet: { label: "Quiet", dot: "bg-muted-foreground/40", bar: "before:bg-muted-foreground/30", title: "Nothing has happened for 14 days" },
}

export function HealthDot({ health, className }: { health: ProjectHealth; className?: string }) {
  const h = HEALTH[health]
  return (
    <span title={`${h.label}: ${h.title}`} className={cn("relative inline-flex size-2 shrink-0", className)}>
      {health === "attention" && <span className={cn("absolute inset-0 animate-ping rounded-full opacity-60", h.dot)} />}
      <span className={cn("relative inline-flex size-2 rounded-full", h.dot)} />
      <span className="sr-only">{h.label}</span>
    </span>
  )
}

export function lastActivityLabel(p: Pick<Project, "pulse" | "createdAt">): string {
  const at = p.pulse?.lastActivityAt
  return at ? `active ${timeAgo(at)}` : "no activity yet"
}

function Chip({
  to,
  icon: Icon,
  children,
  className,
  title,
  cy,
}: {
  to: string
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
  className?: string
  title: string
  cy: string
}) {
  return (
    <Link
      to={to}
      title={title}
      data-cy={cy}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 tabular-nums transition-colors hover:bg-muted",
        className
      )}
    >
      <Icon className="size-3" />
      {children}
    </Link>
  )
}

// One chip per area with something open, most pressing first. Says "Nothing
// open" when every count is zero.
export function ProjectPulseChips({
  projectId,
  pulse,
  className,
}: {
  projectId: string
  pulse: ProjectPulse | undefined
  className?: string
}) {
  if (!pulse) return null
  const base = `/projects/${projectId}?tab=`
  const chips: React.ReactNode[] = []

  if (pulse.criticalBugs > 0)
    chips.push(
      <Chip key="crit" cy="pulse-critical" to={`${base}bugs`} icon={Bug} title="Open critical bugs" className="border-destructive/50 bg-destructive/10 font-medium text-destructive">
        {pulse.criticalBugs} critical
      </Chip>
    )
  if (pulse.newTickets > 0)
    chips.push(
      <Chip key="newt" cy="pulse-new-tickets" to={`${base}feedback`} icon={MessageSquareWarning} title="Tickets nobody has acknowledged yet" className="border-orange-500/50 bg-orange-500/10 font-medium text-orange-700 dark:text-orange-400">
        {pulse.newTickets} new ticket{pulse.newTickets === 1 ? "" : "s"}
      </Chip>
    )
  if (pulse.myBugs > 0)
    chips.push(
      <Chip key="mine" cy="pulse-my-bugs" to={`${base}bugs`} icon={UserRound} title="Open bugs assigned to you" className="border-primary/50 text-primary">
        {pulse.myBugs} yours
      </Chip>
    )
  if (pulse.openBugs > 0)
    chips.push(
      <Chip key="bugs" cy="pulse-bugs" to={`${base}bugs`} icon={Bug} title="Open bugs (Open, In Progress, Reopened)" className="text-muted-foreground">
        {pulse.openBugs} bug{pulse.openBugs === 1 ? "" : "s"}
      </Chip>
    )
  if (pulse.openTickets > pulse.newTickets)
    chips.push(
      <Chip key="tickets" cy="pulse-tickets" to={`${base}feedback`} icon={MessageSquareWarning} title="Tickets not yet closed" className="text-muted-foreground">
        {pulse.openTickets} ticket{pulse.openTickets === 1 ? "" : "s"}
      </Chip>
    )
  if (pulse.openRequests > 0)
    chips.push(
      <Chip key="fr" cy="pulse-requests" to={`${base}feature-requests`} icon={Lightbulb} title={`Feature requests not done or rejected${pulse.newRequests ? ` (${pulse.newRequests} not reviewed yet)` : ""}`} className="text-muted-foreground">
        {pulse.openRequests} request{pulse.openRequests === 1 ? "" : "s"}
        {pulse.newRequests > 0 && <span className="text-foreground">· {pulse.newRequests} new</span>}
      </Chip>
    )
  if (pulse.runsInProgress > 0)
    chips.push(
      <Chip key="runs" cy="pulse-runs" to={`${base}runs`} icon={PlayCircle} title="Test runs in progress" className="border-sky-500/50 text-sky-700 dark:text-sky-400">
        {pulse.runsInProgress} run{pulse.runsInProgress === 1 ? "" : "s"} live
      </Chip>
    )

  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)} data-cy="project-pulse">
      {chips.length ? (
        chips
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <CircleDot className="size-3 text-emerald-500" /> Nothing open
        </span>
      )}
    </div>
  )
}
