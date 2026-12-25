// External feedback triage tab: submissions from the project's public form,
// tracked through the support lifecycle. Admins manage the shareable link and
// the project's client companies (whose IT support pre-triages feedback);
// admins, team leads, and each item's assignee(s) can move feedback through
// the workflow (the external contact is emailed on every stage change) — only
// admins/team leads can reassign who's on it.
import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Copy, Link2, Link2Off, MessageSquareHeart, MoreHorizontal, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { ClearFiltersButton } from "@/components/shared/ClearFiltersButton"
import { BulkAssignBar } from "@/components/shared/BulkAssignBar"
import { BulkDeleteDialog, type PendingDelete } from "@/components/shared/BulkDeleteDialog"
import { FeedbackManageDialog } from "@/components/feedback/FeedbackManageDialog"
import { FeedbackStatusSelect } from "@/components/feedback/FeedbackStatusSelect"
import { ClientCompaniesCard } from "@/components/feedback/ClientCompaniesCard"
import { RepeatBadges } from "@/components/tickets/RepeatBadges"
import { TicketDiagnosisBadge } from "@/components/feedback/TicketDiagnosis"
import {
  useBulkAssignFeedback,
  useBulkDeleteFeedback,
  useDeleteFeedback,
  useFeedback,
  useSetFeedbackLink,
} from "@/hooks/useFeedback"
import { useProject } from "@/hooks/useProjects"
import { useTicketLinkSummary } from "@/hooks/useTicketLinks"
import { useLatestTicketDiagnoses } from "@/hooks/useTicketDiagnoses"
import { useAuth } from "@/contexts/AuthContext"
import { withSelfAssignable } from "@/lib/projectAssignees"
import { cn } from "@/lib/utils"
import { ApiError } from "@/transport/http"
import {
  FEEDBACK_SEVERITY_LABELS,
  FEEDBACK_STATUS_OPTIONS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_TYPE_LABELS,
  type Feedback,
  type FeedbackSeverity,
  type FeedbackStatus,
} from "@/types/feedback.types"

const SEVERITY_VARIANT: Record<FeedbackSeverity, "default" | "secondary" | "outline" | "destructive"> = {
  low: "outline",
  medium: "secondary",
  high: "default",
  critical: "destructive",
}

interface Props {
  projectId: string
  canManage: boolean
}

