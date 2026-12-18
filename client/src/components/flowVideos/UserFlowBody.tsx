import { useEffect, useRef } from "react"
import { Play } from "lucide-react"
import { stamp } from "@/lib/transcript"
import { activeStep, type UserFlowContent } from "@/lib/userFlow"
import { cn } from "@/lib/utils"

const HEADING = "mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"

// The flow itself: what it is for, what to have ready, the steps in order, the tips.
// Shown on the team's side (with `toCheck`, the notes for the team) and on the page
// opened from a share link (without). A step with a time can be pressed to jump there
// (`onSeek`), and the step being shown now (`current`, the player's time) is marked
// and kept in view inside the scrolling box around it (the nearest `data-scroll-box`).
export function UserFlowBody({ flow, current = 0, onSeek }: { flow: UserFlowContent; current?: number; onSeek?: (seconds: number) => void }) {
  const active = onSeek ? activeStep(flow.steps, current) : -1
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const step = active >= 0 ? root.current?.querySelectorAll("ol > li")[active] : undefined
    const box = root.current?.closest<HTMLElement>("[data-scroll-box]")
    if (!step || !box) return
    const s = step.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    box.scrollTo({ top: Math.max(0, box.scrollTop + (s.top - b.top) - box.clientHeight / 2 + s.height / 2), behavior: "smooth" })
  }, [active])

  return (
    <div ref={root} className="space-y-3">
      <div className="space-y-1">
        <h4 className="text-base font-semibold leading-snug">{flow.title}</h4>
        {flow.summary && <p className="text-sm text-muted-foreground">{flow.summary}</p>}
      </div>

      {flow.before.length > 0 && (
        <div>
          <h5 className={HEADING}>Before you start</h5>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {flow.before.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <ol className="space-y-1.5">
        {flow.steps.map((step, i) => {
          const at = step.at
          return (
            <li
              key={i}
              aria-current={i === active ? "step" : undefined}
              className={cn("flex gap-3 rounded-lg border p-2.5 transition-colors", i === active && "border-primary/40 bg-primary/5")}
              data-cy="flow-video-user-flow-step"
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-medium leading-snug">{step.title}</p>
                {step.detail && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{step.detail}</p>}
                {step.expected && (
                  <p className="break-words text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">You should see:</span> {step.expected}
                  </p>
                )}
              </div>
              {at !== null && onSeek && (
                <button
                  type="button"
                  onClick={() => onSeek(at)}
                  title={`Jump to ${stamp(at)} in the video`}
                  className="flex h-6 shrink-0 items-center gap-1 self-start rounded-md px-1.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Play className="size-3" /> {stamp(at)}
                </button>
              )}
            </li>
          )
        })}
      </ol>

      {flow.tips.length > 0 && (
        <div>
          <h5 className={HEADING}>Tips</h5>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {flow.tips.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {flow.toCheck && flow.toCheck.length > 0 && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2" data-cy="flow-video-user-flow-to-check">
          <h5 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">Worth checking</h5>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {flow.toCheck.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
