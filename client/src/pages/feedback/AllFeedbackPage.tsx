// pages/feedback/AllFeedbackPage.tsx — every feedback item across all projects
// the viewer can access (superadmin: all orgs, admin: own org, user: member
// projects), in one filterable list — no per-project clicking. Items still in
// a client company's IT queue are excluded by the backend until escalated.
import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { MessageSquareHeart, MoreHorizontal, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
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
import { BulkAssignBar } from "@/components/shared/BulkAssignBar"
import { BulkDeleteDialog, type PendingDelete } from "@/components/shared/BulkDeleteDialog"
import { FeedbackManageDialog } from "@/components/feedback/FeedbackManageDialog"
import { FeedbackStatusSelect } from "@/components/feedback/FeedbackStatusSelect"
import {
  useBulkAssignFeedback,
  useBulkDeleteFeedback,
  useDeleteFeedback,
  useFeedback,
} from "@/hooks/useFeedback"
import { useProject, useProjects } from "@/hooks/useProjects"
import { useDebounce } from "@/hooks/useDebounce"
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
  type FeedbackType,
} from "@/types/feedback.types"

const SEVERITY_VARIANT: Record<FeedbackSeverity, "default" | "secondary" | "outline" | "destructive"> = {
  low: "outline",
  medium: "secondary",
  high: "default",
  critical: "destructive",
}

