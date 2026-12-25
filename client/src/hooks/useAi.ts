// hooks/useAi.ts — React Query bridge for AI settings (keys, models, tokens).
//
// Errors are thrown as ApiError and NOT toasted here: key and model errors are
// shown beside the field they belong to, so each component decides.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AiEndpoints } from "@/endpoints/ai.endpoints"
import { ApiError } from "@/transport/http"
import type {
  AiFeature,
  AiKeyScope,
  AiProviderId,
  AiUsagePeriod,
  AnnouncementDraftPayload,
  BannerDraftPayload,
  BugReportDraftPayload,
  ErrorExplainPayload,
  FailureExplainPayload,
  FeatureRequestDraftPayload,
  GrantAiCreditsPayload,
  ListAiModelsPayload,
  SaveAiKeyPayload,
} from "@/types/ai.types"

const AI_KEY = "ai"
// Separate from AI_KEY on purpose: listing a key's models calls the provider,
// so it must not refetch every time something else about AI changes.
const AI_MODELS_KEY = "ai-models"

function unwrap<T>(res: { success: boolean; data: T | null; message: string; statusCode: number; errors: ApiError["errors"] }): T {
  if (!res.success || res.data === null) throw new ApiError(res.message, res.statusCode, res.errors)
  return res.data
}

function ok(res: { success: boolean; message: string; statusCode: number; errors: ApiError["errors"] }) {
  if (!res.success) throw new ApiError(res.message, res.statusCode, res.errors)
}

export function useAiStatus(feature?: AiFeature, enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "status", feature ?? null],
    queryFn: async () => unwrap(await AiEndpoints.status(feature)),
    staleTime: 60_000,
    enabled,
  })
}

// ── Drafts ────────────────────────────────────────────────────────────────────

export function useBugReportDraft() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BugReportDraftPayload) => unwrap(await AiEndpoints.bugReportDraft(payload)),
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

export function useFeatureRequestDraft() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: FeatureRequestDraftPayload) => unwrap(await AiEndpoints.featureRequestDraft(payload)),
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

// The Announcements page: the banner's line, and what's-new updates from rough notes.
export function useBannerDraft() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: BannerDraftPayload) => unwrap(await AiEndpoints.bannerDraft(payload)),
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

export function useAnnouncementDraft() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: AnnouncementDraftPayload) => unwrap(await AiEndpoints.announcementDraft(payload)),
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

// Updates suggested from what changed in the last 24 hours. Runs only when asked to
// (refetch), because it spends tokens. It's a query so that the answer is still there
// after the admin leaves the page to look at one of the changes in the app.
export function useUpdateSuggestions() {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ["update-suggestions"],
    queryFn: async () => {
      try {
        return unwrap(await AiEndpoints.updateSuggestions())
      } finally {
        void qc.invalidateQueries({ queryKey: [AI_KEY] })
      }
    },
    enabled: false,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

export function useExplainFailure() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: FailureExplainPayload) => unwrap(await AiEndpoints.explainFailure(payload)),
    // The token balance changes.
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY, "status"] }),
  })
}

// "Explain" on a console error in a browser log (the AI error detective).
export function useExplainError() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: ErrorExplainPayload) => unwrap(await AiEndpoints.explainError(payload)),
    onSettled: () => qc.invalidateQueries({ queryKey: [AI_KEY, "status"] }),
  })
}

export function useAiUsage(days: AiUsagePeriod, enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "usage", days],
    queryFn: async () => unwrap(await AiEndpoints.usage(days)),
    placeholderData: keepPreviousData,
    enabled,
  })
}

// ── Keys ──────────────────────────────────────────────────────────────────────

export function useAiKeys(scope: AiKeyScope, enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "keys", scope],
    queryFn: async () => unwrap(await AiEndpoints.keys(scope)),
    enabled,
  })
}

// What ran on this scope's keys since the viewer's midnight.
export function useAiKeyUsage(scope: AiKeyScope) {
  const since = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
  return useQuery({
    queryKey: [AI_KEY, "key-usage", scope, since],
    queryFn: async () => unwrap(await AiEndpoints.keyUsage(scope, since)).usage,
    refetchInterval: 60_000,
  })
}

// Models available on a SAVED key — loaded only when asked for.
export function useAiKeyModels(scope: AiKeyScope, keyId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [AI_MODELS_KEY, scope, keyId],
    queryFn: async () => unwrap(await AiEndpoints.savedKeyModels(scope, keyId as string, {})).models,
    enabled: enabled && keyId !== null,
    staleTime: 10 * 60_000,
    retry: false,
  })
}

