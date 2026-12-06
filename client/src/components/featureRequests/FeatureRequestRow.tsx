import { memo } from "react"
import { useNavigate } from "react-router-dom"
import { MessageSquare } from "lucide-react"
import { TableCell, TableRow } from "@/components/ui/table"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { PresenceDot } from "@/components/shared/PresenceDot"
import { FeatureRequestStatusSelect } from "@/components/featureRequests/FeatureRequestStatusSelect"
import { VoteButton } from "@/components/featureRequests/VoteButton"
import { PriorityInput } from "@/components/featureRequests/PriorityInput"
import { RepeatBadges } from "@/components/tickets/RepeatBadges"
import { cn } from "@/lib/utils"
import type { FeatureRequest } from "@/types/featureRequest.types"
import type { TicketLinkSummary } from "@/types/ticketLink.types"
import type { LatestFeatureAssessment } from "@/types/featureAssessment.types"
import { FeatureFitBadge } from "@/components/featureRequests/FeatureFit"

const initials = (name: string) =>
  name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase()

export const FeatureRequestRow = memo(function FeatureRequestRow({
  request,
  links,
  canManage,
  currentUserId,
  reportersChangeStatus = false,
  fit,
  selected = false,
  onToggleSelect,
}: {
  request: FeatureRequest
  links?: TicketLinkSummary
  canManage: boolean
  currentUserId?: string
  reportersChangeStatus?: boolean
  // The latest Feature Fit analysis from VS Code, if any.
  fit?: LatestFeatureAssessment
  selected?: boolean
  onToggleSelect?: (id: string) => void
}) {
  const navigate = useNavigate()
  const isRejected = request.status === "rejected"
  const isSubmitter = Boolean(currentUserId) && request.submittedBy?.id === currentUserId

  return (
    <TableRow
      data-cy="feature-request-card"
      className={cn(
        "cursor-pointer border-l-2 border-l-transparent",
        request.priority != null && "border-l-primary bg-primary/5 hover:bg-primary/10",
        selected && "bg-primary/5"
      )}
      onClick={() => navigate(`/projects/${request.projectId}/feature-requests/${request.id}`)}
    >
      {canManage && (
        <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
          <span
            title={
              isRejected
                ? "Rejected requests must be reopened before assigning someone"
                : undefined
            }
          >
            <Checkbox
              checked={selected}
              disabled={isRejected}
              onCheckedChange={() => !isRejected && onToggleSelect?.(request.id)}
              aria-label={`Select ${request.title}`}
              data-cy="fr-select-row"
            />
          </span>
        </TableCell>
      )}
      {/* The priority input owns its own click/typing, so the cell must not navigate. */}
      <TableCell onClick={(e) => e.stopPropagation()}>
        <PriorityInput requestId={request.id} priority={request.priority} canManage={canManage} />
      </TableCell>
      {/* The vote control owns its own click, so the cell must not navigate. */}
      <TableCell onClick={(e) => e.stopPropagation()}>
        <VoteButton requestId={request.id} upvoteCount={request.upvoteCount} hasVoted={request.hasVoted} compact />
      </TableCell>
      <TableCell className="font-mono text-xs text-muted-foreground">{request.referenceCode}</TableCell>
      <TableCell className="max-w-sm whitespace-normal">
        <p className="font-medium leading-snug">{request.title}</p>
        <p className="line-clamp-1 text-xs text-muted-foreground">{request.description}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1 empty:hidden">
          <FeatureFitBadge assessment={fit} />
          <RepeatBadges summary={links} />
        </div>
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <FeatureRequestStatusSelect
          request={request}
          canManage={canManage}
          submitterCanMoveStatus={isSubmitter && reportersChangeStatus}
          currentUserId={currentUserId}
        />
      </TableCell>
      <TableCell>
        {request.category || request.module ? (
          <div className="flex flex-wrap gap-1">
            {request.category && <Badge variant="outline">{request.category}</Badge>}
            {request.module && <Badge variant="outline" className="text-muted-foreground">{request.module}</Badge>}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">{request.submittedBy?.name ?? "—"}</TableCell>
      <TableCell>
        {request.assignedTo ? (
          <div className="flex items-center gap-2">
            <div className="relative shrink-0">
              <Avatar className="size-6">
                <AvatarFallback className="text-[10px]">{initials(request.assignedTo.name)}</AvatarFallback>
              </Avatar>
              <PresenceDot userId={request.assignedTo.id} className="absolute -bottom-0.5 -right-0.5 size-2" />
            </div>
            <span className="text-sm">{request.assignedTo.name}</span>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        <span className="flex items-center gap-1 tabular-nums">
          <MessageSquare className="size-3" /> {request.commentCount}
        </span>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {new Date(request.createdAt).toLocaleDateString()}
      </TableCell>
    </TableRow>
  )
})