export default function AllFeedbackPage() {
  const { user, can } = useAuth()
  const [projectFilter, setProjectFilter] = useState<string>("all")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  // ?q= pre-fills the search — how the SLA dashboard drill-down deep-links a
  // ticket here by its TKT code.
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState(searchParams.get("q") ?? "")
  const [page, setPage] = useState(1)
  const [managing, setManaging] = useState<Feedback | null>(null)
  const [deleting, setDeleting] = useState<Feedback | null>(null)
  // Maps selected ticket id -> its projectId so cross-product selections can be detected.
  const [selectedProjects, setSelectedProjects] = useState<Map<string, string>>(new Map())

  // A second deep link while already on this page changes the URL but not the
  // state initialised from it — global search lands here repeatedly, so follow it.
  const deepLinkedQuery = searchParams.get("q")
  useEffect(() => {
    if (deepLinkedQuery === null) return
    setSearch(deepLinkedQuery)
    setPage(1)
  }, [deepLinkedQuery])

  const debouncedSearch = useDebounce(search, 300)
  const { data: projectsData } = useProjects({ limit: 100 })
  const projects = projectsData?.data ?? []

  const { data, isLoading } = useFeedback({
    projectId: projectFilter === "all" ? undefined : projectFilter,
    page,
    limit: 20,
    status: statusFilter === "all" ? undefined : (statusFilter as FeedbackStatus),
    type: typeFilter === "all" ? undefined : (typeFilter as FeedbackType),
    search: debouncedSearch || undefined,
  })
  const deleteFeedback = useDeleteFeedback()
  const bulkAssign = useBulkAssignFeedback()
  const bulkDelete = useBulkDeleteFeedback()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>({ ids: [], hidden: 0 })

  const items = data?.data ?? []
  const meta = data?.meta

  // The manage dialog needs the item's project members for reassignment —
  // loaded lazily for the project of the item being managed.
  const { data: managingProject } = useProject(managing?.projectId ?? "")

  const uniqueSelectedProjects = useMemo(
    () => new Set(selectedProjects.values()),
    [selectedProjects]
  )
  const singleBulkProjectId =
    uniqueSelectedProjects.size === 1 ? [...uniqueSelectedProjects][0] : ""
  const { data: bulkProject } = useProject(singleBulkProjectId)
  const bulkAssignable = withSelfAssignable(
    bulkProject?.members ?? [],
    user,
    can("project.manageall")
  )

  const canBulkSelect = items.some((fb) => Boolean(fb.canManage)) || selectedProjects.size > 0
  const manageableOnPage = items.filter((fb) => Boolean(fb.canManage))
  const selectedOnPage = manageableOnPage.filter((fb) => selectedProjects.has(fb.id)).length
  const allPageSelected =
    manageableOnPage.length > 0 && selectedOnPage === manageableOnPage.length
  const somePageSelected = selectedOnPage > 0 && !allPageSelected

  const toggleSelect = (fb: Feedback) =>
    setSelectedProjects((prev) => {
      const next = new Map(prev)
      if (next.has(fb.id)) next.delete(fb.id)
      else next.set(fb.id, fb.projectId)
      return next
    })

  const toggleSelectPage = () =>
    setSelectedProjects((prev) => {
      const next = new Map(prev)
      if (allPageSelected) {
        for (const fb of manageableOnPage) next.delete(fb.id)
      } else {
        for (const fb of manageableOnPage) next.set(fb.id, fb.projectId)
      }
      return next
    })

  const hasPreAssignedStage = items.some(
    (fb) => selectedProjects.has(fb.id) && (fb.status === "logged" || fb.status === "acknowledged")
  )

  const handleBulkAssign = (assignedToId: string, mode: "set" | "add") => {
    const ids = Array.from(selectedProjects.keys())
    const targetName = bulkAssignable.find((m) => m.id === assignedToId)?.name ?? "team member"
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
          setSelectedProjects(new Map())
        },
      }
    )
  }

  const askToDelete = () => {
    setPendingDelete({
      ids: Array.from(selectedProjects.keys()),
      hidden: selectedProjects.size - selectedOnPage,
    })
    setConfirmDelete(true)
  }
  const handleBulkDelete = () => {
    const { ids } = pendingDelete
    bulkDelete.mutate(ids, {
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to delete tickets"),
      onSuccess: () => {
        toast.success(ids.length === 1 ? "Deleted 1 ticket" : `Deleted ${ids.length} tickets`)
        setSelectedProjects(new Map())
        setConfirmDelete(false)
        // The last page may have just emptied.
        if (page > 1 && selectedOnPage === items.length) setPage(page - 1)
      },
    })
  }

  const colSpan = canBulkSelect ? 8 : 7

  const hasFilters =
    projectFilter !== "all" || statusFilter !== "all" || typeFilter !== "all" || search !== ""

  const clearFilters = () => {
    setProjectFilter("all")
    setStatusFilter("all")
    setTypeFilter("all")
    setSearch("")
    setPage(1)
  }

  const projectName = useMemo(() => {
    const map = new Map(projects.map((p) => [p.id, p.name]))
    return (fb: Feedback) => fb.projectName ?? map.get(fb.projectId) ?? null
  }, [projects])

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <MessageSquareHeart className="size-6 text-primary" /> All tickets
        </h1>
        <p className="text-sm text-muted-foreground">
          Tickets raised across every product you have access to — filter by product, status,
          or type instead of opening each project.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={projectFilter} onValueChange={(v) => { setProjectFilter(v); setPage(1) }}>
          <SelectTrigger aria-label="Project" className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All products</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1) }}>
          <SelectTrigger aria-label="Status" className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {FEEDBACK_STATUS_OPTIONS.map((s) => (
              <SelectItem key={s} value={s}>{FEEDBACK_STATUS_LABELS[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPage(1) }}>
          <SelectTrigger aria-label="Type" className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {Object.entries(FEEDBACK_TYPE_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative w-full sm:w-56">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="w-full pl-8"
            placeholder="Search title or email…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          />
        </div>
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>Clear</Button>
        )}
      </div>

      {canBulkSelect && (
        <BulkAssignBar
          selectedCount={selectedProjects.size}
          noun={{ singular: "ticket", plural: "tickets" }}
          members={bulkAssignable}
          loading={bulkAssign.isPending}
          allowAddMode
          blockedReason={
            uniqueSelectedProjects.size > 1
              ? "Select tickets from one product at a time to assign them together."
              : null
          }
          hint={hasPreAssignedStage ? "Logged or acknowledged tickets will move to Assigned" : null}
          onAssign={handleBulkAssign}
          onClear={() => setSelectedProjects(new Map())}
          onDelete={askToDelete}
          dataCyPrefix="all-tickets-bulk-assign"
        />
      )}

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {canBulkSelect && (
                <TableHead className="w-10">
                  <Checkbox
                    checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
                    disabled={manageableOnPage.length === 0}
                    onCheckedChange={toggleSelectPage}
                    aria-label="Select all manageable tickets on this page"
                    data-cy="all-tickets-select-all"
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
                  No tickets found{hasFilters ? " for these filters" : ""}.
                </TableCell>
              </TableRow>
            )}
            {items.map((fb) => {
              // canManage comes from the server: admin/superadmin, or this
              // ticket's project's team lead (see FeedbackService.fetchFeedback).
              // An assignee who is neither can still drive status/notes, just
              // not reassign or delete — same split as the project Tickets tab.
              const canManageProject = Boolean(fb.canManage)
              const canManageItem = canManageProject || fb.assignees.some((a) => a.id === user?.id)
              const isSelected = selectedProjects.has(fb.id)
              return (
                // The whole row opens the ticket, like a bug row. Cells with their own
                // controls keep their clicks (menus they open bubble through here too).
                <TableRow
                  key={fb.id}
                  data-cy="ticket-row"
                  className={cn(canManageItem && "cursor-pointer", isSelected && "bg-primary/5")}
                  onClick={canManageItem ? () => setManaging(fb) : undefined}
                >
                  {canBulkSelect && (
                    <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                      <span
                        title={
                          canManageProject
                            ? undefined
                            : "Only admins or this product's team lead can reassign or delete tickets"
                        }
                      >
                        <Checkbox
                          checked={isSelected}
                          disabled={!canManageProject}
                          onCheckedChange={() => canManageProject && toggleSelect(fb)}
                          aria-label={`Select ${fb.title}`}
                          data-cy="all-tickets-select-row"
                        />
                      </span>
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
                      {projectName(fb) && (
                        <Badge variant="outline" className="border-primary/40 text-[10px]">{projectName(fb)}</Badge>
                      )}
                      <Badge variant="outline" className="text-[10px]">{FEEDBACK_TYPE_LABELS[fb.type]}</Badge>
                      {fb.severity && (
                        <Badge variant={SEVERITY_VARIANT[fb.severity]} className="text-[10px]">
                          {FEEDBACK_SEVERITY_LABELS[fb.severity]}
                        </Badge>
                      )}
                      {fb.clientCompanyName && (
                        <Badge variant="secondary" className="text-[10px]">via {fb.clientCompanyName} IT</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <FeedbackStatusSelect feedback={fb} canChangeStatus={canManageItem} />
                  </TableCell>
                  <TableCell className="max-w-40 text-sm">
                    <p className="truncate">{fb.submitterName}</p>
                    <p className="truncate text-xs text-muted-foreground" title={fb.submitterEmail}>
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
                          {canManageItem && (
                            <DropdownMenuItem onClick={() => setManaging(fb)}>Manage</DropdownMenuItem>
                          )}
                          {canManageProject && (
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
        projectName={managing ? projectName(managing) ?? managingProject?.name : null}
        members={managingProject?.members ?? []}
        canReassign={Boolean(managing?.canManage)}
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
              setSelectedProjects((prev) => {
                const next = new Map(prev)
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
