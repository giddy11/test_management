// Quick peek: what is going on in one project, from the projects page,
// without leaving it — the latest open bugs (critical first), open tickets,
// open feature requests and recent test runs, each linking to the item or
// its tab. ← / → (or the buttons) step to the previous / next project.
import { useEffect } from "react"
import { Link, useNavigate } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, ChevronLeft, ChevronRight, Pin } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { BugSeverityBadge, BugStatusBadge, FeatureRequestStatusBadge } from "@/components/shared/StatusBadge"
import { ProjectGuideIndicator } from "@/components/projects/ProjectGuideIndicator"
import { HEALTH, HealthDot, ProjectPulseChips, lastActivityLabel, projectHealth } from "@/components/projects/ProjectPulse"
import { useBugs } from "@/hooks/useBugs"
import { useFeedback } from "@/hooks/useFeedback"
import { useFeatureRequests } from "@/hooks/useFeatureRequests"
import { RunEndpoints } from "@/endpoints/testMgmt.endpoints"
import { ApiError } from "@/transport/http"
import { timeAgo } from "@/lib/timeAgo"
import { cn } from "@/lib/utils"
import type { Project } from "@/types/project.types"

const PEEK = 5

function Section({
  title,
  to,
  count,
  loading,
  empty,
  children,
}: {
  title: string
  to: string
  count?: number
  loading: boolean
  empty: string
  children: React.ReactNode
}) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : []
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
          {count !== undefined && count > 0 && <span className="ml-1 tabular-nums text-foreground">{count}</span>}
        </h3>
        <Link to={to} className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground">
          All <ArrowRight className="size-3" />
        </Link>
      </div>
      {loading ? (
        <div className="space-y-1.5">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : items.length ? (
        <ul className="divide-y rounded-md border">{children}</ul>
      ) : (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">{empty}</p>
      )}
    </section>
  )
}

function Row({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <li>
      <Link to={to} className="flex items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-muted/50">
        {children}
      </Link>
    </li>
  )
}

const humanize = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())

