import { useState } from "react"
import { Link, Navigate, useNavigate, useParams } from "react-router-dom"
import { ArrowRightLeft, ChevronLeft, Pencil, SlidersHorizontal, Trash2, ExternalLink, Share2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { PageLoader } from "@/components/shared/PageLoader"
import { ItemUnavailable } from "@/components/shared/ItemUnavailable"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { FeatureRequestStatusBadge } from "@/components/shared/StatusBadge"
import { ProjectBadge } from "@/components/shared/ProjectBadge"
import { VoteButton } from "@/components/featureRequests/VoteButton"
import { StatusUpdateDialog } from "@/components/featureRequests/StatusUpdateDialog"
import { FeatureRequestFormDialog } from "@/components/featureRequests/FeatureRequestFormDialog"
import { FeatureRequestMoveDialog } from "@/components/featureRequests/FeatureRequestMoveDialog"
import { CommentThread } from "@/components/featureRequests/CommentThread"
import { FeatureRequestAttachmentsSection } from "@/components/featureRequests/FeatureRequestAttachmentsSection"
import { RelatedTickets } from "@/components/tickets/RelatedTickets"
import { LinkedFlowVideos } from "@/components/flowVideos/LinkedFlowVideos"
import { FeatureFitPanel } from "@/components/featureRequests/FeatureFit"
import { OccurrenceBadge } from "@/components/tickets/RepeatBadges"
import { StatusTimeline } from "@/components/shared/StatusTimeline"
import {
  useFeatureRequest,
  useFeatureRequestByCode,
  useFeatureRequestHistory,
  useDeleteFeatureRequest,
} from "@/hooks/useFeatureRequests"
import { useCanManageProject, useProject } from "@/hooks/useProjects"
import { useAccessSettings } from "@/hooks/useAccess"
import { useAuth } from "@/contexts/AuthContext"
import { memberPhone, withSelfAssignable } from "@/lib/projectAssignees"
import { featureRequestDraftItem } from "@/lib/whatsappDraft"
import { WhatsAppContact, WhatsAppTeammate } from "@/components/shared/WhatsAppContact"
import { WhatsAppCount } from "@/components/shared/WhatsAppCount"
import { FEATURE_REQUEST_STATUS_META, isFeatureRequestEditable, type FeatureRequestStatus } from "@/lib/enums"
import { ApiError } from "@/transport/http"
import { LinkedText } from "@/components/shared/LinkedText"

// Done and rejected are final, so their timeline row shows no running clock.
const FINAL_STATUSES = ["done", "rejected"]

export default function FeatureRequestDetailPage() {
  const { projectId = "", id, code } = useParams()
  const navigate = useNavigate()
  const { user, can } = useAuth()
  const canManage = useCanManageProject(projectId)
  // The status dialog's assignee picker is scoped to these — same rule the API enforces.
  const { data: project } = useProject(projectId)
  // Whether this organisation lets submitters change status (Roles & access).
  const { data: accessSettings } = useAccessSettings()

  const byId = useFeatureRequest(id ?? "")
  const byCode = useFeatureRequestByCode(code ?? "")
  const { data: request, isLoading, error, refetch } = code ? byCode : byId
  const { data: history = [] } = useFeatureRequestHistory(request?.id ?? "")
  const del = useDeleteFeatureRequest()
  const [editOpen, setEditOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)

  if (isLoading) return <PageLoader />
  // Deleted since the notification, email or link to it went out (or not open to
  // this person): say so, instead of an empty page.
  if (!request) {
    return (
      <ItemUnavailable
        what="feature request"
        error={error}
        backTo={`/projects/${projectId}?tab=feature-requests`}
        backLabel={project?.name ? `Back to ${project.name}` : "Back to project"}
        onRetry={() => void refetch()}
      />
    )
  }

  // Moved to another project since this link (or notification) was made: follow it
  // there, so the project shown, its members and the permissions are the right ones.
  const projectUrl = (pid: string) =>
    code
      ? `/projects/${pid}/feature-requests/ref/${code}`
      : `/projects/${pid}/feature-requests/${request.id}`
  if (request.projectId !== projectId) return <Navigate to={projectUrl(request.projectId)} replace />

  // Submitters can fix mistakes in their own write-up and, unless the
  // organisation has turned it off, move its status; the response, assignee,
  // priority and Delete stay with admins and team leads — mirrors
  // FeatureRequestService.updateStatus.
  // What a WhatsApp message to the submitter or assignee is drafted from.
  const draftItem = featureRequestDraftItem(request, project?.name)
  const isSubmitter = Boolean(user) && request.submittedBy?.id === user?.id
  const canEdit = canManage || isSubmitter
  const submitterCanMoveStatus = isSubmitter && accessSettings?.reportersChangeStatus === true
  // Even then, the write-up is only editable while New, Under Review, or Planned.
  const writeUpEditable = isFeatureRequestEditable(request.status, request.pausedFrom)

  const handleShare = () => {
    const url = `${window.location.origin}/projects/${projectId}/feature-requests/ref/${request.referenceCode}`
    navigator.clipboard.writeText(url)
    toast.success("Link copied to clipboard")
  }

  return (
    <div className="space-y-6">
      <Link to={`/projects/${projectId}?tab=feature-requests`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> {project?.name ? `Back to ${project.name}` : "Back to project"}
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <VoteButton requestId={request.id} upvoteCount={request.upvoteCount} hasVoted={request.hasVoted} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ProjectBadge name={project?.name} to={`/projects/${projectId}?tab=feature-requests`} />
              <span className="font-mono text-xs text-muted-foreground">{request.referenceCode}</span>
              <h1 className="text-2xl font-semibold tracking-tight">{request.title}</h1>
              <FeatureRequestStatusBadge value={request.status} />
              {request.priority != null && (
                <Badge variant="outline" className="border-primary text-primary">
                  Priority {request.priority}
                </Badge>
              )}
              {request.category && <Badge variant="outline">{request.category}</Badge>}
              {request.module && <Badge variant="outline" className="text-muted-foreground">{request.module}</Badge>}
              <OccurrenceBadge type="feature_request" id={request.id} />
              <WhatsAppCount type="feature_request" id={request.id} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {request.submittedBy ? (
                <>
                  Submitted by{" "}
                  <WhatsAppContact
                    name={request.submittedBy.name}
                    userId={request.submittedBy.id}
                    phone={memberPhone(project?.members, request.submittedBy.id)}
                    role="reporter"
                    item={draftItem}
                  />
                </>
              ) : (
                "Submitted"
              )}
              {` · ${new Date(request.createdAt).toLocaleDateString()}`}
              {request.assignedTo && (
                <>
                  {" · Assigned to "}
                  <WhatsAppContact
                    name={request.assignedTo.name}
                    userId={request.assignedTo.id}
                    phone={memberPhone(project?.members, request.assignedTo.id)}
                    deactivated={request.assignedTo.deactivated}
                    role="assignee"
                    item={draftItem}
                  />
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {/* Admins and leads can message anyone on the project, e.g. before it's assigned. */}
          {canManage && <WhatsAppTeammate item={draftItem} />}
          <Button variant="outline" onClick={handleShare} data-cy="fr-share">
            <Share2 className="mr-1 size-4" /> Share
          </Button>
          {canEdit && (
            // Shown but disabled once the request moves on, so people can see why —
            // the wrapper carries the explanation because a disabled button takes no hover.
            <span
              title={
                writeUpEditable
                  ? undefined
                  : `This request is ${FEATURE_REQUEST_STATUS_META[request.status].label}, so it can no longer be edited. It can only be edited while New, Under Review, or Planned.`
              }
              data-cy="fr-edit-wrapper"
            >
              <Button
                variant="outline"
                onClick={() => setEditOpen(true)}
                disabled={!writeUpEditable}
                data-cy="fr-edit"
              >
                <Pencil className="mr-1 size-4" /> Edit
              </Button>
            </span>
          )}
          {(canManage || submitterCanMoveStatus) && (
            <Button variant="outline" onClick={() => setStatusOpen(true)} data-cy="fr-update-status">
              <SlidersHorizontal className="mr-1 size-4" /> Update status
            </Button>
          )}
          {canManage && (
            <Button variant="outline" onClick={() => setMoveOpen(true)} data-cy="fr-move">
              <ArrowRightLeft className="mr-1 size-4" /> Move
            </Button>
          )}
          {canManage && (
            <Button variant="outline" aria-label="Delete feature request" onClick={() => setDeleteOpen(true)} data-cy="fr-delete">
              <Trash2 className="mr-1 size-4 text-destructive" />
            </Button>
          )}
        </div>
      </div>

      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed"><LinkedText text={request.description} /></p>

      {request.referenceLinks.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Reference links</p>
          <ul className="space-y-1">
            {request.referenceLinks.map((link) => (
              <li key={link}>
                <a
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 break-all text-sm text-primary hover:underline"
                >
                  <ExternalLink className="size-3.5" /> {link}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {request.adminResponse && (
        <div className="rounded-lg border-l-2 border-primary bg-muted/30 p-4">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Team response</p>
          <p className="whitespace-pre-wrap break-words text-sm"><LinkedText text={request.adminResponse} /></p>
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium">Status timeline</h3>
          <StatusTimeline
            history={history}
            labelFor={(s) => FEATURE_REQUEST_STATUS_META[s as FeatureRequestStatus]?.label ?? s}
            finalStatuses={FINAL_STATUSES}
          />
        </div>
      )}

      <FeatureRequestAttachmentsSection requestId={request.id} />

      <FeatureFitPanel projectId={request.projectId} featureRequestId={request.id} />

      <RelatedTickets
        type="feature_request"
        ticketId={request.id}
        projectId={request.projectId}
        title={request.title}
      />

      <LinkedFlowVideos
        type="feature_request"
        itemId={request.id}
        projectId={request.projectId}
        referenceCode={request.referenceCode}
        title={request.title}
      />

      <Separator />

      <CommentThread requestId={request.id} canModerate={canManage} />

      <FeatureRequestFormDialog
        open={editOpen && writeUpEditable}
        onOpenChange={setEditOpen}
        projectId={projectId}
        request={request}
      />
      <StatusUpdateDialog
        open={statusOpen}
        onOpenChange={setStatusOpen}
        request={request}
        members={withSelfAssignable(project?.members ?? [], user, can("project.manageall"))}
        statusOnly={!canManage}
      />

      {canManage && (
        <FeatureRequestMoveDialog
          open={moveOpen}
          onOpenChange={setMoveOpen}
          request={request}
          currentProjectName={project?.name}
          onMoved={(newProjectId) => navigate(projectUrl(newProjectId), { replace: true })}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete feature request"
        description={`"${request.title}" will be removed.`}
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() =>
          del.mutate(request.id, {
            onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
            onSuccess: () => {
              toast.success("Feature request deleted")
              navigate(`/projects/${projectId}?tab=feature-requests`)
            },
          })
        }
      />
    </div>
  )
}
