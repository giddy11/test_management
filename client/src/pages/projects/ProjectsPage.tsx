// The projects page: every project's pulse at a glance (open bugs, tickets,
// requests, live runs, last activity), the whole portfolio summed up on top,
// sorted by what needs attention, with pinned projects first, and a quick
// peek into any project without leaving the page.
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  ChevronRight,
  Eye,
  FolderKanban,
  LayoutGrid,
  Layers,
  List,
  Pencil,
  Pin,
  Plus,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ProjectFormDialog } from "@/components/projects/ProjectFormDialog"
import { ProjectGuideIndicator } from "@/components/projects/ProjectGuideIndicator"
import { ProjectPeekSheet } from "@/components/projects/ProjectPeekSheet"
import { ProjectsOverviewStrip } from "@/components/projects/ProjectsOverviewStrip"
import {
  HEALTH,
  HealthDot,
  ProjectPulseChips,
  lastActivityLabel,
  projectHealth,
} from "@/components/projects/ProjectPulse"
import { PageLoader } from "@/components/shared/PageLoader"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { useProjectsBoard, useDeleteProject } from "@/hooks/useProjects"
import { useProjectsBoardPrefs } from "@/hooks/useProjectsBoardPrefs"
import { useDebounce } from "@/hooks/useDebounce"
import { useAuth } from "@/contexts/AuthContext"
import { cn } from "@/lib/utils"
import type { Project, ProjectShow, ProjectSort } from "@/types/project.types"

const PAGE_SIZE = 24

const SORTS: { value: ProjectSort; label: string }[] = [
  { value: "attention", label: "Needs attention first" },
  { value: "activity", label: "Recently active" },
  { value: "name", label: "Name (A–Z)" },
  { value: "newest", label: "Newest" },
]

function IconButton({
  label,
  onClick,
  children,
  className,
  cy,
  pressed,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
  className?: string
  cy?: string
  pressed?: boolean
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn("size-8 p-0", className)}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      data-cy={cy}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </Button>
  )
}

function SuitesLabel({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Layers className="size-3" />
      {count === 0 ? <span className="text-amber-600">No suites yet</span> : <span>{count} suite{count === 1 ? "" : "s"}</span>}
    </span>
  )
}

