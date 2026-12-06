// pages/ActivityPage.tsx — the organisation's audit trail.
//
// Append-only by construction: there is no edit or delete affordance here and
// no endpoint behind one. The API rejects writes to activity_logs at the
// database level, and the footer says so, because a log a reader believes can
// be quietly amended is not worth reading.
import { useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import {
  FolderKanban,
  Layers,
  ClipboardCheck,
  FlaskConical,
  CircleCheck,
  UserPlus,
  Users,
  FileUp,
  Bug,
  Lightbulb,
  MessageSquareHeart,
  Building2,
  ShieldCheck,
  Activity as ActivityIcon,
  Download,
  Search,
  X,
  ChevronRight,
  Lock,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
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
import { AuditSeverityBadge } from "@/components/shared/StatusBadge"
import { InlineLoader } from "@/components/shared/PageLoader"
import { useActivity, exportActivity } from "@/hooks/useActivity"
import { useUsers } from "@/hooks/useUsers"
import { usePermissionCatalog } from "@/hooks/useAccess"
import { useAuth } from "@/contexts/AuthContext"
import { useDebounce } from "@/hooks/useDebounce"
import { timeAgo } from "@/lib/timeAgo"
import {
  AUDIT_SEVERITIES,
  AUDIT_SEVERITY_META,
  AUDIT_RECORD_TYPES,
  AUDIT_ACTOR_ROLE_LABELS,
  type AuditSeverity,
} from "@/lib/enums"
import type { ActivityFilters, ActivityLog } from "@/types/activity.types"
import { providerLabel, type AiProviderId } from "@/types/ai.types"

const ICONS: Record<string, LucideIcon> = {
  project: FolderKanban,
  suite: Layers,
  test_case: ClipboardCheck,
  test_run: FlaskConical,
  test_run_result: CircleCheck,
  user: Users,
  bug: Bug,
  feature_request: Lightbulb,
  feedback: MessageSquareHeart,
  client_company: Building2,
  role: ShieldCheck,
}

function iconFor(a: ActivityLog): LucideIcon {
  if (a.action.startsWith("test_case.assigned")) return UserPlus
  if (a.action.startsWith("test_case.imported")) return FileUp
  return ICONS[a.entityType ?? ""] ?? ActivityIcon
}

const initials = (name: string) =>
  name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()

const RECORD_TYPE_LABELS = Object.fromEntries(
  AUDIT_RECORD_TYPES.map((t) => [t.value, t.label.replace(/s$/, "")])
)

function buildLink(a: ActivityLog): string | null {
  const m = a.metadata ?? {}
  const et = a.entityType
  const eid = a.entityId
  if (!eid) return null
  if (et === "project") return `/projects/${eid}`
  if (et === "test_run" && m.projectId) return `/projects/${m.projectId}/runs/${eid}`
  if (et === "test_run_result" && m.projectId && m.runId) return `/projects/${m.projectId}/runs/${m.runId}`
  if (et === "test_case" && m.projectId && m.suiteId) return `/projects/${m.projectId}/suites/${m.suiteId}/cases/${eid}`
  if (et === "suite" && m.projectId) return `/projects/${m.projectId}/suites/${eid}`
  if (et === "bug" && m.projectId) return `/projects/${m.projectId}/bugs/${eid}`
  if (et === "feature_request" && m.projectId) return `/projects/${m.projectId}/feature-requests/${eid}`
  return null
}

// A role change carries the roles the person had and now has. Entries written
// before that was recorded have neither, so the row simply shows nothing extra.
function roleChangeOf(a: ActivityLog): { before: string[]; after: string[]; member: string | null } | null {
  if (a.action !== "role.assigned") return null
  const nameOf = (value: unknown): string =>
    value && typeof value === "object" && "name" in value ? String(value.name) : ""
  const names = (value: unknown): string[] | null =>
    Array.isArray(value) ? value.map(nameOf).filter(Boolean) : null
  const before = names(a.metadata?.before)
  const after = names(a.metadata?.after)
  return before && after ? { before, after, member: nameOf(a.metadata?.member) || null } : null
}

function RoleChips({ label, roles }: { label: string; roles: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      {roles.length ? (
        roles.map((r) => (
          <Badge key={r} variant="outline" className="font-normal">{r}</Badge>
        ))
      ) : (
        <span className="text-xs italic text-muted-foreground">No role</span>
      )}
    </div>
  )
}

// A change to what a role itself may do — not to who holds it. The entry carries
// the role's permissions before and after; the members it reached are only on
// entries written since that was recorded.
interface RoleEdit {
  renamedFrom: string | null
  added: string[]
  removed: string[]
  created: boolean
  deleted: boolean
  members: { names: string[]; total: number } | null
}

const ROLE_EDIT_ACTIONS = ["role.created", "role.updated", "role.permissions_changed", "role.deleted"]

function roleEditOf(a: ActivityLog): RoleEdit | null {
  if (!ROLE_EDIT_ACTIONS.includes(a.action)) return null
  const snapshot = (value: unknown) =>
    value && typeof value === "object" ? (value as { name?: unknown; permissions?: unknown }) : null
  const codes = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
  const before = snapshot(a.metadata?.before)
  const after = snapshot(a.metadata?.after)
  if (!before && !after) return null

  const had = codes(before?.permissions)
  const has = codes(after?.permissions)
  const list = a.metadata?.members
  const total = a.metadata?.memberCount
  return {
    renamedFrom: before && after && before.name !== after.name ? String(before.name) : null,
    added: has.filter((c) => !had.includes(c)),
    removed: had.filter((c) => !has.includes(c)),
    created: a.action === "role.created",
    deleted: a.action === "role.deleted",
    members:
      Array.isArray(list) && typeof total === "number"
        ? { names: list.map((m) => String((m as { name?: unknown })?.name ?? "")).filter(Boolean), total }
        : null,
  }
}

// The line saying who a role change reached. A new role has no members yet.
function affectedBy({ created, deleted, members }: RoleEdit): string | null {
  if (created) return null
  // A role can only be deleted once nobody holds it.
  if (deleted) return "Nobody held this role when it was deleted."
  if (!members) return "Who held this role at the time was not recorded."
  if (!members.total) return "Nobody held this role at the time."
  const unnamed = members.total - members.names.length
  return `Members affected: ${members.names.join(", ")}${unnamed > 0 ? ` and ${unnamed} more` : ""}`
}

const PERMISSION_PREVIEW = 8

function PermissionChips({ label, codes, names }: { label: string; codes: string[]; names: Map<string, string> }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? codes : codes.slice(0, PERMISSION_PREVIEW)
  const hidden = codes.length - shown.length
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      {shown.map((code) => (
        <Badge key={code} variant="outline" className="font-normal" title={code}>
          {names.get(code) ?? code}
        </Badge>
      ))}
      {(hidden > 0 || expanded) && (
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : `+${hidden} more`}
        </button>
      )}
    </div>
  )
}

