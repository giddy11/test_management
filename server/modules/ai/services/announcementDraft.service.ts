// modules/ai/services/announcementDraft.service.ts
// AI help on the platform owner's Announcements page: the site-wide banner
// finished from a few words, and "what's new" updates written from rough notes.
//
// Access is exactly what putting the real thing live needs (banner.publish,
// announcement.manage). Nothing is saved or published: the draft fills the form.
import { AiService } from "./ai.service";
import {
  ANNOUNCEMENT_SYSTEM_PROMPT,
  BANNER_SYSTEM_PROMPT,
  announcementJsonSchema,
  announcementReplySchema,
  bannerJsonSchema,
  bannerReplySchema,
  buildAnnouncementPrompt,
  buildBannerPrompt,
  finishAnnouncements,
  finishBanner,
} from "../domain/announcementDraft";
import type { AnnouncementDraftDTO, BannerDraftDTO } from "../dto/ai.dto";
import type { AnnouncementDraftBody, BannerDraftBody } from "../validators/ai.schema";
import type { Actor } from "../../../shared/types/actor";

const { assertPermission } = require("../../../shared/access/can");

export class AnnouncementDraftService {
  static Instance = new AnnouncementDraftService();

  constructor(private readonly ai: AiService = AiService.Instance) {}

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
}
