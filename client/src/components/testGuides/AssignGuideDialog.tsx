import { useEffect, useMemo, useState } from "react"
import { Shuffle } from "lucide-react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DatePicker } from "@/components/ui/date-picker"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { useProject } from "@/hooks/useProjects"
import { useAssignGuide } from "@/hooks/useTestGuides"
import { ApiError } from "@/transport/http"
import { todayIso } from "@/components/testGuides/assignment"
import type { TestGuide } from "@/types/testGuide.types"

interface Choice {
  sectionIds: string[] | null // null: the whole guide
  dueDate: string // "" for none
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  guide: TestGuide
}

// Choose who tests a guide. Each person gets the whole guide or just some of
// its sections, with their own due date. "Split sections" shares the guide out
// between everyone picked, so two testers don't repeat each other's work.
export function AssignGuideDialog({ open, onOpenChange, guide }: Props) {
  const { data: project, isError } = useProject(guide.projectId)
  const members = project?.members ?? []
  const sections = guide.content.sections
  const assign = useAssignGuide(guide.id)
  const [picked, setPicked] = useState<Record<string, Choice>>({})
  const [search, setSearch] = useState("")

  // Start from who is assigned now. Anyone no longer on the project drops out.
  useEffect(() => {
    if (!open) return
    setSearch("")
    const onProject = new Set(members.map((m) => m.id))
    setPicked(
      Object.fromEntries(
        guide.assignees
          .filter((a) => onProject.has(a.userId))
          .map((a) => [a.userId, { sectionIds: a.sectionIds, dueDate: a.dueDate ?? "" }])
      )
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, guide.assignees, members.length])

  const filtered = useMemo(
    () => members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(search.toLowerCase())),
    [members, search]
  )
  const pickedIds = members.filter((m) => picked[m.id]).map((m) => m.id)
  const emptyScope = pickedIds.some((id) => picked[id].sectionIds?.length === 0)

  const toggle = (id: string) =>
    setPicked((p) => {
      const next = { ...p }
      if (next[id]) delete next[id]
      else next[id] = { sectionIds: null, dueDate: Object.values(p)[0]?.dueDate ?? "" }
      return next
    })
  const patch = (id: string, change: Partial<Choice>) => setPicked((p) => ({ ...p, [id]: { ...p[id], ...change } }))
  const toggleSection = (id: string, sectionId: string) => {
    const current = picked[id].sectionIds ?? []
    patch(id, {
      sectionIds: current.includes(sectionId) ? current.filter((s) => s !== sectionId) : [...current, sectionId],
    })
  }

  // Everyone picked gets a share of the sections, in order: with 3 testers and
  // 7 sections, 2 + 2 + 3.
  const split = () => {
    const n = pickedIds.length
    const k = sections.length
    setPicked((p) => {
      const next = { ...p }
      pickedIds.forEach((id, i) => {
        const from = Math.floor((i * k) / n)
        const to = Math.floor(((i + 1) * k) / n)
        next[id] = { ...next[id], sectionIds: sections.slice(from, to).map((s) => s.id) }
      })
      return next
    })
    toast.success("Sections shared out. Adjust any of them if you like.")
  }

  const setEveryonesDate = (dueDate: string) =>
    setPicked((p) => Object.fromEntries(Object.entries(p).map(([id, v]) => [id, { ...v, dueDate }])))

  const save = () =>
    assign.mutate(
      pickedIds.map((id) => ({
        userId: id,
        sectionIds: picked[id].sectionIds,
        dueDate: picked[id].dueDate || null,
      })),
      {
        onSuccess: () => {
          toast.success(pickedIds.length ? "Testers saved. New ones have been told." : "Testers cleared")
          onOpenChange(false)
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the testers"),
      }
    )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-cy="assign-guide-dialog">
        <DialogHeader>
          <DialogTitle>Who should test this guide?</DialogTitle>
          <DialogDescription>
            Each person is told, and sees the guide under "Assigned to me". Give someone the whole guide, or only the
            sections you choose.
          </DialogDescription>
        </DialogHeader>

        <Input placeholder="Search the team…" value={search} onChange={(e) => setSearch(e.target.value)} />

        {pickedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-2 text-sm">
            <Label className="text-xs text-muted-foreground">Due date for all {pickedIds.length}</Label>
            <DatePicker
              value={picked[pickedIds[0]]?.dueDate ?? ""}
              onChange={setEveryonesDate}
              min={todayIso()}
              clearable
              placeholder="No due date"
              className="w-44"
              aria-label="Due date for everyone picked"
            />
            {pickedIds.length > 1 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto"
                onClick={split}
                disabled={sections.length < pickedIds.length}
                title={
                  sections.length < pickedIds.length
                    ? "There are more people than sections"
                    : "Give each person a share of the sections"
                }
                data-cy="assign-split"
              >
                <Shuffle className="mr-1 size-4" /> Split sections between them
              </Button>
            )}
          </div>
        )}

        <div className="max-h-[45vh] space-y-1 overflow-y-auto">
          {isError && <p className="py-6 text-center text-sm text-destructive">Couldn't load the team.</p>}
          {!isError && filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No one found.</p>
          )}
          {filtered.map((m) => {
            const mine = picked[m.id]
            const initials = m.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()
            return (
              <div key={m.id} className={cn("rounded-md px-2 py-1.5", mine && "bg-accent/50")}>
                <label className="flex cursor-pointer items-center gap-3">
                  <Checkbox checked={Boolean(mine)} onCheckedChange={() => toggle(m.id)} />
                  <Avatar className="size-7">
                    <AvatarFallback className="text-xs">{initials || "U"}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{m.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                  </div>
                </label>
                {mine && (
                  <div className="mt-2 space-y-2 pl-9">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="grid grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5 text-xs">
                        {[
                          { label: "Whole guide", on: mine.sectionIds === null },
                          { label: "Some sections", on: mine.sectionIds !== null },
                        ].map((o) => (
                          <button
                            key={o.label}
                            type="button"
                            className={cn(
                              "rounded px-2 py-1 font-medium",
                              o.on ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
                            )}
                            onClick={() => patch(m.id, { sectionIds: o.label === "Whole guide" ? null : (mine.sectionIds ?? []) })}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                      <DatePicker
                        value={mine.dueDate}
                        onChange={(dueDate) => patch(m.id, { dueDate })}
                        min={todayIso()}
                        clearable
                        placeholder="No due date"
                        className="w-40"
                        aria-label={`Due date for ${m.name}`}
                      />
                    </div>
                    {mine.sectionIds !== null && (
                      <ul className="space-y-1">
                        {sections.map((s) => (
                          <li key={s.id}>
                            <label className="flex cursor-pointer items-center gap-2 text-xs">
                              <Checkbox
                                checked={mine.sectionIds?.includes(s.id) ?? false}
                                onCheckedChange={() => toggleSection(m.id, s.id)}
                              />
                              <span className="truncate">{s.title}</span>
                              <span className="ml-auto shrink-0 text-muted-foreground">{s.checks.length} steps</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {emptyScope && <p className="text-xs text-destructive">Pick at least one section for everyone set to "Some sections".</p>}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={assign.isPending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={assign.isPending || emptyScope} data-cy="assign-save">
            {assign.isPending ? "Saving…" : pickedIds.length ? `Save ${pickedIds.length} tester${pickedIds.length === 1 ? "" : "s"}` : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
