// The whole portfolio in one row, above the projects list: open work summed
// over every project the viewer can see. The tiles that point at something
// to act on narrow the list to the projects behind them.
import { AlertTriangle, Bug, FolderKanban, Lightbulb, MessageSquareWarning, PlayCircle, UserRound } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ProjectsOverview } from "@/types/project.types"

interface Tile {
  key: string
  label: string
  value: number
  hint?: string
  icon: React.ComponentType<{ className?: string }>
  tone?: string
  onClick?: () => void
}

export function ProjectsOverviewStrip({
  overview,
  onShowAttention,
}: {
  overview: ProjectsOverview
  onShowAttention: () => void
}) {
  const tiles: Tile[] = [
    {
      key: "projects",
      label: "Projects",
      value: overview.projects,
      hint: overview.quiet ? `${overview.quiet} quiet 14d+` : undefined,
      icon: FolderKanban,
    },
    {
      key: "attention",
      label: "Need attention",
      value: overview.attention,
      hint: overview.attention ? "Show them" : "Nothing urgent",
      icon: AlertTriangle,
      tone: overview.attention ? "text-destructive" : undefined,
      onClick: overview.attention ? onShowAttention : undefined,
    },
    {
      key: "bugs",
      label: "Open bugs",
      value: overview.openBugs,
      hint: overview.criticalBugs ? `${overview.criticalBugs} critical` : undefined,
      icon: Bug,
      tone: overview.criticalBugs ? "text-destructive" : undefined,
    },
    {
      key: "tickets",
      label: "Open tickets",
      value: overview.openTickets,
      hint: overview.newTickets ? `${overview.newTickets} not acknowledged` : undefined,
      icon: MessageSquareWarning,
      tone: overview.newTickets ? "text-orange-600 dark:text-orange-400" : undefined,
    },
    { key: "requests", label: "Feature requests", value: overview.openRequests, icon: Lightbulb },
    { key: "runs", label: "Runs live", value: overview.runsInProgress, icon: PlayCircle, tone: overview.runsInProgress ? "text-sky-600 dark:text-sky-400" : undefined },
    { key: "mine", label: "Bugs on you", value: overview.myBugs, icon: UserRound, tone: overview.myBugs ? "text-primary" : undefined },
  ]

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7" data-cy="projects-overview">
      {tiles.map((t) => {
        const Body = (
          <>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <t.icon className={cn("size-3.5", t.tone)} />
              {t.label}
            </div>
            <div className={cn("text-xl font-semibold tabular-nums", t.tone)}>{t.value.toLocaleString()}</div>
            <div className="h-4 truncate text-[11px] text-muted-foreground">{t.hint}</div>
          </>
        )
        return t.onClick ? (
          <button
            key={t.key}
            type="button"
            onClick={t.onClick}
            data-cy={`overview-${t.key}`}
            className="rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:border-destructive/50 hover:bg-muted/40"
          >
            {Body}
          </button>
        ) : (
          <div key={t.key} data-cy={`overview-${t.key}`} className="rounded-lg border bg-card px-3 py-2">
            {Body}
          </div>
        )
      })}
    </div>
  )
}
