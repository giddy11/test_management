// pages/MyWorkPage.tsx — everything assigned to the signed-in person, and
// everything they reported, in one list across projects and IT requests. The
// strip under the header (MyWorkBar) opens this page in a new tab, already
// filtered: ?side=assigned|reported&state=open|waiting|done&kind=bug…
import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { BriefcaseBusiness, CircleCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { BulkStatusBar } from "@/components/myWork/BulkStatusBar"
import { WorkStatusMenu } from "@/components/myWork/WorkStatusMenu"
import { useMyWorkList, useMyWorkSummary } from "@/hooks/useMyWork"
import { workItemHref } from "@/lib/myWorkLinks"
import { isStatusEditable, statusChoices } from "@/lib/myWorkStatus"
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
const STATES: WorkState[] = ["open", "waiting", "paused", "done"]

const pick = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined =>
  allowed.includes(value as T) ? (value as T) : undefined

// What each state is called on each side: an assignee finishes work, a
// reporter sees theirs resolved. "Open" on both: it covers everything not yet
// resolved, from a bug nobody has looked at to one being fixed right now.
const STATE_LABEL: Record<WorkSide, Record<WorkState | "all", string>> = {
  assigned: { open: "Open", waiting: "Waiting on you", paused: "Paused", done: "Done", all: "All" },
  reported: { open: "Open", waiting: "Waiting on you", paused: "Paused", done: "Resolved", all: "All" },
}

const EMPTY: Record<WorkSide, Record<WorkState | "all", string>> = {
  assigned: {
    open: "Nothing open. Everything assigned to you is done.",
    waiting: "Nothing is waiting on you.",
    paused: "Nothing assigned to you is on hold.",
    done: "Nothing finished yet.",
    all: "Nothing has been assigned to you yet.",
  },
  reported: {
    open: "Nothing you reported is still open.",
    waiting: "Nothing is waiting on you: no fixes to confirm, no questions to answer, no guides to refresh.",
    paused: "Nothing you reported is on hold.",
    done: "Nothing you reported has been resolved yet.",
    all: "You haven't reported anything yet.",
  },
}

const STATE_DOT: Record<WorkState, string> = {
  waiting: "bg-amber-500",
  open: "bg-primary",
  paused: "bg-orange-500",
  done: "bg-emerald-500",
}

// A testing guide's status is worked out: from the person's own results on one
// assigned to them, from their testers' results on one they wrote.
const GUIDE_STATUS_META: Record<string, { label: string; badge: string }> = {
  not_started: { label: "Not started", badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  in_progress: { label: "In progress", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  retest: { label: "Retest needed", badge: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300" },
  // A guide you wrote that testers have started on.
  testing: { label: "Testing", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  // The code changed since the guide was written (the guides list's badge).
  needs_update: { label: "Code changed", badge: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300" },
  done: { label: "Done", badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
}

// "Finish by" for a guide; red once it has passed with steps still to do.
function DueDate({ item }: { item: WorkItem }) {
  if (!item.dueDate) return null
  const due = new Date(`${item.dueDate}T00:00:00`)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const overdue = item.state !== "done" && due < today
  const label = shortDate(due.toISOString())
  return (
    <Badge variant={overdue ? "destructive" : "outline"} className="text-[10px]">
      {overdue ? `Overdue · was due ${label}` : `Due ${label}`}
    </Badge>
  )
}

// "7 of 12 steps" on a guide assigned to you; "1 of 3 testers finished" on one you wrote.
function GuideProgress({ progress, label }: { progress: { done: number; total: number }; label: string }) {
  const share = progress.total ? progress.done / progress.total : 1
  return (
    <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${share * 100}%` }} />
      </span>
      <span className="tabular-nums">
        {progress.done} of {progress.total} {label}
      </span>
    </span>
  )
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })

const keyOf = (item: Pick<WorkItem, "kind" | "id">) => `${item.kind}:${item.id}`

// Ticks an item for a bulk status change. Only items whose status can be changed
// here have one. Once something is ticked, other kinds are greyed out: each kind
// has its own statuses, so a bulk change is of one kind at a time.
function SelectBox({
  item,
  checked,
  pickedKind,
  onToggle,
}: {
  item: WorkItem
  checked: boolean
  pickedKind: WorkKind | undefined
  onToggle: () => void
}) {
  // Keeps the rows lined up when its neighbours have a box.
  if (!isStatusEditable(item)) return <span className="inline-block size-4" aria-hidden />
  const blocked = pickedKind !== undefined && pickedKind !== item.kind
  return (
    <span
      className="inline-flex"
      title={blocked ? `Pick one kind at a time. You've picked ${WORK_KIND_LABELS[pickedKind].many.toLowerCase()}.` : undefined}
    >
      <Checkbox
        checked={checked}
        disabled={blocked}
        onCheckedChange={onToggle}
        aria-label={`Select ${item.title}`}
        data-cy="my-work-select"
      />
    </span>
  )
}

function StateDot({ item, side }: { item: WorkItem; side: WorkSide }) {
  return (
    <span
      className={cn("size-2 shrink-0 rounded-full", STATE_DOT[item.state])}
      title={STATE_LABEL[side][item.state]}
      aria-label={STATE_LABEL[side][item.state]}
      role="img"
    />
  )
}

// The status, as a menu where the person may change it from here.
function StatusBadge({ item }: { item: WorkItem }) {
  const status = statusDisplay(item)
  const choices = statusChoices(item)
  if (choices) return <WorkStatusMenu item={item} choices={choices} label={status.label} badge={status.badge} />
  return status.badge ? (
    <span className={cn("shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium", status.badge)}>
      {status.label}
    </span>
  ) : (
    <Badge variant="secondary" className="shrink-0">
      {status.label}
    </Badge>
  )
}

// What it is, where it lives, and (for a testing guide) how far along and by when.
function ItemDetails({ item }: { item: WorkItem }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Badge variant="outline" className="text-[10px]">
          {WORK_KIND_LABELS[item.kind].one}
        </Badge>
        {item.projectName && (
          <Badge variant="outline" className="max-w-full truncate border-primary/40 text-[10px]">
            {item.projectName}
          </Badge>
        )}
        <DueDate item={item} />
      </div>
      {item.steps && (
        <div className="mt-1.5">
          <GuideProgress progress={item.steps} label={item.steps.total === 1 ? "step" : "steps"} />
        </div>
      )}
      {item.testers && (
        <div className="mt-1.5">
          <GuideProgress
            progress={item.testers}
            label={`${item.testers.total === 1 ? "tester" : "testers"} finished`}
          />
        </div>
      )}
    </>
  )
}

function statusDisplay(item: WorkItem): { label: string; badge?: string } {
  switch (item.kind) {
    case "guide":
      return GUIDE_STATUS_META[item.status] ?? { label: item.status }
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
    .reduce(
      (t, r) => ({
        open: t.open + r.open,
        waiting: t.waiting + r.waiting,
        paused: t.paused + (r.paused ?? 0),
        done: t.done + r.done,
      }),
      { open: 0, waiting: 0, paused: 0, done: 0 }
    )
}

// done / waiting / open / paused as one bar, so progress reads at a glance.
function ProgressBar({ open, waiting, paused, done }: { open: number; waiting: number; paused: number; done: number }) {
  const total = open + waiting + paused + done
  if (!total) return null
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-emerald-500 transition-[width] duration-700" style={{ width: pct(done) }} />
      <div className="bg-amber-500 transition-[width] duration-700" style={{ width: pct(waiting) }} />
      <div className="bg-primary/70 transition-[width] duration-700" style={{ width: pct(open) }} />
      <div className="bg-orange-500/70 transition-[width] duration-700" style={{ width: pct(paused) }} />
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
  // Ticked for a bulk status change, as kind:id. Only ever of this page's rows.
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // Every filter lives in the URL, so the strip's links land filtered and a
  // tab can be reloaded or shared as it is.
  const setFilters = (next: { side?: WorkSide; state?: WorkState | null; kind?: WorkKind | null; page?: number }) => {
    // Another list, another selection.
    setSelected(new Set())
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

  // Bulk status change: one kind at a time, since each has its own statuses. The
  // header box ticks every editable row of the kind already ticked, else of the
  // kind filtered to, else of the first editable row's.
  const editable = items.filter(isStatusEditable)
  const picked = items.filter((i) => selected.has(keyOf(i)))
  const pickedKind = picked[0]?.kind
  const pool = editable.filter((i) => i.kind === (pickedKind ?? kind ?? editable[0]?.kind))
  const allPicked = pool.length > 0 && pool.every((i) => selected.has(keyOf(i)))
  const somePicked = !allPicked && pool.some((i) => selected.has(keyOf(i)))
  const toggle = (item: WorkItem) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(keyOf(item))) next.add(keyOf(item))
      return next
    })
  const togglePool = () =>
    setSelected((prev) => {
      const next = new Set(prev)
      for (const i of pool) {
        if (allPicked) next.delete(keyOf(i))
        else next.add(keyOf(i))
      }
      return next
    })
  const selectAllLabel = `Select all ${pool[0] ? WORK_KIND_LABELS[pool[0].kind].many.toLowerCase() : "items"} on this page`
  // No tick boxes at all where nothing on the page can be changed from here.
  const canSelect = editable.length > 0
  const selectAllState = allPicked ? true : somePicked ? "indeterminate" : false

  const sideRows = summary?.[side] ?? []
  const counts = totalsOf(sideRows, kind)
  const total = counts.open + counts.waiting + counts.paused + counts.done
  const percent = total ? Math.round((counts.done / total) * 100) : 0
  // "Waiting on you" only exists for what you reported, and "Paused" only shows while
  // something is on hold (or is the list being looked at).
  const visibleStates = STATES.filter(
    (s) => (side === "reported" || s !== "waiting") && (s !== "paused" || counts.paused > 0 || state === "paused")
  )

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
        {/* On a phone the two tabs split the width, and the labels drop "to me" / "by me". */}
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="assigned" className="flex-1 sm:flex-none" data-cy="my-work-tab-assigned">
            <span>
              Assigned<span className="hidden min-[360px]:inline"> to me</span>
            </span>
            {summary && <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{totalsOf(summary.assigned).open}</span>}
          </TabsTrigger>
          <TabsTrigger value="reported" className="flex-1 sm:flex-none" data-cy="my-work-tab-reported">
            <span>
              Reported<span className="hidden min-[360px]:inline"> by me</span>
            </span>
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
            <SelectTrigger aria-label="Kind of work" className="w-full sm:w-48" size="sm">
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

      {/* Ticked items, to move to one status together. */}
      <BulkStatusBar
        items={picked.filter((i) => i.kind === pickedKind)}
        onClear={() => setSelected(new Set())}
        onDone={(failed) => setSelected(new Set(failed.map(keyOf)))}
      />

      {/* A table where there's room for one, a stacked list where there isn't
          (a phone, or a small tablet beside the sidebar). Decided by the width
          this page actually gets, not the screen's. */}
      <div className="@container">
        <ul className="divide-y rounded-lg border @2xl:hidden" data-cy="my-work-list">
          {canSelect && (
            <li className="flex items-center gap-2 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <Checkbox
                checked={selectAllState}
                disabled={pool.length === 0}
                onCheckedChange={togglePool}
                aria-label={selectAllLabel}
                data-cy="my-work-select-all-card"
              />
              <span>{selectAllLabel}</span>
            </li>
          )}
          {(isLoading || items.length === 0) && (
            <li className="px-4 py-8 text-center text-sm text-muted-foreground">
              {isLoading ? "Loading…" : EMPTY[side][state ?? "all"]}
            </li>
          )}
          {items.map((item) => (
            <li key={`${item.kind}-${item.id}`} className="space-y-1.5 p-3" data-cy="my-work-card">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground">
                  {canSelect && (
                    <SelectBox
                      item={item}
                      checked={selected.has(keyOf(item))}
                      pickedKind={pickedKind}
                      onToggle={() => toggle(item)}
                    />
                  )}
                  <StateDot item={item} side={side} />
                  <span className="truncate">{item.code ?? STATE_LABEL[side][item.state]}</span>
                </span>
                <StatusBadge item={item} />
              </div>
              <Link to={workItemHref(item)} className="block font-medium leading-snug hover:underline">
                {item.title}
              </Link>
              <ItemDetails item={item} />
              <p className="text-xs text-muted-foreground">Updated {shortDate(item.updatedAt)}</p>
            </li>
          ))}
        </ul>

        <div className="hidden rounded-lg border @2xl:block">
          <Table>
            <TableHeader>
              <TableRow>
                {canSelect && (
                  <TableHead className="w-10">
                    <Checkbox
                      checked={selectAllState}
                      disabled={pool.length === 0}
                      onCheckedChange={togglePool}
                      aria-label={selectAllLabel}
                      data-cy="my-work-select-all"
                    />
                  </TableHead>
                )}
                <TableHead className="w-40">Ref</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="w-40">Status</TableHead>
                <TableHead className="w-24">Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(isLoading || items.length === 0) && (
                <TableRow>
                  <TableCell colSpan={canSelect ? 5 : 4} className="h-24 text-center text-sm text-muted-foreground">
                    {isLoading ? "Loading…" : EMPTY[side][state ?? "all"]}
                  </TableCell>
                </TableRow>
              )}
              {items.map((item) => (
                <TableRow
                  key={`${item.kind}-${item.id}`}
                  data-cy="my-work-row"
                  data-state={selected.has(keyOf(item)) ? "selected" : undefined}
                >
                  {canSelect && (
                    <TableCell className="w-10">
                      <SelectBox
                        item={item}
                        checked={selected.has(keyOf(item))}
                        pickedKind={pickedKind}
                        onToggle={() => toggle(item)}
                      />
                    </TableCell>
                  )}
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <StateDot item={item} side={side} />
                      {item.code ?? "—"}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-md whitespace-normal">
                    <Link to={workItemHref(item)} className="font-medium leading-snug hover:underline">
                      {item.title}
                    </Link>
                    <div className="mt-1">
                      <ItemDetails item={item} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge item={item} />
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{shortDate(item.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 sm:justify-end">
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