export default function ProjectsPage() {
  const { can } = useAuth()
  const navigate = useNavigate()
  const canManage = can("project.manageall")
  const prefs = useProjectsBoardPrefs()
  const [search, setSearch] = useState("")
  const debouncedSearch = useDebounce(search, 300)
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState<Project | null>(null)
  const [peekId, setPeekId] = useState<string | null>(null)

  const pinnedParam = prefs.pinned.join(",")
  useEffect(() => setPage(1), [debouncedSearch, prefs.sort, prefs.show, pinnedParam])

  const { data, isLoading, isError, error, isFetching } = useProjectsBoard({
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch || undefined,
    sort: prefs.sort,
    show: prefs.show,
    pinned: pinnedParam || undefined,
  })
  const remove = useDeleteProject()

  const projects = useMemo(() => data?.data ?? [], [data])
  const overview = data?.overview ?? null
  const pinned = useMemo(() => new Set(prefs.pinned), [prefs.pinned])

  const peekIndex = peekId ? projects.findIndex((p) => p.id === peekId) : -1
  const peekProject = peekIndex >= 0 ? projects[peekIndex] : null

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const confirmDelete = () => {
    if (!deleting) return
    remove.mutate(deleting.id, {
      onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
      onSuccess: () => {
        toast.success("Project deleted")
        setDeleting(null)
      },
    })
  }

  const actions = (p: Project) => (
    <>
      <IconButton label={`Peek into ${p.name}`} cy="project-peek-btn" onClick={() => setPeekId(p.id)}>
        <Eye className="size-4" />
      </IconButton>
      <IconButton
        label={pinned.has(p.id) ? `Unpin ${p.name}` : `Pin ${p.name} to the top`}
        cy="project-pin"
        pressed={pinned.has(p.id)}
        onClick={() => prefs.togglePin(p.id)}
        className={cn(pinned.has(p.id) && "text-primary")}
      >
        <Pin className={cn("size-4", pinned.has(p.id) && "fill-current")} />
      </IconButton>
      {canManage && (
        <>
          <IconButton
            label={`Edit ${p.name}`}
            cy="project-edit"
            onClick={() => {
              setEditing(p)
              setFormOpen(true)
            }}
          >
            <Pencil className="size-4" />
          </IconButton>
          <IconButton label={`Delete ${p.name}`} cy="project-delete" onClick={() => setDeleting(p)}>
            <Trash2 className="size-4 text-destructive" />
          </IconButton>
        </>
      )}
    </>
  )

  const filters: { value: ProjectShow; label: string; count?: number }[] = [
    { value: "all", label: "All", count: overview?.projects },
    { value: "attention", label: "Needs attention", count: overview?.attention },
    { value: "quiet", label: "Quiet 14d+", count: overview?.quiet },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">What's happening across your projects, at a glance.</p>
        </div>
        {canManage && (
          <Button onClick={openCreate} className="w-full sm:w-auto" data-tour="new-project-btn" data-cy="new-project">
            <Plus className="mr-1 size-4" /> New project
          </Button>
        )}
      </div>

      {overview && overview.projects > 0 && (
        <ProjectsOverviewStrip
          overview={overview}
          onShowAttention={() => prefs.update({ show: "attention", sort: "attention" })}
        />
      )}

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <Input
          placeholder="Search projects…"
          data-cy="project-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="lg:max-w-xs"
        />
        <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
          <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Show">
            {filters.map((f) => (
              <button
                key={f.value}
                type="button"
                data-cy={`projects-show-${f.value}`}
                aria-pressed={prefs.show === f.value}
                onClick={() => prefs.update({ show: f.value })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition-colors",
                  prefs.show === f.value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {f.value === "attention" && <span className={cn("size-1.5 rounded-full", HEALTH.attention.dot)} />}
                {f.label}
                {f.count !== undefined && <span className="tabular-nums text-muted-foreground">{f.count}</span>}
              </button>
            ))}
          </div>
          <Select value={prefs.sort} onValueChange={(v) => prefs.update({ sort: v as ProjectSort })}>
            <SelectTrigger className="h-8 w-[190px] text-xs" data-cy="projects-sort" aria-label="Sort projects">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value} className="text-xs">
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Layout">
            {(
              [
                { value: "grid", icon: LayoutGrid, label: "Cards" },
                { value: "list", icon: List, label: "Compact list" },
              ] as const
            ).map((l) => (
              <button
                key={l.value}
                type="button"
                title={l.label}
                aria-label={l.label}
                aria-pressed={prefs.layout === l.value}
                data-cy={`projects-layout-${l.value}`}
                onClick={() => prefs.update({ layout: l.value })}
                className={cn(
                  "rounded p-1 transition-colors",
                  prefs.layout === l.value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <l.icon className="size-4" />
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading && <PageLoader />}
      {isError && (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Failed to load projects"}</p>
      )}

      {!isLoading && !isError && projects.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <FolderKanban className="size-8 text-muted-foreground" />
            {prefs.show !== "all" || debouncedSearch ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {prefs.show === "attention"
                    ? "Nothing needs attention right now."
                    : prefs.show === "quiet"
                      ? "Every project has seen activity in the last 14 days."
                      : "No projects match your search."}
                </p>
                {prefs.show !== "all" && (
                  <Button variant="outline" size="sm" onClick={() => prefs.update({ show: "all" })}>
                    Show all projects
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">No projects yet.</p>
                {canManage && <Button onClick={openCreate}>Create your first project</Button>}
              </>
            )}
          </CardContent>
        </Card>
      )}

      <div className={cn("transition-opacity", isFetching && !isLoading && "opacity-70")}>
        {prefs.layout === "grid" ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const health = projectHealth(p)
              return (
                <Card
                  key={p.id}
                  data-cy="project-card"
                  data-health={health}
                  className={cn(
                    "group relative cursor-pointer gap-0 overflow-hidden py-0 transition-colors hover:border-primary/50",
                    "before:absolute before:inset-y-0 before:left-0 before:w-1",
                    HEALTH[health].bar
                  )}
                  onClick={() => navigate(`/projects/${p.id}`)}
                >
                  <div className="flex h-full flex-col gap-3 p-4 pl-5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {pinned.has(p.id) && <Pin className="size-3 shrink-0 fill-current text-primary" aria-label="Pinned" />}
                          <h3 className="truncate text-base font-semibold">{p.name}</h3>
                        </div>
                        <p className="line-clamp-1 text-sm text-muted-foreground">{p.description || "No description"}</p>
                      </div>
                      <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </div>

                    <ProjectPulseChips projectId={p.id} pulse={p.pulse} />

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <SuitesLabel count={p.suiteCount} />
                        <span className="inline-flex items-center gap-1.5" title={HEALTH[health].title}>
                          <HealthDot health={health} />
                          {lastActivityLabel(p)}
                        </span>
                      </div>
                      <ProjectGuideIndicator projectId={p.id} summary={p.guideSummary} canManage={p.canManage} />
                    </div>

                    <div className="mt-auto -mb-1 flex justify-end gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                      {actions(p)}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        ) : (
          projects.length > 0 && (
            <div className="divide-y rounded-lg border" data-cy="projects-list">
              {projects.map((p) => {
                const health = projectHealth(p)
                const g = p.guideSummary
                return (
                  <div
                    key={p.id}
                    role="link"
                    tabIndex={0}
                    data-cy="project-card"
                    data-health={health}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    onKeyDown={(e) => e.key === "Enter" && navigate(`/projects/${p.id}`)}
                    className="group grid cursor-pointer grid-cols-1 items-center gap-2 px-3 py-2.5 transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <HealthDot health={health} />
                      {pinned.has(p.id) && <Pin className="size-3 shrink-0 fill-current text-primary" aria-label="Pinned" />}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{p.name}</div>
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                          <SuitesLabel count={p.suiteCount} />
                          {g && g.checks > 0 && (
                            <span className="tabular-nums" title="Testing guide steps passed">
                              guides {g.passed}/{g.checks}
                              {g.failing > 0 && <span className="text-destructive"> · {g.failing} failing</span>}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <ProjectPulseChips projectId={p.id} pulse={p.pulse} />
                    <div className="flex items-center justify-between gap-2 md:justify-end">
                      <span className="whitespace-nowrap text-[11px] text-muted-foreground">{lastActivityLabel(p)}</span>
                      <div className="flex gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">{actions(p)}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        )}
      </div>

      {data?.meta && data.meta.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!data.meta.hasPrev} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {data.meta.page} of {data.meta.totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={!data.meta.hasNext} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}

      <ProjectPeekSheet
        project={peekProject}
        pinned={Boolean(peekProject && pinned.has(peekProject.id))}
        onTogglePin={() => peekProject && prefs.togglePin(peekProject.id)}
        onPrev={peekIndex > 0 ? () => setPeekId(projects[peekIndex - 1].id) : undefined}
        onNext={peekIndex >= 0 && peekIndex < projects.length - 1 ? () => setPeekId(projects[peekIndex + 1].id) : undefined}
        onOpenChange={(o) => !o && setPeekId(null)}
      />
      <ProjectFormDialog open={formOpen} onOpenChange={setFormOpen} editing={editing} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete project"
        description={`"${deleting?.name ?? "This project"}" and its suites will be removed.`}
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
