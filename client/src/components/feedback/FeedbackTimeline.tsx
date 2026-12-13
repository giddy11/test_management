// Vertical stepper showing how long a feedback item spent in each lifecycle
// stage — derived client-side from the ordered stage-entry timestamps the
// API returns (one entry per stage actually reached; the workflow is
// strictly sequential, so there are no gaps to reconcile).
import { useMemo } from "react"
import { CheckCircle2, Circle, Clock } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatDuration } from "@/lib/formatDuration"
import { FEEDBACK_STATUSES, FEEDBACK_STATUS_LABELS } from "@/types/feedback.types"

// Works for both tiers — product statuses by default, support statuses via props.
interface TimelineEntry {
  status: string
  enteredAt: string
}

interface StageRow {
  status: string
  reached: boolean
  isCurrent: boolean
  enteredAt: string | null
  durationMs: number | null // time spent in this stage; null while pending or unreached
}

// "resolved" and "escalated" are mutually exclusive terminal outcomes on the
// support tier's timeline — once one is reached, steps unique to the other
// path shouldn't linger as pending forever.
const RESOLUTION_PATH = ["resolved"]

function buildRows(history: TimelineEntry[], stages: string[]): StageRow[] {
  const now = Date.now()
  // A ticket that was put on hold has "paused" entries, which are not one of the
  // stages: give them a row of their own, straight after the stage it was first
  // paused from.
  let rowStages = stages
  const firstPaused = history.findIndex((h) => h.status === "paused")
  if (firstPaused > 0 && !stages.includes("paused")) {
    const after = stages.indexOf(history[firstPaused - 1].status)
    if (after >= 0) rowStages = [...stages.slice(0, after + 1), "paused", ...stages.slice(after + 1)]
  }
  const rows = rowStages.map((status) => {
    // A stage can be skipped (e.g. assigning while "logged" jumps straight to
    // "assigned"), so a reached stage's position in `history` may not match
    // its position in FEEDBACK_STATUSES — look it up by its own index. A stage can
    // also be entered more than once (paused, then resumed where it was paused
    // from), so the time in it adds up across every visit.
    const visits = history.flatMap((h, i) => (h.status === status ? [i] : []))
    if (visits.length === 0) return { status, reached: false, isCurrent: false, enteredAt: null, durationMs: null }

    const entry = history[visits[0]]
    const isCurrent = visits[visits.length - 1] === history.length - 1
    const durationMs = visits.reduce((sum, i) => {
      const next = history[i + 1]
      const end = next ? new Date(next.enteredAt).getTime() : now
      return sum + (end - new Date(history[i].enteredAt).getTime())
    }, 0)
    return { status, reached: true, isCurrent, enteredAt: entry.enteredAt, durationMs }
  })

  const resolvedReached = rows.some((r) => r.status === "resolved" && r.reached)
  const escalatedReached = rows.some((r) => r.status === "escalated" && r.reached)
  if (resolvedReached) return rows.filter((r) => r.status !== "escalated")
  if (escalatedReached) return rows.filter((r) => !RESOLUTION_PATH.includes(r.status))
  return rows
}

// Defaults render the product-team lifecycle; the support portal passes the
// IT-tier stages/labels instead.
export function FeedbackTimeline({
  history,
  stages = FEEDBACK_STATUSES,
  labels = FEEDBACK_STATUS_LABELS,
}: {
  history: TimelineEntry[]
  stages?: string[]
  labels?: Record<string, string>
}) {
  const rows = useMemo(() => buildRows(history, stages), [history, stages])

  return (
    <ol className="space-y-0">
      {rows.map((row, i) => (
        <li key={row.status} className="relative flex gap-3 pb-4 last:pb-0">
          {i < rows.length - 1 && (
            <span
              className={cn(
                "absolute left-2.25 top-5 h-full w-px",
                row.reached ? "bg-primary/40" : "bg-border"
              )}
            />
          )}
          <span className="mt-0.5 shrink-0">
            {row.isCurrent ? (
              <Clock className="size-4.5 text-primary" />
            ) : row.reached ? (
              <CheckCircle2 className="size-4.5 text-primary" />
            ) : (
              <Circle className="size-4.5 text-muted-foreground/40" />
            )}
          </span>
          <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
            <div className="min-w-0">
              <span
                className={cn(
                  "text-sm font-medium",
                  !row.reached && "text-muted-foreground"
                )}
              >
                {labels[row.status] ?? row.status}
              </span>
              {row.enteredAt && (
                <p className="text-xs text-muted-foreground">
                  {new Date(row.enteredAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
              )}
            </div>
            {row.durationMs !== null && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {row.isCurrent ? `${formatDuration(row.durationMs)} so far` : formatDuration(row.durationMs)}
              </span>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}
