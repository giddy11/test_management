import { useCallback, useEffect, useRef, useState } from "react"
import { Plus, Lightbulb } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { InlineLoader } from "@/components/shared/PageLoader"
import { ClearFiltersButton } from "@/components/shared/ClearFiltersButton"
import { DateRangeFilter } from "@/components/shared/DateRangeFilter"
import { SearchByInput, type SearchByOption } from "@/components/shared/SearchByInput"
import { BulkAssignBar } from "@/components/shared/BulkAssignBar"
import { BulkDeleteDialog, type PendingDelete } from "@/components/shared/BulkDeleteDialog"
import { FeatureRequestRow } from "@/components/featureRequests/FeatureRequestRow"
import { FeatureRequestFormDialog } from "@/components/featureRequests/FeatureRequestFormDialog"
import {
  useBulkAssignFeatureRequests,
  useBulkDeleteFeatureRequests,
  useFeatureRequests,
} from "@/hooks/useFeatureRequests"
import { useProject } from "@/hooks/useProjects"
import { useAccessSettings } from "@/hooks/useAccess"
import { useTicketLinkSummary } from "@/hooks/useTicketLinks"
import { useLatestFeatureAssessments } from "@/hooks/useFeatureAssessments"
import { OpportunityMatrix } from "@/components/featureRequests/FeatureFit"
import { useDebouncedSearch } from "@/hooks/useDebounce"
import { usePersistedState } from "@/hooks/usePersistedState"
import { useAuth } from "@/contexts/AuthContext"
import { withSelfAssignable } from "@/lib/projectAssignees"
import { ApiError } from "@/transport/http"
import { FEATURE_REQUEST_STATUSES, FEATURE_REQUEST_STATUS_META, type FeatureRequestStatus } from "@/lib/enums"
import type { FeatureRequestSearchField } from "@/types/featureRequest.types"

// Requests have no suite, so only these three fields are searchable.
const SEARCH_OPTIONS: SearchByOption<FeatureRequestSearchField>[] = [
  { value: "title", label: "Title", placeholder: "Search by title…" },
  { value: "reporter", label: "Reporter", placeholder: "Search by reporter name…" },
  { value: "assignee", label: "Assigned to", placeholder: "Search by assigned engineer…" },
]

