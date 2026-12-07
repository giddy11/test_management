// components/ai/ModelSelectItems.tsx — the options of a model picker, with the
// key's favourites listed first and what each model did today.
import { SelectGroup, SelectItem, SelectLabel, SelectSeparator } from "@/components/ui/select"
import type { AiKeyUsage, AiModelInfo } from "@/types/ai.types"
import { modelOptionLabel } from "./modelLabels"
import { usageNote } from "./keyUsage"

interface ModelSelectItemsProps {
  models: AiModelInfo[]
  favorites: string[]
  // Today's use of this key's models.
  usage: AiKeyUsage[]
}

export function ModelSelectItems({ models, favorites, usage }: ModelSelectItemsProps) {
  const item = (m: AiModelInfo) => {
    const note = usageNote(usage.find((u) => u.model === m.id))
    return (
      <SelectItem key={m.id} value={m.id}>
        {note ? `${modelOptionLabel(m)} · ${note}` : modelOptionLabel(m)}
      </SelectItem>
    )
  }
  // Only favourites the provider still lists can be picked here.
  const starred = favorites.flatMap((id) => models.find((m) => m.id === id) ?? [])
  if (starred.length === 0) return <>{models.map(item)}</>
  const others = models.filter((m) => !favorites.includes(m.id))
  return (
    <>
      <SelectGroup>
        <SelectLabel>Favourites</SelectLabel>
        {starred.map(item)}
      </SelectGroup>
      {others.length > 0 && (
        <>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>All models</SelectLabel>
            {others.map(item)}
          </SelectGroup>
        </>
      )}
    </>
  )
}
