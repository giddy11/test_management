import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { BookOpenCheck, Sparkles, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { InlineLoader } from "@/components/shared/PageLoader"
import { UploadGuideDialog } from "@/components/testGuides/UploadGuideDialog"
import { ReadinessPanel } from "@/components/testGuides/ReadinessPanel"
import { GuideFromSpecDialog } from "@/components/testGuides/GuideFromSpecDialog"
import { DueBadge } from "@/components/testGuides/assignment"
import { cn } from "@/lib/utils"
import { useAiStatus } from "@/hooks/useAi"
import { useTestGuides } from "@/hooks/useTestGuides"
import type { TestGuideStatus } from "@/types/testGuide.types"

export function GuideStatusBadge({ status }: { status: TestGuideStatus }) {
  return status === "published" ? (
    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Published</Badge>
  ) : (
    <Badge variant="secondary">Draft</Badge>
  )
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })

// Testing guides for one project. Anyone taking part may upload a draft; the
// lead publishes it. Members only see published guides and their own drafts
// (the server decides).
export function GuidesTab({ projectId }: { projectId: string }) {
  const navigate = useNavigate()
  const [onlyMine, setOnlyMine] = useState(false)
  const { data: guides = [], isLoading } = useTestGuides(projectId, { assignedToMe: onlyMine })
  const [uploadOpen, setUploadOpen] = useState(false)
  const [specOpen, setSpecOpen] = useState(false)
  const { data: specAi } = useAiStatus("test_guide_from_spec")

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Step-by-step walkthroughs testers follow from start to finish. Generate one from your code with the ServiceDesk4u
          VS Code extension, write one from a spec, or upload a guide file.
        </p>
        <div className="flex gap-2">
          {specAi?.available && (
            <Button size="sm" variant="outline" onClick={() => setSpecOpen(true)} data-cy="guide-from-spec">
              <Sparkles className="mr-1 size-4" /> From a spec
            </Button>
          )}
          <Button size="sm" onClick={() => setUploadOpen(true)} data-cy="upload-guide">
            <Upload className="mr-1 size-4" /> Upload guide
          </Button>
        </div>
      </div>
      <GuideFromSpecDialog open={specOpen} onOpenChange={setSpecOpen} projectId={projectId} />

      <ReadinessPanel projectId={projectId} />

      <div className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5 text-sm" role="group" aria-label="Which guides">
        {[
          { label: "All guides", mine: false },
          { label: "Assigned to me", mine: true },
        ].map((o) => (
          <button
            key={o.label}
            type="button"
            onClick={() => setOnlyMine(o.mine)}
            aria-pressed={onlyMine === o.mine}
            className={cn(
              "rounded-md px-3 py-1 font-medium",
              onlyMine === o.mine ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
            data-cy={o.mine ? "guides-filter-mine" : "guides-filter-all"}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Guide</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Steps</TableHead>
              <TableHead>Testing</TableHead>
              <TableHead>Added by</TableHead>
              <TableHead>Added</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={6} className="h-24">
                  <InlineLoader />
                </TableCell>
              </TableRow>
            )}
            {!isLoading && guides.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="h-32">
                  <div className="flex flex-col items-center gap-2 text-center">
                    <BookOpenCheck className="size-7 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">
                      {onlyMine ? "No guides are assigned to you." : "No testing guides yet."}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            )}
            {guides.map((g) => (
              <TableRow
                key={g.id}
                className="cursor-pointer"
                onClick={() => navigate(`/projects/${projectId}/guides/${g.id}`)}
                data-cy="guide-row"
              >
                <TableCell>
                  <div className="font-medium">{g.title}</div>
                  {g.feature && <div className="text-xs text-muted-foreground">{g.feature}</div>}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <GuideStatusBadge status={g.status} />
                    {g.drift && (g.drift.affectedChecks.length > 0 || g.drift.changedFiles.length > 0) && (
                      <Badge variant="outline" className="border-amber-500/60 text-amber-700 dark:text-amber-400" title="The code changed since this guide was written">
                        Code changed
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{g.checkCount}</TableCell>
                <TableCell>
                  {g.myAssignment ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant="secondary">Assigned to you</Badge>
                      <DueBadge dueDate={g.myAssignment.dueDate} progress={g.myProgress} />
                      {g.myProgress && g.myProgress.total > 0 && (
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {g.myProgress.done}/{g.myProgress.total}
                        </span>
                      )}
                    </div>
                  ) : g.assigneeCount > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {g.assigneeCount} tester{g.assigneeCount === 1 ? "" : "s"}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">{g.createdByName || "—"}</TableCell>
                <TableCell className="text-muted-foreground">{fmtDate(g.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <UploadGuideDialog open={uploadOpen} onOpenChange={setUploadOpen} projectId={projectId} />
    </div>
  )
}
