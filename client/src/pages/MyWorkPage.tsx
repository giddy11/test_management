// pages/MyWorkPage.tsx — everything assigned to the signed-in person, and
// everything they reported, in one list across projects and IT requests. The
// strip under the header (MyWorkBar) opens this page in a new tab, already
// filtered: ?side=assigned|reported&state=open|waiting|done&kind=bug…
import { Link, useSearchParams } from "react-router-dom"
import { BriefcaseBusiness, CircleCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useMyWorkList, useMyWorkSummary } from "@/hooks/useMyWork"
import { workItemHref } from "@/lib/myWorkLinks"
import { cn } from "@/lib/utils"
import { BUG_STATUS_META, FEATURE_REQUEST_STATUS_META, type BugStatus, type FeatureRequestStatus } from "@/lib/enums"
import { FEEDBACK_STATUS_LABELS, type FeedbackStatus } from "@/types/feedback.types"
import { STATUS_META as IT_STATUS_META, type RequestStatus } from "@/types/serviceDesk.types"
import {
  WORK_KINDS,
  WORK_KIND_LABELS,
  type KindCounts,
  type WorkItem,
  type WorkKind,
  type WorkSide,
  type WorkState,
} from "@/types/myWork.types"

const SIDES: WorkSide[] = ["assigned", "reported"]
const STATES: WorkState[] = ["open", "waiting", "done"]

const pick = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined =>
  allowed.includes(value as T) ? (value as T) : undefined

// What each state is called on each side: an assignee finishes work, a
// reporter sees theirs resolved.
const STATE_LABEL: Record<WorkSide, Record<WorkState | "all", string>> = {
  assigned: { open: "Open", waiting: "Waiting on you", done: "Done", all: "All" },
  reported: { open: "In progress", waiting: "Waiting on you", done: "Resolved", all: "All" },
}

const EMPTY: Record<WorkSide, Record<WorkState | "all", string>> = {
  assigned: {
    open: "Nothing open. Everything assigned to you is done.",
    waiting: "Nothing is waiting on you.",
    done: "Nothing finished yet.",
    all: "Nothing has been assigned to you yet.",
  },
  reported: {
    open: "Nothing you reported is still being worked on.",
    waiting: "Nothing is waiting on you: no fixes to confirm, no questions to answer.",
    done: "Nothing you reported has been resolved yet.",
    all: "You haven't reported anything yet.",
  },
}

const STATE_DOT: Record<WorkState, string> = {
  waiting: "bg-amber-500",
  open: "bg-primary",
  done: "bg-emerald-500",
}

function statusDisplay(item: WorkItem): { label: string; badge?: string } {
  switch (item.kind) {
    case "ticket":
      return { label: FEEDBACK_STATUS_LABELS[item.status as FeedbackStatus] ?? item.status }
    case "bug":
      return BUG_STATUS_META[item.status as BugStatus] ?? { label: item.status }
    case "feature_request":
      return FEATURE_REQUEST_STATUS_META[item.status as FeatureRequestStatus] ?? { label: item.status }
    case "it_request":
      return IT_STATUS_META[item.status as RequestStatus] ?? { label: item.status }
  }
}

function totalsOf(rows: KindCounts[], kind?: WorkKind) {
  return rows
    .filter((r) => !kind || r.kind === kind)
    .reduce((t, r) => ({ open: t.open + r.open, waiting: t.waiting + r.waiting, done: t.done + r.done }), {
      open: 0,
      waiting: 0,
      done: 0,
    })
}

// done / waiting / open as one bar, so progress reads at a glance.
function ProgressBar({ open, waiting, done }: { open: number; waiting: number; done: number }) {
  const total = open + waiting + done
  if (!total) return null
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-emerald-500 transition-[width] duration-700" style={{ width: pct(done) }} />
      <div className="bg-amber-500 transition-[width] duration-700" style={{ width: pct(waiting) }} />
      <div className="bg-primary/70 transition-[width] duration-700" style={{ width: pct(open) }} />
    </div>
  )
}

