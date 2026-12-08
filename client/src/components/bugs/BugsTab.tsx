import { useCallback, useEffect, useState } from "react"
import { Plus, Bug as BugIcon } from "lucide-react"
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
import { BugRow } from "@/components/bugs/BugRow"
import { BugFormDialog } from "@/components/bugs/BugFormDialog"
import { useBugs, useBulkAssignBugs, useBulkDeleteBugs } from "@/hooks/useBugs"
import { useProject } from "@/hooks/useProjects"
import { useAccessSettings } from "@/hooks/useAccess"
import { useTicketLinkSummary } from "@/hooks/useTicketLinks"
import { useLatestBugChecks } from "@/hooks/useBugChecks"
import { useDebouncedSearch } from "@/hooks/useDebounce"
import { usePersistedState } from "@/hooks/usePersistedState"
import { useAuth } from "@/contexts/AuthContext"
import { withSelfAssignable } from "@/lib/projectAssignees"
import { ApiError } from "@/transport/http"
import { BUG_STATUSES, BUG_STATUS_META, type BugStatus } from "@/lib/enums"
import type { BugSearchField } from "@/types/bug.types"

const SEARCH_OPTIONS: SearchByOption<BugSearchField>[] = [
  { value: "title", label: "Title", placeholder: "Search by title…" },
  { value: "reporter", label: "Reporter", placeholder: "Search by reporter name…" },
  { value: "suite", label: "Suite", placeholder: "Search by test suite…" },
  { value: "assignee", label: "Assigned to", placeholder: "Search by assigned engineer…" },
]

