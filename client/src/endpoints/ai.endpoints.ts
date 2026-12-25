// endpoints/ai.endpoints.ts — AI settings: provider keys, per-feature models, tokens.
// Key scope "org" hits /ai/org/… (ai.managekeys), "own" hits /ai/me/… (ai.ownkey).
import { wrapCall } from "@/transport/http"
import type {
  AiCreditAccount,
  AiCreditsOrgSummary,
  AiCreditsSummary,
  AiCredential,
  AiCredentialList,
  AiFeature,
  AiKeyScope,
  AiKeyUsage,
  AiModelInfo,
  AiProviderId,
  AiStatus,
  AiUsagePeriod,
  AiUsageReport,
  AnnouncementDraft,
  AnnouncementDraftPayload,
  BannerDraft,
  BannerDraftPayload,
  BugReportDraft,
  BugReportDraftPayload,
  ErrorExplainPayload,
  FailureExplainPayload,
  FailureExplanation,
  FeatureRequestDraft,
  FeatureRequestDraftPayload,
  GrantAiCreditsPayload,
  ListAiModelsPayload,
  SaveAiKeyPayload,
  UpdateSuggestions,
} from "@/types/ai.types"

const base = (scope: AiKeyScope) => `/api/v1/ai/${scope === "org" ? "org" : "me"}`

// Checking a key calls the provider, which can be slow.
const KEY_CHECK_TIMEOUT = 30_000
// A draft waits for the model to write (the server allows 90 s, plus one retry).
const DRAFT_TIMEOUT = 120_000