export function ProjectPeekSheet({
  project,
  pinned,
  onTogglePin,
  onPrev,
  onNext,
  onOpenChange,
}: {
  project: Project | null
  pinned: boolean
  onTogglePin: () => void
  onPrev?: () => void
  onNext?: () => void
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const id = project?.id ?? ""
  const open = Boolean(project)
  const pulse = project?.pulse

  // Only what the counts say exists is fetched; critical bugs come first.
  const critical = useBugs(pulse?.criticalBugs ? id : "", { limit: PEEK, pending: true, severity: "Critical" })
  const bugs = useBugs(pulse?.openBugs ? id : "", { limit: PEEK, pending: true })
  const tickets = useFeedback({ projectId: id, limit: PEEK, pending: true }, Boolean(id && pulse?.openTickets))
  const requests = useFeatureRequests(pulse?.openRequests ? id : "", { limit: PEEK, pending: true, sort: "newest" })
  const runs = useQuery({
    queryKey: ["runs", "peek", id],
    queryFn: async () => {
      const res = await RunEndpoints.fetchAll({ projectId: id, limit: 3 })
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return res.data ?? []
    },
    enabled: Boolean(id),
  })

  const bugList = [...(critical.data?.data ?? []), ...(bugs.data?.data ?? [])]
    .filter((b, i, all) => all.findIndex((x) => x.id === b.id) === i)
    .slice(0, PEEK)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === "ArrowLeft" && onPrev) {
        e.preventDefault()
        onPrev()
      } else if (e.key === "ArrowRight" && onNext) {
        e.preventDefault()
        onNext()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onPrev, onNext])

  const base = `/projects/${id}`
  const health = project ? projectHealth(project) : "clear"

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg" data-cy="project-peek">
        {project && (
          <>
            <SheetHeader className="space-y-2 border-b pb-4 pr-12">
              <div className="flex items-center gap-2">
                <HealthDot health={health} />
                <span className="text-xs text-muted-foreground">
                  {HEALTH[health].label} · {lastActivityLabel(project)}
                </span>
              </div>
              <SheetTitle className="text-lg">{project.name}</SheetTitle>
              <SheetDescription className={cn(!project.description && "italic")}>
                {project.description || "No description"}
              </SheetDescription>
              <ProjectPulseChips projectId={project.id} pulse={pulse} />
              <div className="flex items-center gap-1.5 pt-1">
                <Button size="sm" onClick={() => navigate(base)} data-cy="peek-open">
                  Open project <ArrowRight className="ml-1 size-3.5" />
                </Button>
                <Button size="sm" variant="outline" onClick={onTogglePin} aria-pressed={pinned} data-cy="peek-pin">
                  <Pin className={cn("mr-1 size-3.5", pinned && "fill-current")} />
                  {pinned ? "Pinned" : "Pin"}
                </Button>
                <div className="ml-auto flex items-center gap-1">
                  <Button size="sm" variant="ghost" className="size-8 p-0" disabled={!onPrev} onClick={onPrev} aria-label="Previous project" title="Previous project (←)">
                    <ChevronLeft className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" className="size-8 p-0" disabled={!onNext} onClick={onNext} aria-label="Next project" title="Next project (→)">
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
            </SheetHeader>

            <div className="space-y-5 p-4">
              <Section
                title="Open bugs"
                to={`${base}?tab=bugs`}
                count={pulse?.openBugs}
                loading={critical.isLoading || bugs.isLoading}
                empty="No open bugs."
              >
                {bugList.map((b) => (
                  <Row key={b.id} to={`${base}/bugs/${b.id}`}>
                    <span className="min-w-0 flex-1 truncate">{b.title}</span>
                    <BugSeverityBadge value={b.severity} />
                    <BugStatusBadge value={b.status} />
                    <span className="w-14 shrink-0 text-right text-[11px] text-muted-foreground">{timeAgo(b.createdAt)}</span>
                  </Row>
                ))}
              </Section>

              <Section
                title="Open tickets"
                to={`${base}?tab=feedback`}
                count={pulse?.openTickets}
                loading={tickets.isLoading && Boolean(pulse?.openTickets)}
                empty="No open tickets."
              >
                {(tickets.data?.data ?? []).map((t) => (
                  <Row key={t.id} to={`${base}?tab=feedback&ticket=${encodeURIComponent(t.ticketCode)}`}>
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    <Badge
                      variant="outline"
                      className={cn("text-[11px] font-normal", t.status === "logged" && "border-orange-500/50 text-orange-700 dark:text-orange-400")}
                    >
                      {t.status === "logged" ? "New" : humanize(t.status)}
                    </Badge>
                    <span className="w-14 shrink-0 text-right text-[11px] text-muted-foreground">{timeAgo(t.createdAt)}</span>
                  </Row>
                ))}
              </Section>

              <Section
                title="Feature requests"
                to={`${base}?tab=feature-requests`}
                count={pulse?.openRequests}
                loading={requests.isLoading}
                empty="No open feature requests."
              >
                {(requests.data?.data ?? []).map((r) => (
                  <Row key={r.id} to={`${base}/feature-requests/${r.id}`}>
                    <span className="min-w-0 flex-1 truncate">{r.title}</span>
                    <span className="text-[11px] tabular-nums text-muted-foreground">▲ {r.upvoteCount}</span>
                    <FeatureRequestStatusBadge value={r.status} />
                  </Row>
                ))}
              </Section>

              <Section title="Recent test runs" to={`${base}?tab=runs`} loading={runs.isLoading} empty="No test runs yet.">
                {(runs.data ?? []).map((r) => (
                  <Row key={r.id} to={`${base}/runs/${r.id}`}>
                    {r.status === "in_progress" ? (
                      <span className="relative inline-flex size-2 shrink-0">
                        <span className="absolute inset-0 animate-ping rounded-full bg-sky-500 opacity-60" />
                        <span className="relative size-2 rounded-full bg-sky-500" />
                      </span>
                    ) : (
                      <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                    {r.summary && r.summary.total > 0 && (
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        <span className="text-emerald-600 dark:text-emerald-400">{r.summary.pass ?? 0}✓</span>{" "}
                        <span className={cn(r.summary.fail ? "text-destructive" : undefined)}>{r.summary.fail ?? 0}✗</span> /{" "}
                        {r.summary.total}
                      </span>
                    )}
                    <span className="w-14 shrink-0 text-right text-[11px] text-muted-foreground">{timeAgo(r.createdAt)}</span>
                  </Row>
                ))}
              </Section>

              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Testing guides</h3>
                <ProjectGuideIndicator projectId={project.id} summary={project.guideSummary} canManage={project.canManage} />
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