// Checks a TYPED key with the provider and returns its models.
export function useCheckAiKey(scope: AiKeyScope) {
  return useMutation({
    // id = the saved key being changed; null = a new key.
    mutationFn: async (vars: { id: string | null; provider: AiProviderId } & ListAiModelsPayload) => {
      const { id, provider, ...payload } = vars
      const res = id
        ? await AiEndpoints.savedKeyModels(scope, id, payload)
        : await AiEndpoints.models(scope, provider, payload)
      return unwrap(res).models
    },
  })
}

export function useSaveAiKey(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    // id null = add a new key, even if one for that provider is already saved.
    mutationFn: async (vars: { id: string | null; provider: AiProviderId } & SaveAiKeyPayload) => {
      const { id, provider, ...payload } = vars
      const res = id
        ? await AiEndpoints.updateKey(scope, id, payload)
        : await AiEndpoints.addKey(scope, provider, payload)
      return unwrap(res)
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: [AI_KEY] })
      qc.invalidateQueries({ queryKey: [AI_MODELS_KEY, scope, data.id] })
    },
  })
}

export function useActivateAiKey(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => ok(await AiEndpoints.activateKey(scope, id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

export function useRemoveAiKey(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => ok(await AiEndpoints.removeKey(scope, id)),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: [AI_KEY] })
      qc.removeQueries({ queryKey: [AI_MODELS_KEY, scope, id] })
    },
  })
}

// The one-click switch between a key's favourite models.
export function useSetAiKeyModel(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (vars: { id: string; model: string }) =>
      unwrap(await AiEndpoints.setKeyModel(scope, vars.id, vars.model)),
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

export function useSetAiFavoriteModels(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (vars: { id: string; models: string[] }) =>
      ok(await AiEndpoints.setFavoriteModels(scope, vars.id, vars.models)),
    // Stays pending until the list is back, so a second star can't undo the first.
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY, "keys", scope] }),
  })
}

// target null = the feature goes back to the key in use.
export function useSetAiFeatureModel(scope: AiKeyScope) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (vars: { feature: AiFeature; target: { keyId: string; model: string } | null }) =>
      ok(
        vars.target
          ? await AiEndpoints.setFeatureModel(scope, vars.feature, vars.target.keyId, vars.target.model)
          : await AiEndpoints.clearFeatureModel(scope, vars.feature)
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}

// ── Tokens ───────────────────────────────────────────────────────────────────

export function useMyAiCredits(page: number, limit = 10, enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "credits", "mine", page, limit],
    queryFn: async () => {
      const res = await AiEndpoints.myCredits(page, limit)
      return { summary: unwrap(res), meta: res.meta }
    },
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useClearAiCreditHistory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (dryRun: boolean) => unwrap(await AiEndpoints.clearCreditHistory(dryRun)),
    onSuccess: (_d, dryRun) => {
      if (!dryRun) qc.invalidateQueries({ queryKey: [AI_KEY, "credits"] })
    },
  })
}

export function useAiCreditSummary(enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "credits", "summary"],
    queryFn: async () => unwrap(await AiEndpoints.creditSummary()),
    // Also read by the app header on every page.
    staleTime: 30_000,
    enabled,
  })
}

export function useAiCreditAccounts(params: { search?: string; page: number; limit: number }, enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "credits", "accounts", params],
    queryFn: async () => {
      const res = await AiEndpoints.creditAccounts(params)
      if (!res.success) throw new ApiError(res.message, res.statusCode)
      return { data: res.data ?? [], meta: res.meta }
    },
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useGrantAiCredits() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: GrantAiCreditsPayload) => unwrap(await AiEndpoints.grantCredits(payload)),
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY, "credits"] }),
  })
}

export function useAiMetering(enabled = true) {
  return useQuery({
    queryKey: [AI_KEY, "credits", "metering"],
    queryFn: async () => unwrap(await AiEndpoints.metering()),
    enabled,
  })
}

export function useSetAiMetering() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (metered: boolean) => unwrap(await AiEndpoints.setMetering(metered)),
    // Metering changes what the status and the tokens cards show.
    onSuccess: () => qc.invalidateQueries({ queryKey: [AI_KEY] }),
  })
}
