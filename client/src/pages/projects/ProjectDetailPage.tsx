import { useMemo } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ChevronLeft, Copy, Crown, Gauge } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SuitesTab } from "@/components/testmgmt/SuitesTab"
import { RunsTab } from "@/components/testmgmt/RunsTab"
import { GuidesTab } from "@/components/testGuides/GuidesTab"
import { FlowVideosTab } from "@/components/flowVideos/FlowVideosTab"
import { FeatureRequestsTab } from "@/components/featureRequests/FeatureRequestsTab"
import { BugsTab } from "@/components/bugs/BugsTab"
import { FeedbackTab } from "@/components/feedback/FeedbackTab"
import { LiveChatTab } from "@/components/live-chat/LiveChatTab"
import { SlaDashboard } from "@/components/sla/SlaDashboard"
import { ProjectSupportNumberField } from "@/components/contact-support/ProjectSupportNumberField"
import { ProjectPlacesField } from "@/components/projects/ProjectPlacesField"
import { useProject } from "@/hooks/useProjects"
import { useDashboard } from "@/hooks/useDashboard"
import { useFeatureRequests } from "@/hooks/useFeatureRequests"
import { useBugs } from "@/hooks/useBugs"
import { useFeedback } from "@/hooks/useFeedback"
import { useFlowVideos } from "@/hooks/useFlowVideos"
import { useFlowVideoNews } from "@/hooks/useFlowVideoNews"
import { useRunTotal } from "@/hooks/useRuns"
import { useSuiteTotal } from "@/hooks/useSuites"
import { useAuth } from "@/contexts/AuthContext"
import { PageLoader } from "@/components/shared/PageLoader"
import type { SuiteBreakdown } from "@/types/testMgmt.types"

const PROJECT_TABS = ["suites", "runs", "guides", "flow-videos", "feature-requests", "bugs", "feedback", "sla", "live-chat"] as const

// Small count pill beside a tab label. Hidden until the total has loaded and
// when there's nothing to count. `pending` (not yet closed/done/completed) is
// shown alongside the total as "pending/total"; omit it for a tab with no such
// concept (Test Suites), which then just shows the total on its own.
function TabCount({
  pending,
  total,
  ...props
}: { pending?: number; total?: number } & React.ComponentProps<"span">) {
  if (!total) return null
  return (
    <span
      className="rounded-full bg-foreground/10 px-1.5 text-xs tabular-nums"
      title={pending !== undefined ? `${pending} pending of ${total} total` : `${total} total`}
      {...props}
    >
      {pending !== undefined ? `${pending}/${total}` : total}
    </span>
  )
}

