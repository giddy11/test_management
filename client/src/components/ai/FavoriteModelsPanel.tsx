// components/ai/FavoriteModelsPanel.tsx — star the models worth switching
// between on one saved key. Each star is saved as soon as it is clicked.
import { useState } from "react"
import { toast } from "sonner"
import { Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/shared/Spinner"
import { ApiError } from "@/transport/http"
import { useAiKeyModels, useSetAiFavoriteModels } from "@/hooks/useAi"
import { MAX_FAVORITE_MODELS, type AiCredential, type AiKeyScope, type AiKeyUsage } from "@/types/ai.types"
import { cn } from "@/lib/utils"
import { modelOptionLabel } from "./modelLabels"
import { usageNote } from "./keyUsage"

interface FavoriteModelsPanelProps {
  scope: AiKeyScope
  credential: AiCredential
  // Today's use of this key's models.
  usage: AiKeyUsage[]
  onDone: () => void
}

export function FavoriteModelsPanel({ scope, credential, usage, onDone }: FavoriteModelsPanelProps) {
  const models = useAiKeyModels(scope, credential.id, true)
  const save = useSetAiFavoriteModels(scope)
  const [search, setSearch] = useState("")
  const favorites = credential.favoriteModels
  const full = favorites.length >= MAX_FAVORITE_MODELS

  // A favourite the provider no longer lists stays here, so it can be unstarred.
  const listed = models.data ?? []
  const unlisted = favorites.filter((id) => !listed.some((m) => m.id === id)).map((id) => ({ id, label: id }))
  const term = search.trim().toLowerCase()
  const shown = [...unlisted, ...listed].filter((m) => `${m.id} ${m.label}`.toLowerCase().includes(term))

  const toggle = (id: string) =>
    save.mutate(
      { id: credential.id, models: favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id] },
      { onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save your favourites") }
    )

  return (
    <div className="w-full space-y-3 rounded-md border p-3" data-cy="ai-favorites">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">Star the models you switch between</p>
        <p className="text-xs text-muted-foreground">
          {favorites.length} of {MAX_FAVORITE_MODELS} chosen
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        They are also your backups: when a model runs out of quota or is rate-limited, only starred models are tried
        instead, in the order you starred them, this key first.
      </p>
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search models" aria-label="Search models" />
      {models.isLoading ? (
        <Spinner />
      ) : (
        <>
          {models.error && (
            <p className="text-xs text-destructive">
              {models.error instanceof ApiError ? models.error.message : "Couldn't load the models"}
            </p>
          )}
          {shown.length > 0 ? (
            <ul className="max-h-64 overflow-y-auto">
              {shown.map((m) => {
                const starred = favorites.includes(m.id)
                const note = usageNote(usage.find((u) => u.model === m.id))
                return (
                  <li key={m.id}>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-full justify-start"
                      aria-pressed={starred}
                      disabled={save.isPending || (!starred && full)}
                      onClick={() => toggle(m.id)}
                    >
                      <Star className={cn("size-4", starred && "fill-amber-400 text-amber-400")} />
                      <span className="truncate">{modelOptionLabel(m)}</span>
                      {note && <span className="ml-auto text-xs text-muted-foreground">{note}</span>}
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : (
            !models.error && <p className="text-xs text-muted-foreground">No model matches.</p>
          )}
        </>
      )}
      <Button size="sm" variant="outline" onClick={onDone}>
        Done
      </Button>
    </div>
  )
}
