import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { BookOpenCheck, Send, Sparkles, Trash2, Undo2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { InlineLoader } from "@/components/shared/PageLoader"
import { UploadGuideDialog } from "@/components/testGuides/UploadGuideDialog"
import { ReadinessPanel } from "@/components/testGuides/ReadinessPanel"
import { GuideFromSpecDialog } from "@/components/testGuides/GuideFromSpecDialog"
import { DueBadge } from "@/components/testGuides/assignment"
import { cn } from "@/lib/utils"
import { useAiStatus } from "@/hooks/useAi"
import { useDeleteTestGuides, useSetGuidesStatus, useTestGuides } from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"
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
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteMany = useDeleteTestGuides(projectId)
  const setStatusMany = useSetGuidesStatus(projectId)
  const { data: specAi } = useAiStatus("test_guide_from_spec")

  // Only guides the signed-in user may delete get a checkbox.
  const deletable = guides.filter((g) => g.canEdit)
  const allPicked = deletable.length > 0 && deletable.every((g) => selected.has(g.id))
  const somePicked = deletable.some((g) => selected.has(g.id))

  // Of the ticked guides, the ones the user may publish or move back to draft.
  const picked = guides.filter((g) => selected.has(g.id) && g.canPublish)
  const pickedDrafts = picked.filter((g) => g.status === "draft")
  const pickedPublished = picked.filter((g) => g.status === "published")

  // Forget ticks on guides that left the list (filtered out, or deleted).
  useEffect(() => {
    setSelected((prev) => {
      const still = new Set(guides.filter((g) => g.canEdit && prev.has(g.id)).map((g) => g.id))
      return still.size === prev.size ? prev : still
    })
  }, [guides])

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const removeSelected = () =>
    deleteMany.mutate([...selected], {
      onSuccess: ({ deleted, skipped }) => {
        toast.success(`Deleted ${deleted} guide${deleted === 1 ? "" : "s"}`)
        if (skipped) toast.info(`${skipped} couldn't be deleted (not allowed, or already gone)`)
        setSelected(new Set())
        setConfirmDelete(false)
      },
      onError: (e) => {
        toast.error(e instanceof ApiError ? e.message : "Couldn't delete the guides")
        setConfirmDelete(false)
      },
    })

  const changeStatus = (status: "published" | "draft") =>
    setStatusMany.mutate(
      { ids: (status === "published" ? pickedDrafts : pickedPublished).map((g) => g.id), status },
      {
        onSuccess: ({ changed, skipped }) => {
          const guidesWord = `${changed} guide${changed === 1 ? "" : "s"}`
          toast.success(
            status === "published"
              ? `Published ${guidesWord}. Testers can follow ${changed === 1 ? "it" : "them"} now`
              : `Moved ${guidesWord} back to draft`
          )
          if (skipped) toast.info(`${skipped} couldn't be changed (already gone)`)
          setSelected(new Set())
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't change the guides"),
      }
    )

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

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

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm" data-cy="guides-bulk-bar">
          <span className="font-medium">{selected.size} selected</span>
          {pickedDrafts.length > 0 && (
            <Button size="sm" onClick={() => changeStatus("published")} disabled={setStatusMany.isPending} data-cy="guides-bulk-publish">
              <Send className="mr-1 size-4" />
              {pickedDrafts.length === selected.size ? "Publish" : `Publish ${plural(pickedDrafts.length, "draft")}`}
            </Button>
          )}
          {pickedPublished.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => changeStatus("draft")}
              disabled={setStatusMany.isPending}
              data-cy="guides-bulk-unpublish"
            >
              <Undo2 className="mr-1 size-4" />
              {pickedPublished.length === selected.size ? "Back to draft" : `Move ${pickedPublished.length} back to draft`}
            </Button>
          )}
          <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(true)} data-cy="guides-bulk-delete">
            <Trash2 className="mr-1 size-4" /> Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {deletable.length > 0 && (
                <TableHead className="w-10">
                  <Checkbox
                    checked={allPicked ? true : somePicked ? "indeterminate" : false}
                    onCheckedChange={() => setSelected(allPicked ? new Set() : new Set(deletable.map((g) => g.id)))}
                    aria-label="Select all guides"
                    data-cy="guides-select-all"
                  />
                </TableHead>
              )}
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
                <TableCell colSpan={7} className="h-24">
                  <InlineLoader />
                </TableCell>
              </TableRow>
            )}
            {!isLoading && guides.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="h-32">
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
                {deletable.length > 0 && (
                  <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                    {g.canEdit && (
                      <Checkbox
                        checked={selected.has(g.id)}
                        onCheckedChange={() => toggle(g.id)}
                        aria-label={`Select ${g.title}`}
                      />
                    )}
                  </TableCell>
                )}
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

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${selected.size} testing guide${selected.size === 1 ? "" : "s"}?`}
        description="Testers' progress on them is removed too. This can't be undone."
        confirmLabel="Delete"
        loading={deleteMany.isPending}
        onConfirm={removeSelected}
      />
    </div>
  )
}