function RoleEditDetail({ edit, names }: { edit: RoleEdit; names: Map<string, string> }) {
  const affected = affectedBy(edit)
  const unchanged = !edit.added.length && !edit.removed.length && !edit.renamedFrom

  return (
    <div className="mt-2 space-y-1" data-cy="role-edit">
      {edit.renamedFrom && (
        <p className="text-xs text-muted-foreground">Renamed from “{edit.renamedFrom}”</p>
      )}
      {edit.added.length > 0 && <PermissionChips label="Added" codes={edit.added} names={names} />}
      {edit.removed.length > 0 && (
        <PermissionChips label={edit.deleted ? "Had" : "Removed"} codes={edit.removed} names={names} />
      )}
      {unchanged && <p className="text-xs text-muted-foreground">No permission changes</p>}
      {affected && <p className="text-xs text-muted-foreground">{affected}</p>}
    </div>
  )
}

interface ModelRef {
  provider: AiProviderId
  model: string
  pinned: boolean
}

const modelRefOf = (provider: unknown, model: unknown, pinned: unknown = true): ModelRef | null =>
  typeof provider === "string" && typeof model === "string"
    ? { provider: provider as AiProviderId, model, pinned: pinned !== false }
    : null

// Pinning a feature to a model carries the model it was set to and what it ran on
// before. Entries written before `previous` was recorded have only the new model.
function modelChangeOf(a: ActivityLog): { before: ModelRef | null; beforeRecorded: boolean; after: ModelRef | null } | null {
  if (a.action !== "ai_key.feature_model_set") return null
  const m = a.metadata ?? {}
  const previous = m.previous && typeof m.previous === "object" ? (m.previous as Record<string, unknown>) : null
  return {
    before: previous ? modelRefOf(previous.provider, previous.model, previous.pinned) : null,
    beforeRecorded: "previous" in m,
    after: modelRefOf(m.provider, m.model),
  }
}

function ModelLine({ label, value, empty }: { label: string; value: ModelRef | null; empty: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      {value ? (
        <>
          <Badge variant="outline" className="font-normal">{value.model}</Badge>
          <span className="text-xs text-muted-foreground">
            {providerLabel(value.provider)}
            {!value.pinned && " · active key's model"}
          </span>
        </>
      ) : (
        <span className="text-xs italic text-muted-foreground">{empty}</span>
      )}
    </div>
  )
}

