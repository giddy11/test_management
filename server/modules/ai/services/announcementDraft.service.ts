// modules/ai/services/announcementDraft.service.ts
// AI help on the platform owner's Announcements page: the site-wide banner
// finished from a few words, "what's new" updates written from rough notes, and
// updates suggested from what changed in the app in the last 24 hours.
//
// Access is exactly what putting the real thing live needs (banner.publish,
// announcement.manage). Nothing is saved or published: the draft fills the form.
import { AiService } from "./ai.service";
import {
  ANNOUNCEMENT_SYSTEM_PROMPT,
  BANNER_SYSTEM_PROMPT,
  SUGGESTIONS_SYSTEM_PROMPT,
  announcementJsonSchema,
  announcementReplySchema,
  bannerJsonSchema,
  bannerReplySchema,
  buildAnnouncementPrompt,
  buildBannerPrompt,
  buildSuggestionsPrompt,
  finishAnnouncements,
  finishBanner,
  finishSuggestions,
  suggestionsJsonSchema,
  suggestionsReplySchema,
} from "../domain/announcementDraft";
import type { AnnouncementDraftDTO, BannerDraftDTO, UpdateSuggestionsDTO } from "../dto/ai.dto";
import type { AnnouncementDraftBody, BannerDraftBody } from "../validators/ai.schema";
import { AppUpdateRepository } from "../../appUpdate/repositories/appUpdate.repository";
import { RecentChangesService } from "../../appUpdate/services/recentChanges.service";
import { AppError } from "../../../shared/errors/AppError";
import type { Actor } from "../../../shared/types/actor";

const { assertPermission } = require("../../../shared/access/can");

// How many published updates the AI is shown, so it doesn't suggest them again.
const ALREADY_ANNOUNCED = 10;

export class AnnouncementDraftService {
  static Instance = new AnnouncementDraftService();

  constructor(
    private readonly ai: AiService = AiService.Instance,
    private readonly recentChanges: Pick<RecentChangesService, "details"> = RecentChangesService.Instance,
    private readonly published: Pick<AppUpdateRepository, "findAll"> = AppUpdateRepository.Instance
  ) {}

  async banner(actor: Actor, body: BannerDraftBody): Promise<BannerDraftDTO> {
    assertPermission(actor, "banner.publish");

    const result = await this.ai.generateJson(actor, {
      feature: "announcement_draft",
      system: BANNER_SYSTEM_PROMPT,
      prompt: buildBannerPrompt(body),
      schema: bannerReplySchema,
      schemaName: "site_banner",
      jsonSchema: bannerJsonSchema,
      maxOutputTokens: 6000,
      // One line, and the admin is waiting for it.
      reasoning: "low",
      rejectionHints: [
        {
          includes: "was empty",
          message: "The AI couldn't write a banner from that. Add a few more words and try again.",
        },
      ],
    });

    return { ...finishBanner(result.data), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }

  async updates(actor: Actor, body: AnnouncementDraftBody): Promise<AnnouncementDraftDTO> {
    assertPermission(actor, "announcement.manage");

    const result = await this.ai.generateJson(actor, {
      feature: "announcement_draft",
      system: ANNOUNCEMENT_SYSTEM_PROMPT,
      prompt: buildAnnouncementPrompt(body),
      schema: announcementReplySchema,
      schemaName: "announcements",
      jsonSchema: announcementJsonSchema,
      maxOutputTokens: 12_000,
      rejectionHints: [
        {
          includes: "no usable updates",
          message: "The AI couldn't write an update from that. Add a sentence or two about what changed and try again.",
        },
      ],
    });

    return {
      ...finishAnnouncements(result.data, body.updates?.length ?? 0),
      provider: result.provider,
      model: result.model,
      creditsCharged: result.creditsCharged,
    };
  }

  // Updates about what changed in the app in the last 24 hours, for the admin to pick from.
  async suggestions(actor: Actor): Promise<UpdateSuggestionsDTO> {
    assertPermission(actor, "announcement.manage");

    const [changes, announced] = await Promise.all([this.recentChanges.details(), this.published.findAll(ALREADY_ANNOUNCED)]);
    if (changes.length === 0) throw new AppError("Nothing has changed in the last 24 hours.", 409);

    const result = await this.ai.generateJson(actor, {
      feature: "announcement_draft",
      system: SUGGESTIONS_SYSTEM_PROMPT,
      prompt: buildSuggestionsPrompt({ changes, announced }),
      schema: suggestionsReplySchema,
      schemaName: "update_suggestions",
      jsonSchema: suggestionsJsonSchema,
    });

    const { updates, leftOut } = finishSuggestions(result.data, changes.length);
    return {
      updates: updates.map(({ changes: numbers, ...update }) => ({
        ...update,
        from: numbers.map((n) => ({ title: changes[n - 1].title, url: changes[n - 1].url })),
      })),
      leftOut,
      upTo: changes[changes.length - 1].sha,
      provider: result.provider,
      model: result.model,
      creditsCharged: result.creditsCharged,
    };
  }
}