export function FeatureRequestsTab({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  // Filters persist per project so they survive opening a request and coming back.
  const [searchInput, setSearchInput] = usePersistedState(`feature-requests:search:${projectId}`, "")
  const search = useDebouncedSearch(searchInput)
  const [searchBy, setSearchBy] = usePersistedState<FeatureRequestSearchField>(
    `feature-requests:searchBy:${projectId}`,
    "title"
  )
  const [status, setStatus] = usePersistedState<FeatureRequestStatus | null>(
    `feature-requests:status:${projectId}`,
    null
  )
  const [sort, setSort] = usePersistedState<"top" | "newest">(`feature-requests:sort:${projectId}`, "top")
  // Submission-date range, YYYY-MM-DD; "" = no bound.
  const [from, setFrom] = usePersistedState(`feature-requests:from:${projectId}`, "")
  const [to, setTo] = usePersistedState(`feature-requests:to:${projectId}`, "")
  // Page persists too, so coming back from a request lands on the page you left.
  const [page, setPage] = usePersistedState(`feature-requests:page:${projectId}`, 1)
  const [formOpen, setFormOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const { user, can } = useAuth()
  const { data: project } = useProject(projectId)
  const { data: accessSettings } = useAccessSettings(!canManage)
  const bulkAssign = useBulkAssignFeatureRequests()
  const bulkDelete = useBulkDeleteFeatureRequests()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>({ ids: [], hidden: 0 })

  useEffect(() => setSelectedIds(new Set()), [projectId])

  // Back to page 1 only when a filter actually changes — not on mount (that would
  // throw away the restored page) and not when switching projects.
  const filterKey = JSON.stringify([projectId, search, searchBy, from, to])
  const prevFilterKey = useRef(filterKey)
  useEffect(() => {
    const prev = prevFilterKey.current
    prevFilterKey.current = filterKey
    if (prev === filterKey) return
    if (JSON.parse(prev)[0] !== projectId) return
    setPage(1)
  }, [filterKey, projectId, setPage])

  const { data, isLoading, isError, error } = useFeatureRequests(projectId, {
    page,
    limit: 20,
    status: status ?? undefined,
    sort,
    search: search || undefined,
    // Only meaningful alongside a search term — omitted otherwise so switching
    // the picker on an empty box doesn't trigger a refetch.
    searchBy: search ? searchBy : undefined,
    from: from || undefined,
    to: to || undefined,
  })
  const requests = data?.data ?? []
  // A restored page can be past the end if requests were removed meanwhile.
  const totalPages = data?.meta?.totalPages
  useEffect(() => {
    if (totalPages && page > totalPages) setPage(totalPages)
  }, [totalPages, page, setPage])
  // "Reported 3×" / "Repeat" badges for the requests on this page.
  const { data: linkSummary } = useTicketLinkSummary(projectId, "feature_request", requests.map((r) => r.id))
  // Feature Fit scores from VS Code, for the badges and the opportunity matrix.
  const { data: fitByRequest } = useLatestFeatureAssessments(projectId)

  const filterValue = (v: string) => (v === "all" ? null : v)
  // Sort isn't a filter (it doesn't narrow the list), so clearing leaves it alone.
  const filtersActive = Boolean(searchInput || status || from || to)
  const clearFilters = () => {
    setSearchInput("")
    setSearchBy("title")
    setStatus(null)
    setFrom("")
    setTo("")
    setPage(1)
  }

  const assignable = withSelfAssignable(project?.members ?? [], user, can("project.manageall"))
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const pageIds = requests.map((r) => r.id)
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

  const hasSelectedNew = requests.some((r) => selectedIds.has(r.id) && r.status === "new")
  // A rejected request can be deleted but not assigned.
  const hasSelectedRejected = requests.some((r) => selectedIds.has(r.id) && r.status === "rejected")
  const handleBulkAssign = (assignedToId: string) => {
    const ids = Array.from(selectedIds)
    const targetName = assignable.find((m) => m.id === assignedToId)?.name ?? "team member"
    bulkAssign.mutate(
      { ids, assignedToId },
      {
        onError: (e) =>
          toast.error(e instanceof ApiError ? e.message : "Failed to assign feature requests"),
        onSuccess: () => {
          toast.success(
            ids.length === 1
              ? `Assigned 1 feature request to ${targetName}`
              : `Assigned ${ids.length} feature requests to ${targetName}`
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
      onError: (e) =>
        toast.error(e instanceof ApiError ? e.message : "Failed to delete feature requests"),
      onSuccess: () => {
        toast.success(
          ids.length === 1 ? "Deleted 1 feature request" : `Deleted ${ids.length} feature requests`
        )
        setSelectedIds(new Set())
        setConfirmDelete(false)
      },
    })
  }

  const colSpan = canManage ? 11 : 10

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchByInput
          options={SEARCH_OPTIONS}
          field={searchBy}
          onFieldChange={setSearchBy}
          value={searchInput}
          onValueChange={setSearchInput}
          className="sm:w-80"
        />
        <Select
          value={status ?? "all"}
          onValueChange={(v) => { setStatus(filterValue(v) as FeatureRequestStatus | null); setPage(1) }}
        >
          <SelectTrigger className="sm:w-[160px]" aria-label="Status"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {FEATURE_REQUEST_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>{FEATURE_REQUEST_STATUS_META[s].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => { setSort(v as "top" | "newest"); setPage(1) }}>
          <SelectTrigger className="sm:w-[140px]" aria-label="Sort by"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="top">Top</SelectItem>
            <SelectItem value="newest">Newest</SelectItem>
          </SelectContent>
        </Select>
        <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        <ClearFiltersButton active={filtersActive} onClick={clearFilters} />
        <Button size="sm" onClick={() => setFormOpen(true)} className="sm:ml-auto" data-cy="new-feature-request">
          <Plus className="mr-1 size-4" /> New request
        </Button>
      </div>

      <OpportunityMatrix projectId={projectId} latest={fitByRequest} />

      {isError && (
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load feature requests"}
        </p>
      )}

      {canManage && (
        <BulkAssignBar
          selectedCount={selectedIds.size}
          noun={{ singular: "feature request", plural: "feature requests" }}
          members={assignable}
          loading={bulkAssign.isPending}
          hint={hasSelectedNew ? "New requests will move to Under Review" : null}
          blockedReason={
            hasSelectedRejected ? "Rejected requests must be reopened before assigning someone." : null
          }
          onAssign={(assignedToId) => handleBulkAssign(assignedToId)}
          onClear={() => setSelectedIds(new Set())}
          onDelete={askToDelete}
          dataCyPrefix="fr-bulk-assign"
        />
      )}

      {!isError && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                {canManage && (
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allPageSelected ? true : somePageSelected ? "indeterminate" : false}
                      disabled={pageIds.length === 0}
                      onCheckedChange={toggleSelectPage}
                      aria-label="Select all feature requests on this page"
                      data-cy="fr-select-all"
                    />
                  </TableHead>
                )}
                <TableHead className="w-24">
                  <div className="flex flex-col leading-tight">
                    <span>Priority</span>
                    <span className="text-[10px] font-normal text-muted-foreground">1 = build first</span>
                  </div>
                </TableHead>
                <TableHead className="w-16">Votes</TableHead>
                <TableHead className="w-28">Ref</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Submitted by</TableHead>
                <TableHead>Assignee</TableHead>
                <TableHead>Comments</TableHead>
                <TableHead>Submitted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow><TableCell colSpan={colSpan} className="h-24"><InlineLoader /></TableCell></TableRow>
              )}
              {!isLoading && requests.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan} className="h-32">
                    <div className="flex flex-col items-center gap-2 text-center">
                      <Lightbulb className="size-7 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">No feature requests yet.</p>
                      <Button size="sm" onClick={() => setFormOpen(true)}>Submit the first one</Button>
                    </div>
                  </TableCell>
                </TableRow>
              )}
              {requests.map((r) => (
                <FeatureRequestRow
                  key={r.id}
                  request={r}
                  links={linkSummary?.[r.id]}
                  canManage={canManage}
                  currentUserId={user?.id}
                  reportersChangeStatus={accessSettings?.reportersChangeStatus === true}
                  fit={fitByRequest?.[r.id]}
                  selected={selectedIds.has(r.id)}
                  onToggleSelect={toggleSelect}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}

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

      <FeatureRequestFormDialog open={formOpen} onOpenChange={setFormOpen} projectId={projectId} />

      <BulkDeleteDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        pending={pendingDelete}
        noun={{ singular: "feature request", plural: "feature requests" }}
        loading={bulkDelete.isPending}
        onConfirm={handleBulkDelete}
      />
    </div>
  )
}
