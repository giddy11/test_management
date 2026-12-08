import { ConfirmDialog } from "@/components/shared/ConfirmDialog"

// What a list's bulk delete is about to remove. Taken as the dialog opens, so it
// deletes exactly what it announced and its wording holds still while it closes.
export interface PendingDelete {
  ids: string[]
  // How many of them are not on the page being looked at.
  hidden: number
}

interface BulkDeleteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: PendingDelete
  noun: { singular: string; plural: string }
  // For lists whose one-at-a-time delete already warns that there is no undo.
  permanent?: boolean
  loading?: boolean
  onConfirm: () => void
}

export function BulkDeleteDialog({
  open,
  onOpenChange,
  pending,
  noun,
  permanent = false,
  loading,
  onConfirm,
}: BulkDeleteDialogProps) {
  const count = pending.ids.length
  const label = count === 1 ? noun.singular : noun.plural
  const removed = permanent
    ? `${count} ${label} will be permanently removed. This cannot be undone.`
    : `${count} ${label} will be removed.`

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${label}`}
      description={pending.hidden > 0 ? `${removed} Not shown on this page: ${pending.hidden}.` : removed}
      confirmLabel="Delete"
      loading={loading}
      onConfirm={onConfirm}
    />
  )
}
