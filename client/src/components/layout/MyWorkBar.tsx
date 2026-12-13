// components/layout/MyWorkBar.tsx — a slim strip under the app header, on every
// page, showing the person's own work at a glance:
//
//   (ring) Assigned to you  5 open · 12 done   Tickets 2  Bugs 3  |  You reported  ● 2 waiting on you · 3 open · 9 resolved   My work ↗
//
// Every number is a link that opens the matching list (the My work page,
// already filtered) in a new tab, so nobody loses their place. Hidden entirely
// for someone with nothing assigned and nothing reported.
import type { ReactNode } from "react"
import { ArrowUpRight, CircleCheck } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useMyWorkAutoRefresh, useMyWorkSummary } from "@/hooks/useMyWork"
import { myWorkHref } from "@/lib/myWorkLinks"
import { cn } from "@/lib/utils"
import { WORK_KIND_LABELS, type KindCounts } from "@/types/myWork.types"

function totals(rows: KindCounts[]) {
  return rows.reduce(
    (t, r) => ({
      open: t.open + r.open,
      waiting: t.waiting + r.waiting,
      paused: t.paused + (r.paused ?? 0),
      done: t.done + r.done,
    }),
    { open: 0, waiting: 0, paused: 0, done: 0 }
  )
}

// Opens in a new tab: the strip is on every page, and the person is usually
// in the middle of something there.
function NewTabLink({
  to,
  className,
  children,
  label,
  cy,
}: {
  to: string
  className?: string
  children: ReactNode
  label?: string
  cy?: string
}) {
  return (
    <a
      href={to}
      target="_blank"
      rel="noopener"
      aria-label={label}
      data-cy={cy}
      className={cn(
        "whitespace-nowrap rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      {children}
    </a>
  )
}

// How much of what was ever assigned is finished, as a small ring.
function ProgressRing({ done, total }: { done: number; total: number }) {
  const r = 7
  const circumference = 2 * Math.PI * r
  const share = total ? done / total : 0
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] shrink-0 -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-muted-foreground/20" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${share * circumference} ${circumference}`}
        className="stroke-emerald-500 transition-[stroke-dasharray] duration-700"
      />
    </svg>
  )
}

