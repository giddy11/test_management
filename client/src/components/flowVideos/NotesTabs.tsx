import { FileText, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"

export type NotesTab = "flow" | "transcript"

const TABS = [
  { id: "flow", label: "User flow", Icon: Sparkles },
  { id: "transcript", label: "Transcript", Icon: FileText },
] as const

// Switches between a video's user flow and its transcript, so the page holds one of
// them at a time instead of both stacked under the video. Shown only when the video
// has both (see FlowVideoTranscript).
export function NotesTabs({ value, onChange }: { value: NotesTab; onChange: (tab: NotesTab) => void }) {
  return (
    <div role="tablist" aria-label="About this video" className="inline-flex rounded-lg bg-muted p-0.5">
      {TABS.map(({ id, label, Icon }) => (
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
      ))}
    </div>
  )
}