export default function MyWorkPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const side = pick(searchParams.get("side"), SIDES) ?? "assigned"
  // "Waiting on you" only exists for what you reported.
  const state = pick(searchParams.get("state"), side === "reported" ? STATES : STATES.filter((s) => s !== "waiting"))
  const kind = pick(searchParams.get("kind"), WORK_KINDS)
  const page = Math.max(1, Number(searchParams.get("page")) || 1)

  // Every filter lives in the URL, so the strip's links land filtered and a
  // tab can be reloaded or shared as it is.
  const setFilters = (next: { side?: WorkSide; state?: WorkState | null; kind?: WorkKind | null; page?: number }) => {
    const params = new URLSearchParams()
    const s = next.side ?? side
    const st = next.state === null ? undefined : (next.state ?? state)
    const k = next.kind === null ? undefined : (next.kind ?? kind)
    params.set("side", s)
    // "Waiting on you" only exists for what you reported.
    if (st && !(s === "assigned" && st === "waiting")) params.set("state", st)
    if (k) params.set("kind", k)
    if (next.page && next.page > 1) params.set("page", String(next.page))
    setSearchParams(params)
  }

  const { data: summary } = useMyWorkSummary()
  const { data, isLoading } = useMyWorkList({ side, state, kind, page, limit: 20 })
  const items = data?.data ?? []
  const meta = data?.meta

  const sideRows = summary?.[side] ?? []
  const counts = totalsOf(sideRows, kind)
  const total = counts.open + counts.waiting + counts.done
  const percent = total ? Math.round((counts.done / total) * 100) : 0
  const visibleStates = STATES.filter((s) => side === "reported" || s !== "waiting")

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <BriefcaseBusiness className="size-6 text-primary" /> My work
        </h1>
        <p className="text-sm text-muted-foreground">
          What's assigned to you and what you reported, across every project and IT request.
        </p>
      </div>

      <Tabs value={side} onValueChange={(v) => setFilters({ side: v as WorkSide, state: null, kind: null })}>
        <TabsList>
          <TabsTrigger value="assigned" data-cy="my-work-tab-assigned">
            Assigned to me
            {summary && <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{totalsOf(summary.assigned).open}</span>}
          </TabsTrigger>
          <TabsTrigger value="reported" data-cy="my-work-tab-reported">
            Reported by me
            {summary && totalsOf(summary.reported).waiting > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-semibold text-white tabular-nums">
                {totalsOf(summary.reported).waiting}
              </span>
            )}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {total > 0 && (
        <div className="space-y-2 rounded-lg border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm">
              <span className="text-2xl font-semibold tabular-nums">{percent}%</span>{" "}
              <span className="text-muted-foreground">
                {side === "assigned" ? "done" : "resolved"} · {counts.done} of {total}
                {kind ? ` ${WORK_KIND_LABELS[kind].many.toLowerCase()}` : ""}
              </span>
            </p>
            {counts.open + counts.waiting === 0 && (
              <span className="flex items-center gap-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                <CircleCheck className="size-4" /> All caught up
              </span>
            )}
          </div>
          <ProgressBar {...counts} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by state">
          {([...visibleStates, "all"] as const).map((s) => {
            const active = (s === "all" && !state) || s === state
            const n = s === "all" ? total : counts[s]
            return (
              <Button
                key={s}
                size="sm"
                variant={active ? "default" : "outline"}
                onClick={() => setFilters({ state: s === "all" ? null : s, page: 1 })}
                data-cy={`my-work-state-${s}`}
              >
                {s !== "all" && <span className={cn("size-2 rounded-full", STATE_DOT[s])} aria-hidden />}
                {STATE_LABEL[side][s]}
                {summary && <span className="tabular-nums opacity-70">{n}</span>}
              </Button>
            )
          })}
        </div>
        {sideRows.length > 1 && (
          <Select value={kind ?? "all"} onValueChange={(v) => setFilters({ kind: v === "all" ? null : (v as WorkKind), page: 1 })}>
            <SelectTrigger className="w-48" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everything</SelectItem>
              {sideRows.map((r) => (
                <SelectItem key={r.kind} value={r.kind}>
                  {WORK_KIND_LABELS[r.kind].many}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-36">Ref</TableHead>
              <TableHead>Title</TableHead>
              <TableHead className="w-44">Status</TableHead>
              <TableHead className="w-28">Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                  Loading…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && items.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                  {EMPTY[side][state ?? "all"]}
                </TableCell>
              </TableRow>
            )}
            {items.map((item) => {
              const status = statusDisplay(item)
              return (
                <TableRow key={`${item.kind}-${item.id}`} data-cy="my-work-row">
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <span
                        className={cn("size-2 shrink-0 rounded-full", STATE_DOT[item.state])}
                        title={STATE_LABEL[side][item.state]}
                      />
                      {item.code}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-md whitespace-normal">
                    <Link to={workItemHref(item)} className="font-medium leading-snug hover:underline">
                      {item.title}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Badge variant="outline" className="text-[10px]">
                        {WORK_KIND_LABELS[item.kind].one}
                      </Badge>
                      {item.projectName && (
                        <Badge variant="outline" className="border-primary/40 text-[10px]">
                          {item.projectName}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {status.badge ? (
                      <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", status.badge)}>{status.label}</span>
                    ) : (
                      <Badge variant="secondary">{status.label}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(item.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!meta.hasPrev} onClick={() => setFilters({ page: page - 1 })}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {meta.page} of {meta.totalPages}
          </span>
          <Button variant="outline" size="sm" disabled={!meta.hasNext} onClick={() => setFilters({ page: page + 1 })}>
            Next
          </Button>
        </div>
      )}
    </div>
  )
}