function AssignedSection({ rows }: { rows: KindCounts[] }) {
  const t = totals(rows)
  // Paused work isn't open, but it isn't done either, so it still counts toward the whole.
  const total = t.open + t.paused + t.done
  const percent = total ? Math.round((t.done / total) * 100) : 0
  return (
    <div className="flex shrink-0 items-center gap-2" data-cy="my-work-assigned">
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={myWorkHref({ side: "assigned" })}
            target="_blank"
            rel="noopener"
            className="flex items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Assigned to you: ${percent}% done. Open the list in a new tab`}
          >
            <ProgressRing done={t.done} total={total} />
            <span className="hidden whitespace-nowrap font-medium text-foreground sm:inline">Assigned to you</span>
          </a>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-left">
          <p className="mb-1 font-medium">{percent}% of your assigned work is done</p>
          <ul className="space-y-0.5">
            {rows.map((r) => (
              <li key={r.kind} className="flex justify-between gap-4">
                <span>{WORK_KIND_LABELS[r.kind].many}</span>
                <span className="tabular-nums">
                  {r.open} open · {r.paused ? `${r.paused} paused · ` : ""}
                  {r.done} done
                </span>
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>

      {t.open > 0 ? (
        <NewTabLink
          to={myWorkHref({ side: "assigned", state: "open" })}
          className="font-semibold text-primary"
          cy="my-work-assigned-open"
        >
          {t.open} open
        </NewTabLink>
      ) : (
        <span className="flex items-center gap-1 whitespace-nowrap font-medium text-emerald-600 dark:text-emerald-400">
          <CircleCheck className="size-3.5" aria-hidden /> All caught up
        </span>
      )}
      {t.paused > 0 && (
        <>
          <span className="text-muted-foreground/60" aria-hidden>·</span>
          <NewTabLink to={myWorkHref({ side: "assigned", state: "paused" })} cy="my-work-assigned-paused">
            {t.paused} paused
          </NewTabLink>
        </>
      )}
      <span className="text-muted-foreground/60" aria-hidden>·</span>
      <NewTabLink to={myWorkHref({ side: "assigned", state: "done" })} cy="my-work-assigned-done">
        {t.done} done
      </NewTabLink>

      {/* What the open work is, by kind. Only where there's room for it beside
          the sidebar; the tooltip and the list say the same on smaller screens. */}
      <div className="ml-1 hidden items-center gap-1 2xl:flex">
        {rows
          .filter((r) => r.open > 0)
          .map((r) => (
            <NewTabLink
              key={r.kind}
              to={myWorkHref({ side: "assigned", state: "open", kind: r.kind })}
              className="rounded-full border bg-background px-2 py-0.5 hover:border-primary/50 hover:no-underline"
              label={`${WORK_KIND_LABELS[r.kind].many} ${r.open} open, open the list in a new tab`}
            >
              {WORK_KIND_LABELS[r.kind].many} <span className="font-semibold tabular-nums">{r.open}</span>
            </NewTabLink>
          ))}
      </div>
    </div>
  )
}

function ReportedSection({ rows }: { rows: KindCounts[] }) {
  const t = totals(rows)
  return (
    <div className="flex shrink-0 items-center gap-2" data-cy="my-work-reported">
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={myWorkHref({ side: "reported" })}
            target="_blank"
            rel="noopener"
            className="hidden whitespace-nowrap rounded-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline"
          >
            You reported
          </a>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="text-left">
          <ul className="space-y-0.5">
            {rows.map((r) => (
              <li key={r.kind} className="flex justify-between gap-4">
                <span>{WORK_KIND_LABELS[r.kind].many}</span>
                <span className="tabular-nums">
                  {r.waiting > 0 && `${r.waiting} waiting on you · `}
                  {r.open} open · {r.paused ? `${r.paused} paused · ` : ""}
                  {r.done} resolved
                </span>
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>

      {/* Something is back with them: a fix to confirm, a question from IT. */}
      {t.waiting > 0 && (
        <NewTabLink
          to={myWorkHref({ side: "reported", state: "waiting" })}
          className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400"
          cy="my-work-reported-waiting"
        >
          <span className="relative flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-500 opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-amber-500" />
          </span>
          {t.waiting} waiting on you
        </NewTabLink>
      )}
      {t.waiting > 0 && <span className="text-muted-foreground/60" aria-hidden>·</span>}
      <NewTabLink to={myWorkHref({ side: "reported", state: "open" })} cy="my-work-reported-open">
        {t.open} open
      </NewTabLink>
      {t.paused > 0 && (
        <>
          <span className="text-muted-foreground/60" aria-hidden>·</span>
          <NewTabLink to={myWorkHref({ side: "reported", state: "paused" })} cy="my-work-reported-paused">
            {t.paused} paused
          </NewTabLink>
        </>
      )}
      <span className="text-muted-foreground/60" aria-hidden>·</span>
      <NewTabLink to={myWorkHref({ side: "reported", state: "done" })} cy="my-work-reported-done">
        {t.done} resolved
      </NewTabLink>
    </div>
  )
}

export function MyWorkBar() {
  useMyWorkAutoRefresh()
  const { data } = useMyWorkSummary()
  if (!data || (!data.assigned.length && !data.reported.length)) return null

  return (
    <nav
      aria-label="Your work"
      data-cy="my-work-bar"
      className="flex h-9 items-center gap-3 border-b bg-muted/40 pl-4 pr-4 text-xs text-muted-foreground"
    >
      {/* The counts scroll sideways when they don't fit; the way to the full
          list stays put on the right. The fade at the right edge hints that
          there's more to swipe to (it falls on empty space when all fits). */}
      <div className="flex min-w-0 flex-1 items-center gap-4 overflow-x-auto overscroll-x-contain pr-4 [mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {data.assigned.length > 0 && <AssignedSection rows={data.assigned} />}
        {data.assigned.length > 0 && data.reported.length > 0 && (
          <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
        )}
        {data.reported.length > 0 && <ReportedSection rows={data.reported} />}
      </div>
      <NewTabLink
        to={myWorkHref()}
        className="flex shrink-0 items-center gap-0.5 font-medium text-foreground"
        cy="my-work-open-page"
      >
        My work <ArrowUpRight className="size-3.5" aria-hidden />
      </NewTabLink>
    </nav>
  )
}
