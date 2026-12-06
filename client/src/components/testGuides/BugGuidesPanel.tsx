import { useState } from "react"
import { Link } from "react-router-dom"
import { BookOpenCheck, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAddRegressionCheck, useGuidesForBug, useTestGuides } from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"
import type { BugStatus } from "@/lib/enums"

// A bug that's been fixed is worth retesting every release.
const FIXED: BugStatus[] = ["Fixed", "Verified", "Closed"]

interface Props {
  projectId: string
  bugId: string
  bugStatus: BugStatus
}

// On a bug's page: the testing-guide steps it was found on, and (once fixed)
// a way to add "retest this" to a guide so it's checked on every pass.
export function BugGuidesPanel({ projectId, bugId, bugStatus }: Props) {
  const { data: found = [] } = useGuidesForBug(projectId, bugId)
  const fixed = FIXED.includes(bugStatus)
  const [open, setOpen] = useState(false)

  if (!found.length && !fixed) return null

  return (
    <div className="space-y-2 rounded-lg border p-4" data-cy="bug-guides-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <BookOpenCheck className="size-4" /> Testing guides
        </h3>
        {fixed && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-cy="bug-add-retest">
            <RotateCcw className="mr-1 size-4" /> Add a retest step to a guide
          </Button>
        )}
      </div>
      {found.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {found.map((g) => (
            <li key={`${g.guideId}:${g.checkId}`}>
              Found on{" "}
              <Link
                className="text-primary hover:underline"
                to={`/projects/${projectId}/guides/${g.guideId}#check-${g.checkId}`}
              >
                {g.title}, step {g.checkId}
              </Link>
              {fixed && <span className="text-muted-foreground"> — the tester will be asked to retest it there.</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Add a retest step so this bug is checked on every testing pass.</p>
      )}
      {open && <AddRetestDialog projectId={projectId} bugId={bugId} onClose={() => setOpen(false)} />}
    </div>
  )
}

function AddRetestDialog({ projectId, bugId, onClose }: { projectId: string; bugId: string; onClose: () => void }) {
  const { data: guides = [], isLoading } = useTestGuides(projectId)
  const add = useAddRegressionCheck()
  const [guideId, setGuideId] = useState("")

  const submit = () =>
    add.mutate(
      { guideId, bugId },
      {
        onSuccess: () => {
          toast.success("Retest step added to the guide's Regression checks")
          onClose()
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not add the step"),
      }
    )

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a retest step</DialogTitle>
          <DialogDescription>
            The bug's steps to reproduce and expected behaviour become a step in the guide's "Regression checks"
            section. Testers then check it on every pass.
          </DialogDescription>
        </DialogHeader>
        {!isLoading && !guides.length ? (
          <p className="text-sm text-muted-foreground">This project has no testing guides yet.</p>
        ) : (
          <Select value={guideId} onValueChange={setGuideId}>
            <SelectTrigger aria-label="Guide" data-cy="retest-guide-select">
              <SelectValue placeholder="Choose a guide" />
            </SelectTrigger>
            <SelectContent>
              {guides.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.title}
                  {g.status === "draft" ? " (draft)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!guideId || add.isPending} onClick={submit} data-cy="retest-add">
            Add step
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