export function BugsTab({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  // Filters persist per project so they survive opening a bug and coming back.
  const [searchInput, setSearchInput] = usePersistedState(`bugs:search:${projectId}`, "")
  const search = useDebouncedSearch(searchInput)
  const [searchBy, setSearchBy] = usePersistedState<BugSearchField>(`bugs:searchBy:${projectId}`, "title")
  const [status, setStatus] = usePersistedState<BugStatus | null>(`bugs:status:${projectId}`, null)
  // Report-date range, YYYY-MM-DD; "" = no bound.
  const [from, setFrom] = usePersistedState(`bugs:from:${projectId}`, "")
  const [to, setTo] = usePersistedState(`bugs:to:${projectId}`, "")
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const { user, can } = useAuth()
  const { data: project } = useProject(projectId)
  const { data: accessSettings } = useAccessSettings(!canManage)
  const bulkAssign = useBulkAssignBugs()
  const bulkDelete = useBulkDeleteBugs()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>({ ids: [], hidden: 0 })

  useEffect(() => setPage(1), [search, searchBy, from, to])
  useEffect(() => setSelectedIds(new Set()), [projectId])

  const { data, isLoading, isError, error } = useBugs(projectId, {
    page,
    limit: 20,
    status: status ?? undefined,
    search: search || undefined,
    // Only meaningful alongside a search term — omitted otherwise so switching
    // the picker on an empty box doesn't trigger a refetch.
    searchBy: search ? searchBy : undefined,
    from: from || undefined,
    to: to || undefined,
  })
  const bugs = data?.data ?? []
  // "Reported 3×" / "Repeat" badges for the bugs on this page.
  const { data: linkSummary } = useTicketLinkSummary(projectId, "bug", bugs.map((b) => b.id))
  // Investigated / tested / fixed in VS Code, per bug.
  const { data: codeChecks } = useLatestBugChecks(projectId)

  const filterValue = (v: string) => (v === "all" ? null : v)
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

  const pageIds = bugs.map((b) => b.id)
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

  const handleBulkAssign = (assignedToId: string) => {
    const ids = Array.from(selectedIds)
    const targetName = assignable.find((m) => m.id === assignedToId)?.name ?? "team member"
    bulkAssign.mutate(
      { ids, assignedToId },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to assign bugs"),
        onSuccess: () => {
          toast.success(
            ids.length === 1
              ? `Assigned 1 bug to ${targetName}`
              : `Assigned ${ids.length} bugs to ${targetName}`
          )
          setSelectedIds(new Set())
        },
      }
    )
  }

  // The selection outlives paging and filtering, so the dialog says when some of
  // what is about to be deleted isn't on screen.
  const askToDelete = () => {
    setPendingDelete({ ids: Array.from(selectedIds), hidden: selectedIds.size - selectedOnPage })
    setConfirmDelete(true)
  }
  const handleBulkDelete = () => {
    const { ids } = pendingDelete
    bulkDelete.mutate(ids, {
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to delete bugs"),
      onSuccess: () => {
        toast.success(ids.length === 1 ? "Deleted 1 bug" : `Deleted ${ids.length} bugs`)
        setSelectedIds(new Set())
        setConfirmDelete(false)
        // The last page may have just emptied.
        if (page > 1 && selectedOnPage === pageIds.length) setPage(page - 1)
      },
    })
  }

  const colSpan = canManage ? 10 : 9

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchByInput
          options={SEARCH_OPTIONS}
          field={searchBy}
          onFieldChange={setSearchBy}
          value={searchInput}
          onValueChange={setSearchInput}
          className="sm:w-96"
        />
        <Select
          value={status ?? "all"}
          onValueChange={(v) => { setStatus(filterValue(v) as BugStatus | null); setPage(1) }}
        >
          <SelectTrigger className="sm:w-[160px]" aria-label="Status"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {BUG_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>{BUG_STATUS_META[s].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        <ClearFiltersButton active={filtersActive} onClick={clearFilters} />
        <Button size="sm" onClick={() => setFormOpen(true)} className="sm:ml-auto" data-cy="report-bug">
          <Plus className="mr-1 size-4" /> Report bug
        </Button>
      </div>

      {isError && (
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load bugs"}
        </p>
      )}

      {canManage && (
        <BulkAssignBar
          selectedCount={selectedIds.size}
          noun={{ singular: "bug", plural: "bugs" }}
          members={assignable}
          loading={bulkAssign.isPending}
          onAssign={(assignedToId) => handleBulkAssign(assignedToId)}
          onClear={() => setSelectedIds(new Set())}
          onDelete={askToDelete}
          dataCyPrefix="bugs-bulk-assign"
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
                      disabled={bugs.length === 0}
                      onCheckedChange={toggleSelectPage}
                      aria-label="Select all bugs on this page"
                      data-cy="bug-select-all"
                    />
                  </TableHead>
                )}
                <TableHead className="w-24">
                  <div className="flex flex-col leading-tight">
                    <span>Fix order</span>
                    <span className="text-[10px] font-normal text-muted-foreground">1 = fix first</span>
                  </div>
                </TableHead>
                <TableHead className="w-28">Ref</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Reported by</TableHead>
                <TableHead>Assigned to</TableHead>
                <TableHead>Reported</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow><TableCell colSpan={colSpan} className="h-24"><InlineLoader /></TableCell></TableRow>
              )}
              {!isLoading && bugs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colSpan} className="h-32">
                    <div className="flex flex-col items-center gap-2 text-center">
                      <BugIcon className="size-7 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">No bugs reported yet.</p>
                      <Button size="sm" onClick={() => setFormOpen(true)}>Report the first one</Button>
                    </div>
                  </TableCell>
                </TableRow>
              )}
              {bugs.map((b) => (
                <BugRow
                  key={b.id}
                  bug={b}
                  links={linkSummary?.[b.id]}
                  codeChecks={codeChecks?.[b.id]}
                  canManage={canManage}
                  currentUserId={user?.id}
                  reportersChangeStatus={accessSettings?.reportersChangeStatus === true}
                  selected={selectedIds.has(b.id)}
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

      <BugFormDialog open={formOpen} onOpenChange={setFormOpen} projectId={projectId} />

      <BulkDeleteDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        pending={pendingDelete}
        noun={{ singular: "bug", plural: "bugs" }}
        loading={bulkDelete.isPending}
        onConfirm={handleBulkDelete}
      />
    </div>
  )
}
