import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { AssigneeProgress, GuideSection } from "@/types/testGuide.types"

// Today as YYYY-MM-DD in the viewer's own time zone (due dates are plain dates).
export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function daysUntil(dueDate: string): number {
  const [y, m, d] = dueDate.split("-").map(Number)
  const [ty, tm, td] = todayIso().split("-").map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000)
}

export const isFinished = (p: AssigneeProgress | null | undefined) => Boolean(p && p.total > 0 && p.done + p.issues >= p.total)

// "Due in 3 days", "Due today", "Overdue by 2 days" (red unless they've finished).
export function DueBadge({ dueDate, progress }: { dueDate: string | null; progress?: AssigneeProgress | null }) {
  if (!dueDate) return null
  if (isFinished(progress)) {
    return (
      <Badge variant="outline" className="border-emerald-500/60 text-emerald-700 dark:text-emerald-400">
        Finished
      </Badge>
    )
  }
  const n = daysUntil(dueDate)
  const text = n < 0 ? `Overdue by ${-n} day${n === -1 ? "" : "s"}` : n === 0 ? "Due today" : `Due in ${n} day${n === 1 ? "" : "s"}`
  return (
    <Badge
      variant="outline"
      title={`Due ${dueDate}`}
      className={cn(
        n < 0 && "border-destructive/60 text-destructive",
        n >= 0 && n <= 2 && "border-amber-500/60 text-amber-700 dark:text-amber-400"
      )}
    >
      {text}
    </Badge>
  )
}

// What someone was asked to test, in words.
export function scopeText(sections: GuideSection[], sectionIds: string[] | null): string {
  if (!sectionIds) return "Whole guide"
  const picked = sections.filter((s) => sectionIds.includes(s.id))
  if (picked.length === 0) return "Sections no longer in the guide"
  return picked.map((s) => s.title.replace(/^(step|part)\s*\d+\s*[:.\-–]\s*/i, "")).join(", ")
}

export function AssigneeProgressBar({ progress, className }: { progress: AssigneeProgress; className?: string }) {
  if (!progress.total) return null
  const pct = (n: number) => `${(n / progress.total) * 100}%`
  return (
    <div
      className={cn("flex h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="img"
      aria-label={`${progress.done} of ${progress.total} steps done`}
    >
      <div className="bg-emerald-500" style={{ width: pct(progress.done) }} />
      <div className="bg-destructive" style={{ width: pct(progress.issues) }} />
    </div>
  )
}
