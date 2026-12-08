import { useEffect, useState } from "react"
import { Trash2, UserCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ProjectMember } from "@/types/project.types"

interface BulkAssignBarProps {
  selectedCount: number
  noun: { singular: string; plural: string }
  members: ProjectMember[]
  loading?: boolean
  // Optional helper note (e.g. "New requests will move to Under Review").
  hint?: string | null
  // When set, renders a notice instead of the picker (e.g. cross-product selection).
  blockedReason?: string | null
  // Tickets allow multiple assignees per item; when enabled, offers a toggle to
  // add to existing assignees instead of replacing them.
  allowAddMode?: boolean
  onAssign: (assignedToId: string, mode: "set" | "add") => void
  onClear: () => void
  // Shown only where the list can delete several at once. The caller confirms.
  onDelete?: () => void
  dataCyPrefix?: string
}

export function BulkAssignBar({
  selectedCount,
  noun,
  members,
  loading = false,
  hint,
  blockedReason,
  allowAddMode = false,
  onAssign,
  onClear,
  onDelete,
  dataCyPrefix = "bulk-assign",
}: BulkAssignBarProps) {
  const [assigneeId, setAssigneeId] = useState<string>("")
  const [keepExisting, setKeepExisting] = useState(false)

  // Reset chosen member if the available member list no longer contains them.
  useEffect(() => {
    if (assigneeId && !members.some((m) => m.id === assigneeId)) {
      setAssigneeId("")
    }
  }, [assigneeId, members])

  if (selectedCount === 0) return null

  const itemLabel = selectedCount === 1 ? noun.singular : noun.plural

  return (
    <div
      data-cy={`${dataCyPrefix}-bar`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium tabular-nums" data-cy={`${dataCyPrefix}-count`}>
          {selectedCount} {itemLabel} selected
        </span>
        {hint && !blockedReason && (
          <span className="text-xs text-muted-foreground">· {hint}</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {blockedReason ? (
          <span className="text-xs text-muted-foreground" data-cy={`${dataCyPrefix}-blocked`}>
            {blockedReason}
          </span>
        ) : members.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            Add members to this project to assign {noun.plural}.
          </span>
        ) : (
          <>
            <Select value={assigneeId} onValueChange={setAssigneeId} disabled={loading}>
              <SelectTrigger
                className="h-8 w-52 bg-background"
                aria-label="Assign selected to"
                data-cy={`${dataCyPrefix}-member`}
              >
                <SelectValue placeholder="Choose team member…" />
              </SelectTrigger>
              <SelectContent>
                {members.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {allowAddMode && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Checkbox
                  checked={keepExisting}
                  disabled={loading}
                  onCheckedChange={(v) => setKeepExisting(v === true)}
                  data-cy={`${dataCyPrefix}-keep-existing`}
                />
                <span>Keep existing assignees</span>
              </label>
            )}
            <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={!assigneeId || loading}
              onClick={() => assigneeId && onAssign(assigneeId, keepExisting ? "add" : "set")}
              data-cy={`${dataCyPrefix}-submit`}
            >
              <UserCheck className="mr-1 size-3.5" />
              {loading ? "Assigning…" : "Assign"}
            </Button>
          </>
        )}
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-destructive hover:text-destructive"
            disabled={loading}
            onClick={onDelete}
            data-cy={`${dataCyPrefix}-delete`}
          >
            <Trash2 className="mr-1 size-3.5" /> Delete
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2"
          disabled={loading}
          onClick={onClear}
          data-cy={`${dataCyPrefix}-clear`}
        >
          <X className="mr-1 size-3.5" /> Clear
        </Button>
      </div>
    </div>
  )
}
