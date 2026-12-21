import { Camera, FileText, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"

export type NotesTab = "flow" | "shots" | "transcript"

const TABS = {
  flow: { label: "User flow", Icon: Sparkles },
  shots: { label: "Screenshots", Icon: Camera },
  transcript: { label: "Transcript", Icon: FileText },
} as const

// Switches between what a video comes with (its user flow, its click screenshots, its
// transcript), so the page holds one of them at a time instead of all stacked under the
// video. `tabs` are the ones it has; shown only when there is more than one.
export function NotesTabs({ tabs, value, onChange }: { tabs: NotesTab[]; value: NotesTab; onChange: (tab: NotesTab) => void }) {
  return (
    <div role="tablist" aria-label="About this video" className="inline-flex rounded-lg bg-muted p-0.5">
      {tabs.map((id) => {
        const { label, Icon } = TABS[id]
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={value === id}
            onClick={() => onChange(id)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium transition-colors",
              value === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
            data-cy={`flow-video-notes-tab-${id}`}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        )
      })}
    </div>
  )
}