export const AiEndpoints = {
  status: (feature?: AiFeature) =>
    wrapCall<AiStatus>("GET", "/api/v1/ai/status", feature ? { feature } : undefined),

  // ── Drafts (suggestions only — nothing is saved) ────────────────────────────
  bugReportDraft: (payload: BugReportDraftPayload) =>
    wrapCall<BugReportDraft>("POST", "/api/v1/ai/bug-report-draft", payload as unknown as Record<string, unknown>, {
      timeoutMs: DRAFT_TIMEOUT,
    }),

  featureRequestDraft: (payload: FeatureRequestDraftPayload) =>
    wrapCall<FeatureRequestDraft>(
      "POST",
      "/api/v1/ai/feature-request-draft",
      payload as unknown as Record<string, unknown>,
      { timeoutMs: DRAFT_TIMEOUT }
    ),

  bannerDraft: (payload: BannerDraftPayload) =>
    wrapCall<BannerDraft>("POST", "/api/v1/ai/banner-draft", payload as unknown as Record<string, unknown>, {
      timeoutMs: DRAFT_TIMEOUT,
    }),

  announcementDraft: (payload: AnnouncementDraftPayload) =>
    wrapCall<AnnouncementDraft>("POST", "/api/v1/ai/announcement-draft", payload as unknown as Record<string, unknown>, {
      timeoutMs: DRAFT_TIMEOUT,
    }),

  // The server reads the changes itself, so there is nothing to send.
  updateSuggestions: () =>
    wrapCall<UpdateSuggestions>("POST", "/api/v1/ai/update-suggestions", undefined, { timeoutMs: DRAFT_TIMEOUT }),

  explainFailure: (payload: FailureExplainPayload) =>
    wrapCall<FailureExplanation>("POST", "/api/v1/ai/explain-failure", payload as unknown as Record<string, unknown>, {
      timeoutMs: DRAFT_TIMEOUT,
    }),

  explainError: (payload: ErrorExplainPayload) =>
    wrapCall<FailureExplanation>("POST", "/api/v1/ai/explain-error", payload as unknown as Record<string, unknown>, {
      timeoutMs: DRAFT_TIMEOUT,
    }),

  usage: (days: AiUsagePeriod) => wrapCall<AiUsageReport>("GET", "/api/v1/ai/org/usage", { days }),

  // ── Keys ─────────────────────────────────────────────────────────────────────
  keys: (scope: AiKeyScope) => wrapCall<AiCredentialList>("GET", `${base(scope)}/credentials`),

  keyUsage: (scope: AiKeyScope, since: string) =>
    wrapCall<{ usage: AiKeyUsage[] }>("GET", `${base(scope)}/key-usage`, { since }),

  // Models for a typed key that isn't saved yet.
  models: (scope: AiKeyScope, provider: AiProviderId, payload: ListAiModelsPayload) =>
    wrapCall<{ models: AiModelInfo[] }>(
      "POST",
      `${base(scope)}/credentials/models`,
      { provider, ...payload },
      { timeoutMs: KEY_CHECK_TIMEOUT }
    ),

  // Models for a saved key (or a replacement typed over it).
  savedKeyModels: (scope: AiKeyScope, id: string, payload: ListAiModelsPayload) =>
    wrapCall<{ models: AiModelInfo[] }>(
      "POST",
      `${base(scope)}/credentials/${id}/models`,
      payload as unknown as Record<string, unknown>,
      { timeoutMs: KEY_CHECK_TIMEOUT }
    ),

  addKey: (scope: AiKeyScope, provider: AiProviderId, payload: SaveAiKeyPayload) =>
    wrapCall<AiCredential>("POST", `${base(scope)}/credentials`, { provider, ...payload }, {
      timeoutMs: KEY_CHECK_TIMEOUT,
    }),

  updateKey: (scope: AiKeyScope, id: string, payload: SaveAiKeyPayload) =>
    wrapCall<AiCredential>("PUT", `${base(scope)}/credentials/${id}`, payload as unknown as Record<string, unknown>, {
      timeoutMs: KEY_CHECK_TIMEOUT,
    }),

  activateKey: (scope: AiKeyScope, id: string) =>
    wrapCall<null>("POST", `${base(scope)}/credentials/${id}/activate`),

  removeKey: (scope: AiKeyScope, id: string) =>
    wrapCall<null>("DELETE", `${base(scope)}/credentials/${id}`),

  setKeyModel: (scope: AiKeyScope, id: string, model: string) =>
    wrapCall<AiCredential>("PUT", `${base(scope)}/credentials/${id}/model`, { model }),

  setFavoriteModels: (scope: AiKeyScope, id: string, models: string[]) =>
    wrapCall<null>("PUT", `${base(scope)}/credentials/${id}/favorite-models`, { models }),

  setFeatureModel: (scope: AiKeyScope, feature: AiFeature, keyId: string, model: string) =>
    wrapCall<null>("PUT", `${base(scope)}/feature-models/${feature}`, { keyId, model }),

  clearFeatureModel: (scope: AiKeyScope, feature: AiFeature) =>
    wrapCall<null>("DELETE", `${base(scope)}/feature-models/${feature}`),

  // ── Tokens ──────────────────────────────────────────────────────────────────
  myCredits: (page: number, limit: number) =>
    wrapCall<AiCreditsSummary>("GET", "/api/v1/ai/me/credits", { page, limit }),

  clearCreditHistory: (dryRun: boolean) =>
    wrapCall<{ count: number }>("POST", "/api/v1/ai/me/credits/clear-history", { dryRun }),

  creditSummary: () => wrapCall<AiCreditsOrgSummary>("GET", "/api/v1/ai/org/credits/summary"),

  creditAccounts: (params: { search?: string; page: number; limit: number }) =>
    wrapCall<AiCreditAccount[]>("GET", "/api/v1/ai/org/credits/accounts", params),

  grantCredits: (payload: GrantAiCreditsPayload) =>
    wrapCall<{ userId: string; balance: number }>(
      "POST",
      "/api/v1/ai/org/credits/grants",
      payload as unknown as Record<string, unknown>
    ),

  metering: () => wrapCall<{ metered: boolean }>("GET", "/api/v1/ai/org/credits/metering"),

  setMetering: (metered: boolean) =>
    wrapCall<{ metered: boolean }>("PUT", "/api/v1/ai/org/credits/metering", { metered }),
}
