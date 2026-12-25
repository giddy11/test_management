import { useState } from "react"
import { Check } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAuth } from "@/contexts/AuthContext"
import { useProject } from "@/hooks/useProjects"
import { withSelfAssignable } from "@/lib/projectAssignees"
import { cn } from "@/lib/utils"
import type { ProjectMember } from "@/types/project.types"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  noun: "ticket" | "bug" | "request"
  // Which item, e.g. "TKT-20261015-027 · Broken export".
  heading: string
  projectId: string
  // The status the item takes once someone is picked.
  statusLabel: string
  // Tickets can have several people on them; bugs and requests have one.
  multiple?: boolean
  isPending: boolean
  onAssign: (people: ProjectMember[]) => void
}

// Asks who an item is for when it is moved to a status that needs someone on it,
// so the status and the assignee are saved together.
export function AssignDialog({ open, onOpenChange, ...body }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Mounted only while open, so each opening starts with nobody picked. */}
        <AssignDialogBody {...body} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function AssignDialogBody({
  noun,
  heading,
  projectId,
  statusLabel,
  multiple = false,
  isPending,
  onAssign,
  onCancel,
}: Omit<Props, "open" | "onOpenChange"> & { onCancel: () => void }) {
  const { user, can } = useAuth()
  const { data: project, isLoading, isError } = useProject(projectId)
  const people = withSelfAssignable(project?.members ?? [], user, can("project.manageall"))
  const [pickedIds, setPickedIds] = useState<string[]>([])
  const picked = people.filter((p) => pickedIds.includes(p.id))

  const toggle = (id: string) =>
    setPickedIds((prev) => {
      if (!multiple) return [id]
      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    })

  return (
    <>
      <DialogHeader>
        <DialogTitle>Assign this {noun}</DialogTitle>
        <DialogDescription>{heading}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <p className="text-sm">
          Who will work on it? {multiple ? "Pick one or more people." : "Pick one person."}
        </p>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading people…</p>
        ) : isError ? (
          <p className="text-sm text-destructive">Couldn't load this project's members. Close this and try again.</p>
        ) : people.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This project has no members yet. Add members to the project first, then assign the {noun}.
          </p>
        ) : (
          <div
            role={multiple ? "group" : "radiogroup"}
            aria-label="Assign to"
            className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-1"
          >
            {people.map((p) => {
              const isPicked = pickedIds.includes(p.id)
              const initials = p.name
                .split(" ")
                .map((part) => part[0])
                .slice(0, 2)
                .join("")
                .toUpperCase()
              return (
                <button
                  key={p.id}
                  type="button"
                  role={multiple ? "checkbox" : "radio"}
                  aria-checked={isPicked}
                  disabled={isPending}
                  onClick={() => toggle(p.id)}
                  data-cy="assign-person"
                  className={cn(
                    "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent",
                    isPicked && "bg-accent"
                  )}
                >
                  <Avatar className="size-7">
                    <AvatarFallback className="text-xs">{initials || "U"}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{p.email}</span>
                  </span>
                  <Check className={cn("size-4 shrink-0 text-primary", !isPicked && "opacity-0")} />
                </button>
              )
            })}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          The {noun} will be marked {statusLabel} when you save.
        </p>
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onCancel} disabled={isPending}>Cancel</Button>
        <Button
          onClick={() => onAssign(picked)}
          disabled={picked.length === 0 || isPending}
          data-cy="assign-save"
        >
          {isPending ? "Assigning…" : "Assign"}
        </Button>
      </DialogFooter>
    </>
  )
}