export default function ProjectDetailPage() {
  const { projectId = "" } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get("tab")
  const activeTab = PROJECT_TABS.includes(tabParam as (typeof PROJECT_TABS)[number])
    ? (tabParam as (typeof PROJECT_TABS)[number])
    : "suites"
  const { user, can } = useAuth()
  const { data: project, isLoading } = useProject(projectId)
  // Holders of project.manageall manage every project; anyone else manages when
  // they lead this one.
  const isAdmin = can("project.manageall")
  const canManage =
    isAdmin ||
    Boolean(project?.members?.some((m) => m.id === user?.id && m.role === "team_lead"))
  // SLA reporting is a platform permission (held by org admins, test leads,
  // and support leads — not every QA engineer/tester), independent of
  // project membership, so the tab itself is hidden rather than left to
  // error out behind a permission its own holder might not have.
  const canSeeSla = can("sla.read")
  const { data: stats } = useDashboard(projectId)
  // Project-wide totals for the tab labels, independent of each tab's own
  // filters — plus, for everything but suites (which have no such status), how
  // many of those are still pending (not yet Fixed/Verified/Closed, Done/Rejected,
  // Closed, or Completed). limit 1 because only meta.total is read; creating,
  // deleting or changing the status of an item invalidates these along with
  // the lists.
  const { data: suiteTotal } = useSuiteTotal(projectId)
  const { data: runTotal } = useRunTotal(projectId)
  const { data: runPending } = useRunTotal(projectId, { pending: true })
  const { data: featureRequests } = useFeatureRequests(projectId, { limit: 1 })
  const { data: featureRequestsPending } = useFeatureRequests(projectId, { limit: 1, pending: true })
  const { data: bugs } = useBugs(projectId, { limit: 1 })
  const { data: bugsPending } = useBugs(projectId, { limit: 1, pending: true })
  const { data: tickets } = useFeedback({ projectId, limit: 1 })
  const { data: ticketsPending } = useFeedback({ projectId, limit: 1, pending: true })
  const featureRequestTotal = featureRequests?.meta?.total
  const featureRequestPending = featureRequestsPending?.meta?.total
  const bugTotal = bugs?.meta?.total
  const bugPending = bugsPending?.meta?.total
  const ticketTotal = tickets?.meta?.total
  const ticketPending = ticketsPending?.meta?.total
  // Flow videos: the whole list is read here (it is the Flow Videos tab's own
  // query, so opening the tab costs nothing more) for the count on the label and
  // for how many the person hasn't seen yet.
  const { data: flowVideos = [] } = useFlowVideos(projectId)
  const flowNews = useFlowVideoNews(projectId, user?.id, flowVideos, activeTab === "flow-videos")

  const breakdownMap = useMemo<Map<string, SuiteBreakdown>>(() => {
    if (!stats?.suitesBreakdown) return new Map()
    return new Map(stats.suitesBreakdown.map((b) => [b.id, b]))
  }, [stats?.suitesBreakdown])

  if (isLoading) return <PageLoader />

  return (
    <div className="space-y-6">
      <div>
        <Link to="/projects" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> Projects
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          {project?.name}
        </h1>
        {project?.description && (
          <p className="text-sm text-muted-foreground">{project.description}</p>
        )}
        {isAdmin && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">
              Project ID: <code className="break-all rounded bg-muted px-1 py-0.5">{projectId}</code>
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="size-6 p-0"
              aria-label="Copy project ID"
              onClick={() => {
                navigator.clipboard.writeText(projectId)
                toast.success("Project ID copied")
              }}
            >
              <Copy className="size-3" />
            </Button>
          </div>
        )}
        {canManage && (
          <div className="mt-1.5">
            <ProjectSupportNumberField projectId={projectId} value={project?.supportWhatsappNumber ?? null} />
          </div>
        )}
        {project && (
          <div className="mt-1.5">
            <ProjectPlacesField
              projectId={projectId}
              sites={project.sites ?? []}
              repositories={project.repositories ?? []}
              canManage={canManage}
            />
          </div>
        )}
        {Boolean(project?.members?.length) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {project!.members!.map((m) => (
              <Badge key={m.id} variant="secondary" className="gap-1 text-xs font-normal">
                {m.role === "team_lead" && <Crown className="size-3 text-amber-500" />}
                {m.name}
                {m.role === "team_lead" && <span className="text-muted-foreground">· Lead</span>}
              </Badge>
            ))}
          </div>
        )}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setSearchParams((prev) => {
          const next = new URLSearchParams(prev)
          next.set("tab", v)
          return next
        }, { replace: true })}
      >
        <TabsList>
          <TabsTrigger value="suites">
            Test Suites <TabCount total={suiteTotal} data-cy="suites-tab-count" />
          </TabsTrigger>
          <TabsTrigger value="runs" data-tour="runs-tab-trigger">
            Test Runs <TabCount pending={runPending} total={runTotal} data-cy="runs-tab-count" />
          </TabsTrigger>
          <TabsTrigger value="guides" data-cy="project-tab-guides">Testing Guides</TabsTrigger>
          <TabsTrigger value="flow-videos" data-cy="project-tab-flow-videos">
            Flow Videos <TabCount total={flowVideos.length} data-cy="flow-videos-tab-count" />
            {flowNews.newCount > 0 && (
              <span
                className="rounded-full bg-primary px-1.5 text-xs font-medium tabular-nums text-primary-foreground"
                title={`${flowNews.newCount} new since you last opened this tab`}
                data-cy="flow-videos-tab-new"
              >
                {flowNews.newCount} new
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="feature-requests">
            Feature Requests{" "}
            <TabCount pending={featureRequestPending} total={featureRequestTotal} data-cy="feature-requests-tab-count" />
          </TabsTrigger>
          <TabsTrigger value="bugs">
            Bug Fixes <TabCount pending={bugPending} total={bugTotal} data-cy="bugs-tab-count" />
          </TabsTrigger>
          <TabsTrigger value="feedback" data-tour="feedback-tab-trigger">
            Tickets <TabCount pending={ticketPending} total={ticketTotal} data-cy="tickets-tab-count" />
          </TabsTrigger>
          {canSeeSla && (
            <TabsTrigger value="sla" className="gap-1.5" data-cy="project-tab-sla">
              <Gauge className="size-3.5" /> SLA
            </TabsTrigger>
          )}
          <TabsTrigger value="live-chat">Live Chat</TabsTrigger>
        </TabsList>
        <TabsContent value="suites" className="mt-4">
          <SuitesTab
            projectId={projectId}
            projectName={project?.name ?? ""}
            canManage={canManage}
            breakdown={breakdownMap}
          />
        </TabsContent>
        <TabsContent value="runs" className="mt-4">
          <RunsTab projectId={projectId} canManage={canManage} />
        </TabsContent>
        <TabsContent value="guides" className="mt-4">
          {activeTab === "guides" && <GuidesTab projectId={projectId} />}
        </TabsContent>
        <TabsContent value="flow-videos" className="mt-4">
          {activeTab === "flow-videos" && <FlowVideosTab projectId={projectId} canManage={canManage} userId={user?.id} isNew={flowNews.isNew} />}
        </TabsContent>
        <TabsContent value="feature-requests" className="mt-4">
          <FeatureRequestsTab projectId={projectId} canManage={canManage} />
        </TabsContent>
        <TabsContent value="bugs" className="mt-4">
          <BugsTab projectId={projectId} canManage={canManage} />
        </TabsContent>
        <TabsContent value="feedback" className="mt-4">
          <FeedbackTab projectId={projectId} canManage={canManage} />
        </TabsContent>
        {canSeeSla && (
          <TabsContent value="sla" className="mt-4">
            {activeTab === "sla" && <SlaDashboard projectId={projectId} />}
          </TabsContent>
        )}
        <TabsContent value="live-chat" className="mt-4">
          <LiveChatTab projectId={projectId} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
