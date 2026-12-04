import { useState } from "react"
import { Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useAuth } from "@/contexts/AuthContext"
import { AssignGuideDialog } from "@/components/testGuides/AssignGuideDialog"
import { AssigneeProgressBar, DueBadge, scopeText } from "@/components/testGuides/assignment"
import type { TestGuide } from "@/types/testGuide.types"

// Who was asked to test this guide, what each was given and how far they are.
// Everyone on the project sees it (so testers know who covers what); only the
// team lead can change it.
export function GuideTestersPanel({ guide }: { guide: TestGuide }) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const { assignees, permissions, content } = guide

  if (!assignees.length && !permissions.canAssign) return null

  return (
    <section className="space-y-3 rounded-lg border p-4" data-cy="guide-testers">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Users className="size-4" /> Testers
          {assignees.length > 0 && <span className="text-sm font-normal text-muted-foreground">{assignees.length}</span>}
        </h2>
        {permissions.canAssign && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-cy="guide-assign">
            {assignees.length ? "Change testers" : "Assign testers"}
          </Button>
        )}
      </div>

      {assignees.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No one is assigned yet. Pick the people who should test this guide, give each the whole guide or some sections,
          and set a due date.
        </p>
      ) : (
        <ul className="divide-y">
          {assignees.map((a) => (
            <li key={a.userId} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{a.name || "Unnamed"}</span>
                {a.userId === user?.id && <Badge variant="secondary">You</Badge>}
                <DueBadge dueDate={a.dueDate} progress={a.progress} />
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                  {a.progress.done}/{a.progress.total} done
                  {a.progress.issues ? `, ${a.progress.issues} with issues` : ""}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{scopeText(content.sections, a.sectionIds)}</p>
              <AssigneeProgressBar progress={a.progress} />
            </li>
          ))}
        </ul>
      )}

      {permissions.canAssign && <AssignGuideDialog open={open} onOpenChange={setOpen} guide={guide} />}
    </section>
  )
}