const ACTION_PREFIXES = [
  { value: "project", label: "Project actions" },
  { value: "suite", label: "Suite actions" },
  { value: "test_case", label: "Test case actions" },
  { value: "test_run", label: "Run actions" },
  { value: "result", label: "Result actions" },
  { value: "role", label: "Role & permission actions" },
  { value: "user", label: "Team member actions" },
]

const PAGE_SIZES = [10, 25, 50, 100]

export default function ActivityPage() {
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(25)
  const [searchInput, setSearchInput] = useState("")
  const [severity, setSeverity] = useState<AuditSeverity | "">("")
  const [entityType, setEntityType] = useState("")
  const [action, setAction] = useState("")
  const [actorId, setActorId] = useState("")
  const [exporting, setExporting] = useState(false)

  // Debounced so a search term costs one query rather than one per keystroke.
  const search = useDebounce(searchInput.trim(), 300)

  const { data: usersData } = useUsers({ limit: 100 })
  const users = usersData?.data ?? []

  // Readable names for the permission codes on role changes. Reading the log
  // doesn't imply reading roles, and the catalog only lists what this person can
  // grant, so a code without a name is shown as it is.
  const { can } = useAuth()
  const { data: catalog } = usePermissionCatalog(can("role.read"))
  const permissionNames = useMemo(
    () => new Map((catalog?.permissions ?? []).map((p) => [p.code, p.label])),
    [catalog]
  )

  const filters: ActivityFilters = useMemo(
    () => ({
      search: search || undefined,
      severity: severity || undefined,
      entityType: entityType || undefined,
      action: action || undefined,
      actorId: actorId || undefined,
    }),
    [search, severity, entityType, action, actorId]
  )

  const { data, isLoading, isError, error } = useActivity({ page, limit, ...filters })
  const items = data?.data ?? []
  const meta = data?.meta
  const total = meta?.total ?? 0

  const hasFilter = Boolean(search || severity || entityType || action || actorId)

  const clearFilters = () => {
    setSearchInput("")
    setSeverity("")
    setEntityType("")
    setAction("")
    setActorId("")
    setPage(1)
  }

  // Every filter resets to page 1 — page 7 of the unfiltered log is rarely page
  // 7 of the filtered one, and landing on an empty page reads as "no results".
  const onFilterChange =
    <T,>(set: (v: T) => void) =>
    (value: T) => {
      set(value)
      setPage(1)
    }

  const pickValue = (v: string) => (v === "all" ? "" : v)

  const onExport = async () => {
    setExporting(true)
    try {
      await exportActivity(filters)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed")
    } finally {
      setExporting(false)
    }
  }

  const firstRow = total === 0 ? 0 : (page - 1) * limit + 1
  const lastRow = Math.min(page * limit, total)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity log</h1>
          <p className="text-sm text-muted-foreground">
            Every action across your organisation. Entries are permanent — they cannot be
            edited or deleted from the app.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onExport}
          disabled={exporting || (!isLoading && items.length === 0)}
          data-cy="export-activity"
        >
          <Download className="mr-1 size-4" />
          {exporting ? "Exporting…" : "Export"}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value)
              setPage(1)
            }}
            placeholder="Search who, what, or which record"
            className="pl-8"
            data-cy="activity-search"
          />
        </div>

        <Select
          value={severity || "all"}
          onValueChange={onFilterChange((v: string) => setSeverity(pickValue(v) as AuditSeverity | ""))}
        >
          <SelectTrigger aria-label="Severity" className="sm:w-[150px]"><SelectValue placeholder="Severity" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All severities</SelectItem>
            {AUDIT_SEVERITIES.map((s) => (
              <SelectItem key={s} value={s}>{AUDIT_SEVERITY_META[s].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={entityType || "all"}
          onValueChange={onFilterChange((v: string) => setEntityType(pickValue(v)))}
        >
          <SelectTrigger aria-label="Record type" className="sm:w-[170px]"><SelectValue placeholder="Record type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All record types</SelectItem>
            {AUDIT_RECORD_TYPES.map((t) => (
              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={action || "all"}
          onValueChange={onFilterChange((v: string) => setAction(pickValue(v)))}
        >
          <SelectTrigger aria-label="Action" className="sm:w-[190px]"><SelectValue placeholder="Action" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All actions</SelectItem>
            {ACTION_PREFIXES.map((a) => (
              <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={actorId || "all"}
          onValueChange={onFilterChange((v: string) => setActorId(pickValue(v)))}
        >
          <SelectTrigger aria-label="Who" className="sm:w-[170px]"><SelectValue placeholder="Who" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone</SelectItem>
            {users.map((u) => (
              <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilter && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="mr-1 size-3" /> Clear
          </Button>
        )}
      </div>

      {isError && (
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : "Failed to load the activity log"}
        </p>
      )}

      {!isError && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Action</TableHead>
                <TableHead className="w-56">Who</TableHead>
                <TableHead className="w-28">Severity</TableHead>
                <TableHead className="w-32">When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow><TableCell colSpan={4} className="h-24"><InlineLoader /></TableCell></TableRow>
              )}
              {!isLoading && items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                    {hasFilter ? "No activity matches the selected filters." : "No activity yet."}
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                items.map((a) => {
                  const Icon = iconFor(a)
                  const link = buildLink(a)
                  const actorName = a.actor?.name || "System"
                  const roleLabel = a.actor?.role
                    ? AUDIT_ACTOR_ROLE_LABELS[a.actor.role] ?? a.actor.role
                    : null
                  const subtitle = [RECORD_TYPE_LABELS[a.entityType ?? ""], a.action]
                    .filter(Boolean)
                    .join(" · ")
                  const roleChange = roleChangeOf(a)
                  const roleEdit = roleEditOf(a)
                  const modelChange = modelChangeOf(a)
                  // Newer entries name the member in their summary; for older ones, fall
                  // back to today's team list.
                  const memberName =
                    roleChange && !roleChange.member
                      ? users.find((u) => u.id === a.entityId)?.name
                      : null

                  return (
                    <TableRow key={a.id} data-cy="activity-row">
                      <TableCell className="max-w-xl whitespace-normal">
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                            <Icon className="size-3.5" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium leading-snug">{a.summary}</p>
                            <p className="text-xs text-muted-foreground">
                              {subtitle}
                              {link && (
                                // A new tab, so the reader keeps their filters and page.
                                <Link
                                  to={link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ml-1 inline-flex items-center text-primary hover:underline"
                                >
                                  View <ChevronRight className="size-3" />
                                </Link>
                              )}
                            </p>
                            {roleChange && (
                              <div className="mt-2 space-y-1" data-cy="role-change">
                                {memberName && (
                                  <p className="text-xs text-muted-foreground">
                                    Team member: <span className="font-medium text-foreground">{memberName}</span>
                                  </p>
                                )}
                                <RoleChips label="Before" roles={roleChange.before} />
                                <RoleChips label="Now" roles={roleChange.after} />
                              </div>
                            )}
                            {roleEdit && <RoleEditDetail edit={roleEdit} names={permissionNames} />}
                            {modelChange && (
                              <div className="mt-2 space-y-1" data-cy="model-change">
                                <ModelLine
                                  label="Before"
                                  value={modelChange.before}
                                  empty={modelChange.beforeRecorded ? "No active AI key" : "Not recorded"}
                                />
                                <ModelLine label="Now" value={modelChange.after} empty="Back to the active key's model" />
                              </div>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Avatar className="size-7 shrink-0">
                            <AvatarFallback className="text-[10px]">
                              {initials(actorName) || "?"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate text-sm">{actorName}</p>
                            {roleLabel && (
                              <p className="truncate text-xs text-muted-foreground">{roleLabel}</p>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell><AuditSeverityBadge value={a.severity} /></TableCell>
                      <TableCell
                        className="text-sm text-muted-foreground"
                        title={new Date(a.createdAt).toLocaleString()}
                      >
                        {timeAgo(a.createdAt)}
                      </TableCell>
                    </TableRow>
                  )
                })}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            {total === 0 ? "No entries" : `Showing ${firstRow}–${lastRow} of ${total}`}
          </span>
          <Select
            value={String(limit)}
            onValueChange={(v) => {
              setLimit(Number(v))
              setPage(1)
            }}
          >
            <SelectTrigger aria-label="Rows per page" className="h-8 w-[110px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((n) => (
                <SelectItem key={n} value={String(n)}>{n} per page</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page}
            {meta?.totalPages ? ` of ${meta.totalPages}` : ""}
          </span>
          <Button variant="outline" size="sm" disabled={!meta?.hasNext} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Lock className="size-3 shrink-0" />
        This log is append-only. Entries are written as part of the change they describe and
        cannot be edited or removed — not by an administrator, and not by the app.
      </p>
    </div>
  )
}