export function FeedbackTab({ projectId, canManage }: Props) {
  const { user, can } = useAuth()
  // Enabling or rotating the public form link is the project's team lead's call
  // (or a holder of project.manageall) -- exactly what canManage already says.
  const canConfigureForm = canManage
  // A client company belongs to the project, so managing one is the team lead's
  // call too (canManage), not a platform permission.
  const canManageCompanies = canManage
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [managing, setManaging] = useState<Feedback | null>(null)
  const [deleting, setDeleting] = useState<Feedback | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  useEffect(() => setSelectedIds(new Set()), [projectId])

  const { data: project } = useProject(projectId)
  const { data, isLoading } = useFeedback({
    projectId,
    page,
    limit: 20,
    status: statusFilter === "all" ? undefined : (statusFilter as FeedbackStatus),
  })
  const setLink = useSetFeedbackLink()
  const deleteFeedback = useDeleteFeedback()
  const bulkAssign = useBulkAssignFeedback()
  const bulkDelete = useBulkDeleteFeedback()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>({ ids: [], hidden: 0 })

  const items = data?.data ?? []
  const meta = data?.meta
  // "Reported 3×" / "Repeat" badges for the tickets on this page.
  const { data: linkSummary } = useTicketLinkSummary(projectId, "feedback", items.map((i) => i.id))
  // Code diagnoses from the VS Code extension (nothing on an older server).
  const { data: diagnoses } = useLatestTicketDiagnoses(projectId)

  // A link from another ticket arrives as ?ticket=TKT-… — tickets have no page of
  // their own, so open the one it names in its manage dialog, then drop the param.
  const [searchParams, setSearchParams] = useSearchParams()
  const ticketParam = searchParams.get("ticket")
  const { data: linked } = useFeedback(
    { projectId, search: ticketParam ?? undefined, limit: 1 },
    Boolean(ticketParam)
  )
  useEffect(() => {
    if (!ticketParam || !linked) return
    const target = linked.data[0]
    if (!target) {
      toast.error("That ticket could not be found")
    } else if (canManage || target.assignees.some((a) => a.id === user?.id)) {
      setManaging(target)
    } else {
      toast.info("Only the ticket's assignee or the project's team lead can open it")
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete("ticket")
        return next
      },
      { replace: true }
    )
  }, [ticketParam, linked, canManage, user?.id, setSearchParams])

  const publicUrl = useMemo(
    () =>
      project?.feedbackToken
        ? `${window.location.origin}/feedback/${project.feedbackToken}`
        : null,
    [project?.feedbackToken]
  )

  const toggleLink = (enabled: boolean) => {
    setLink.mutate(
      { projectId, enabled },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
        onSuccess: ({ feedbackToken }) =>
          toast.success(feedbackToken ? "Public ticket form enabled" : "Public ticket form disabled"),
      }
    )
  }

  const toggleExtension = (extensionReports: boolean) => {
    setLink.mutate(
      { projectId, extensionReports },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
        onSuccess: (res) =>
          toast.success(
            res.extensionReports
              ? "Customers can now report from the browser extension"
              : "Customers can no longer report from the browser extension"
          ),
      }
    )
  }

  const copyLink = () => {
    if (!publicUrl) return
    navigator.clipboard.writeText(publicUrl)
    toast.success("Link copied — embed it in your application")
  }

  const assignable = withSelfAssignable(project?.members ?? [], user, can("project.manageall"))
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const pageIds = items.map((fb) => fb.id)
  const selectedOnPage = pageIds.filter((id) => selectedIds.has(id)).length
  const allPageSelected = pageIds.length > 0 && selectedOnPage === pageIds.length
  const somePageSelected = selectedOnPage > 0 && !allPageSelected
  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allPageSelected) {
        for (const id of pageIds) next.delete(id)
      } else {
        for (const id of pageIds) next.add(id)
      }
      return next
    })
  }

  const hasPreAssignedStage = items.some(
    (fb) => selectedIds.has(fb.id) && (fb.status === "logged" || fb.status === "acknowledged")
  )

  const handleBulkAssign = (assignedToId: string, mode: "set" | "add") => {
    const ids = Array.from(selectedIds)
    const targetName = assignable.find((m) => m.id === assignedToId)?.name ?? "team member"
    bulkAssign.mutate(
      { ids, assignedToId, mode },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to assign tickets"),
        onSuccess: () => {
          toast.success(
            ids.length === 1
              ? `Assigned 1 ticket to ${targetName}`
              : `Assigned ${ids.length} tickets to ${targetName}`
          )
          setSelectedIds(new Set())
        },
      }
    )
  }

  const askToDelete = () => {
    setPendingDelete({ ids: Array.from(selectedIds), hidden: selectedIds.size - selectedOnPage })
    setConfirmDelete(true)
  }
  const handleBulkDelete = () => {
    const { ids } = pendingDelete
    bulkDelete.mutate(ids, {
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to delete tickets"),
      onSuccess: () => {
        toast.success(ids.length === 1 ? "Deleted 1 ticket" : `Deleted ${ids.length} tickets`)
        setSelectedIds(new Set())
        setConfirmDelete(false)
        // The last page may have just emptied.
        if (page > 1 && selectedOnPage === pageIds.length) setPage(page - 1)
      },
    })
  }

  const colSpan = canManage ? 8 : 7

  return (
    <div className="space-y-4">
      {canConfigureForm && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquareHeart className="size-4 text-primary" /> Public ticket form
            </CardTitle>
            <CardDescription>
              Share (or embed) this link in your application so end users — even those not on
              ServiceDesk4u — can raise feature requests, bugs and complaints. They'll receive email
              updates as you progress each item.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            {publicUrl ? (
              <>
                <code className="max-w-full truncate rounded bg-muted px-2 py-1 text-xs">{publicUrl}</code>
                <Button size="sm" variant="outline" onClick={copyLink}>
                  <Copy className="mr-1 size-3.5" /> Copy link
                </Button>
                <Button size="sm" variant="ghost" onClick={() => toggleLink(false)} disabled={setLink.isPending}>
                  <Link2Off className="mr-1 size-3.5" /> Disable
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => toggleLink(true)} disabled={setLink.isPending}>
                <Link2 className="mr-1 size-3.5" /> Enable public form
              </Button>
            )}
            {publicUrl && (
              <label className="flex w-full items-start gap-2 pt-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={Boolean(project?.extensionReports)}
                  disabled={setLink.isPending}
                  onCheckedChange={(v) => toggleExtension(v === true)}
                />
                <span>
                  <span className="font-medium">Let customers report from the ServiceDesk4u browser extension</span>
                  <span className="block text-xs text-muted-foreground">
                    No account needed: they give their name, email and phone, report a bug (with a screenshot and the
                    page's errors), a feature request or a complaint, and can write it up with AI on your
                    organisation's AI key. It lands here.{" "}
                    {project?.sites?.length
                      ? `Customers on ${project.sites.join(", ")} are matched to this product automatically; anyone else pastes the link above.`
                      : "Add the product's websites on the project page so customers are matched automatically; until then they paste the link above."}
                  </span>
                </span>
              </label>
            )}
          </CardContent>
        </Card>
      )}

      {canManageCompanies && <ClientCompaniesCard projectId={projectId} />}

      <div className="flex flex-wrap items-center gap-2">
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1) }}>
          <SelectTrigger className="w-full sm:w-56" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {FEEDBACK_STATUS_OPTIONS.map((s) => (
              <SelectItem key={s} value={s}>{FEEDBACK_STATUS_LABELS[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ClearFiltersButton
          active={statusFilter !== "all"}
          onClick={() => { setStatusFilter("all"); setPage(1) }}
        />
      </div>

      {canManage && (
        <BulkAssignBar
          selectedCount={selectedIds.size}
          noun={{ singular: "ticket", plural: "tickets" }}
          members={assignable}
          loading={bulkAssign.isPending}
          allowAddMode
          hint={hasPreAssignedStage ? "Logged or acknowledged tickets will move to Assigned" : null}
          onAssign={handleBulkAssign}
          onClear={() => setSelectedIds(new Set())}
          onDelete={askToDelete}
          dataCyPrefix="tickets-bulk-assign"
        />
      )}

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {canManage && (
                <TableHead className="w-10">
                  <Checkbox
                    checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
                    disabled={items.length === 0}
                    onCheckedChange={toggleSelectPage}
                    aria-label="Select all tickets on this page"
                    data-cy="ticket-select-all"
                  />
                </TableHead>
              )}
              <TableHead className="w-28">Ref</TableHead>
              <TableHead>Ticket</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>From</TableHead>
              <TableHead className="w-36">Assigned to</TableHead>
              <TableHead className="w-24">Received</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={colSpan} className="h-24 text-center text-sm text-muted-foreground">
                  Loading tickets…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && items.length === 0 && (
              <TableRow>
                <TableCell colSpan={colSpan} className="h-24 text-center text-sm text-muted-foreground">
                  No tickets yet{statusFilter !== "all" ? " for this status" : ""}.
                </TableCell>
              </TableRow>
            )}
            {items.map((fb) => {
              const canManageItem = canManage || fb.assignees.some((a) => a.id === user?.id)
              const isSelected = selectedIds.has(fb.id)
              return (
                // The whole row opens the ticket, like a bug row. Cells with their own
                // controls keep their clicks (menus they open bubble through here too).
                <TableRow
                  key={fb.id}
                  data-cy="ticket-row"
                  className={cn(canManageItem && "cursor-pointer", isSelected && "bg-primary/5")}
                  onClick={canManageItem ? () => setManaging(fb) : undefined}
                >
                  {canManage && (
                    <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelect(fb.id)}
                        aria-label={`Select ${fb.title}`}
                        data-cy="ticket-select-row"
                      />
                    </TableCell>
                  )}
                  <TableCell className="font-mono text-xs text-muted-foreground">{fb.ticketCode}</TableCell>
                  <TableCell className="max-w-xs whitespace-normal">
                    <div className="flex items-center gap-1.5">
                      <p className="font-medium leading-snug">{fb.title}</p>
                      {fb.attachments.length > 0 && (
                        <span
                          className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground"
                          title={`${fb.attachments.length} attachment${fb.attachments.length === 1 ? "" : "s"}`}
                        >
                          {fb.attachments.length} 📎
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{fb.description}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Badge variant="outline" className="text-[10px]">{FEEDBACK_TYPE_LABELS[fb.type]}</Badge>
                      {fb.severity && (
                        <Badge variant={SEVERITY_VARIANT[fb.severity]} className="text-[10px]">
                          {FEEDBACK_SEVERITY_LABELS[fb.severity]}
                        </Badge>
                      )}
                      {fb.suiteName && (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">{fb.suiteName}</Badge>
                      )}
                      {fb.clientCompanyName && (
                        <Badge variant="secondary" className="text-[10px]">via {fb.clientCompanyName} IT</Badge>
                      )}
                      {fb.channel === "whatsapp" && (
                        <Badge variant="secondary" className="text-[10px]">via WhatsApp</Badge>
                      )}
                      {fb.channel === "extension" && (
                        <Badge variant="secondary" className="text-[10px]">via browser extension</Badge>
                      )}
                      <RepeatBadges summary={linkSummary?.[fb.id]} />
                      <TicketDiagnosisBadge diagnosis={diagnoses?.[fb.id]} />
                    </div>
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <FeedbackStatusSelect feedback={fb} canChangeStatus={canManageItem} />
                  </TableCell>
                  <TableCell className="max-w-40 text-sm">
                    <p className="truncate">{fb.submitterName}</p>
                    <p
                      className="truncate text-xs text-muted-foreground"
                      title={fb.submitterPhone ? `${fb.submitterEmail} · ${fb.submitterPhone}` : fb.submitterEmail}
                    >
                      {fb.submitterEmail || "No email"}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-36 truncate text-sm text-muted-foreground">
                    {fb.assignees.length > 0 ? fb.assignees.map((a) => a.name).join(", ") : "—"}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(fb.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    {canManageItem && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="Ticket actions">
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setManaging(fb)}>Manage</DropdownMenuItem>
                          {canManage && (
                            <DropdownMenuItem variant="destructive" onClick={() => setDeleting(fb)}>
                              <Trash2 className="size-3.5" /> Delete
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!meta.hasPrev} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">Page {meta.page} of {meta.totalPages}</span>
          <Button variant="outline" size="sm" disabled={!meta.hasNext} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}

      <FeedbackManageDialog
        feedback={managing}
        projectName={project?.name ?? managing?.projectName}
        members={project?.members ?? []}
        canReassign={canManage}
        onOpenChange={(o) => !o && setManaging(null)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete ticket"
        description={`"${deleting?.title}" will be permanently removed. This cannot be undone.`}
        confirmLabel="Delete"
        loading={deleteFeedback.isPending}
        onConfirm={() =>
          deleting &&
          deleteFeedback.mutate(deleting.id, {
            onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed"),
            onSuccess: () => {
              toast.success("Ticket deleted")
              setDeleting(null)
              // A deleted ticket left ticked would fail the next bulk action.
              setSelectedIds((prev) => {
                const next = new Set(prev)
                next.delete(deleting.id)
                return next
              })
            },
          })
        }
      />

      <BulkDeleteDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        pending={pendingDelete}
        noun={{ singular: "ticket", plural: "tickets" }}
        permanent
        loading={bulkDelete.isPending}
        onConfirm={handleBulkDelete}
      />
    </div>
  )
}
