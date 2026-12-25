// components/ai/AiFeatureModels.tsx — optionally pin individual AI features to
// saved key and model of the scope. Unpinned features use the
// key in use. Saved as soon as a model is picked.
import { useState } from "react"
import { toast } from "sonner"
import { SlidersHorizontal } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ApiError } from "@/transport/http"
import { useAuth } from "@/contexts/AuthContext"
import { useAiKeyModels, useAiKeys, useAiKeyUsage, useSetAiFeatureModel } from "@/hooks/useAi"
import {
  AI_FEATURES,
  aiKeyLabel,
  type AiCredential,
  type AiFeature,
  type AiKeyScope,
} from "@/types/ai.types"
import { ModelSelectItems } from "./ModelSelectItems"

const DEFAULT = "__default__"

export function AiFeatureModels({ scope }: { scope: AiKeyScope }) {
  const { can } = useAuth()
  const { data } = useAiKeys(scope)
  const keys = data?.keys ?? []
  // Only worth showing once there is a choice to make.
  if (keys.length === 0) return null
  const active = keys.find((k) => k.isActive) ?? null
  const features = AI_FEATURES.filter((f) => !("speech" in f) && (!("permission" in f) || can(f.permission)))

  return (
    <Card data-cy={`ai-feature-models-${scope}`}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SlidersHorizontal className="size-4" />
          Model for each feature
        </CardTitle>
        <CardDescription>
          Optional. Choose a different saved key or model for a feature; anything left on default uses the
          key in use{active ? ` (${aiKeyLabel(active, keys)} · ${active.model})` : ""}.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {features.map((feature) => (
          <FeatureRow key={feature.id} scope={scope} feature={feature.id} label={feature.label} description={feature.description} keys={keys} active={active} />
        ))}
      </CardContent>
    </Card>
  )
}

interface FeatureRowProps {
  scope: AiKeyScope
  feature: AiFeature
  label: string
  description: string
  keys: AiCredential[]
  active: AiCredential | null
}

function FeatureRow({ scope, feature, label, description, keys, active }: FeatureRowProps) {
  const pinned = keys.find((k) => k.featureModels?.[feature])
  // The key picked in this row; a model must follow before it's saved.
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = keys.find((k) => k.id === chosen) ?? pinned ?? null
  const setModel = useSetAiFeatureModel(scope)
  const models = useAiKeyModels(scope, selected?.id ?? null, selected !== null)
  const usage = useAiKeyUsage(scope).data ?? []
  const currentModel = selected && pinned?.id === selected.id ? pinned.featureModels[feature] : undefined

  const save = (target: { keyId: string; model: string } | null) =>
    setModel.mutate(
      { feature, target },
      {
        onSuccess: () => {
          setChosen(null)
          toast.success(target ? `${label} now use ${target.model}` : `${label} use the key in use`)
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save the model"),
      }
    )

  const options = models.data ?? []
  const withCurrent = currentModel && !options.some((m) => m.id === currentModel) ? [{ id: currentModel, label: currentModel }, ...options] : options

  return (
    <div className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0" data-cy={`ai-feature-${feature}`}>
      <div className="min-w-0 basis-full sm:min-w-48 sm:flex-1">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Select
        value={selected?.id ?? DEFAULT}
        onValueChange={(v) => {
          if (v === DEFAULT) {
            setChosen(null)
            if (pinned) save(null)
          } else {
            setChosen(v)
          }
        }}
        disabled={setModel.isPending}
      >
        <SelectTrigger className="w-full sm:w-72" aria-label={`Key for ${label}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT}>Default{active ? ` (${aiKeyLabel(active, keys)})` : ""}</SelectItem>
          {keys.map((k) => (
            <SelectItem key={k.id} value={k.id}>
              {aiKeyLabel(k, keys)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected && (
        <div className="grid w-full gap-1 sm:w-auto">
          {/* Remounted per key, so another key's model never lingers in the box. */}
          <Select
            key={selected.id}
            value={currentModel}
            onValueChange={(model) => save({ keyId: selected.id, model })}
            disabled={setModel.isPending || models.isLoading}
          >
            <SelectTrigger className="w-full sm:w-64" aria-label={`Model for ${label}`}>
              <SelectValue placeholder={models.isLoading ? "Loading models…" : "Choose a model"} />
            </SelectTrigger>
            <SelectContent>
              <ModelSelectItems
                models={withCurrent}
                favorites={selected.favoriteModels}
                usage={usage.filter((u) => u.keyId === selected.id)}
              />
            </SelectContent>
          </Select>
          {models.error && (
            <p className="max-w-64 text-xs text-destructive">
              {models.error instanceof ApiError ? models.error.message : "Couldn't load the models"}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
