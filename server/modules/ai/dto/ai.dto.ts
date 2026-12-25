// modules/ai/dto/ai.dto.ts
// What the API returns about AI. A key is NEVER returned — only its last four
// characters — and the sealed ciphertext never leaves the repository layer.
import { AI_PROVIDER_LABELS, type AiModelInfo, type AiProviderId } from "../../../infrastructure/ai/aiProvider";
import type { AiCredential } from "../entities/aiCredential.entity";
import type { AiKeySource } from "../domain/aiErrors";
import type { BugReportDraft } from "../domain/bugReportDraft";
import type { FeatureRequestDraft } from "../domain/featureRequestDraft";
import type { TestCaseDraft } from "../domain/testCaseDraft";
import type { FailureExplanation } from "../domain/failureExplain";
import type { AnnouncementAudience, AnnouncementDraft, BannerDraft } from "../domain/announcementDraft";

export interface AiCredentialDTO {
  id: string;
  provider: AiProviderId;
  providerLabel: string;
  name: string | null;
  model: string;
  chatModel: string | null;
  featureModels: Record<string, string>;
  favoriteModels: string[];
  baseUrl: string | null;
  keyLast4: string;
  isActive: boolean;
  updatedAt: Date;
}

export function toCredentialDTO(row: AiCredential): AiCredentialDTO {
  return {
    id: row.id,
    provider: row.provider,
    providerLabel: AI_PROVIDER_LABELS[row.provider],
    name: row.name,
    model: row.model,
    chatModel: row.chatModel,
    featureModels: row.featureModels ?? {},
    favoriteModels: row.favoriteModels ?? [],
    baseUrl: row.baseUrl,
    keyLast4: row.keyLast4,
    isActive: row.isActive,
    updatedAt: row.updatedAt,
  };
}

export interface AiCredentialListDTO {
  // false when AI_KEYS_SECRET is unset: keys can't be saved, AI is off.
  storageReady: boolean;
  keys: AiCredentialDTO[];
}

export interface AiModelListDTO {
  models: AiModelInfo[];
}

// The assistant's drafts: every field of the form, plus follow-up questions
// and which fields are the AI's suggestion rather than the user's statement.
// imagesIgnored: the model couldn't read the screenshots and answered without them.
export type BugReportDraftDTO = BugReportDraft & AiDraftMeta & { imagesIgnored: boolean };
export type FeatureRequestDraftDTO = FeatureRequestDraft & AiDraftMeta;
export type TestCaseDraftDTO = TestCaseDraft & AiDraftMeta;
export type FailureExplanationDTO = FailureExplanation & AiDraftMeta;
export type BannerDraftDTO = BannerDraft & AiDraftMeta;
export type AnnouncementDraftDTO = AnnouncementDraft & AiDraftMeta;

export interface UpdateSuggestionsDTO extends AiDraftMeta {
  updates: {
    title: string;
    body: string;
    audience: AnnouncementAudience;
    // The changes it is about, as they're called on GitHub.
    from: { title: string; url: string }[];
  }[];
  // What the AI didn't suggest anything for, with the reason.
  leftOut: string[];
  // The newest change it read (its sha), so the page can tell when there are newer ones.
  upTo: string;
}

export interface AiDraftMeta {
  provider: AiProviderId;
  model: string;
  creditsCharged: number;
}

export interface AiStatusDTO {
  available: boolean;
  source: AiKeySource | null;
  provider: AiProviderId | null;
  providerLabel: string | null;
  model: string | null;
  storageReady: boolean;
  // The person's token balance; null = no metering in this organisation.
  credits: { balance: number } | null;
}
