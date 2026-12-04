// modules/testGuide/services/guideFromSpec.service.ts
// A testing guide from a written spec and design screenshots, in one AI
// request, saved as a draft like any other guide. Access is what creating a
// guide needs: someone taking part in the project.
import { AiService } from "../../ai/services/ai.service";
import type { AiImage } from "../../../infrastructure/ai/aiProvider";
import { ProjectService } from "../../project/services/project.service";
import {
  GUIDE_FROM_SPEC_SYSTEM_PROMPT,
  buildGuideFromSpecPrompt,
  specReplyJsonSchema,
  specReplySchema,
} from "../domain/guideFromSpecPrompt";
import { TestGuideService } from "./testGuide.service";
import type { Actor } from "../../../shared/types/actor";

export interface GuideFromSpecInput {
  projectId: string;
  request?: string;
  spec: string;
  specName?: string;
  images?: AiImage[];
}

export class GuideFromSpecService {
  static Instance = new GuideFromSpecService();

  constructor(
    private readonly ai: Pick<AiService, "generateJson"> = AiService.Instance,
    private readonly projects: Pick<ProjectService, "getProject" | "assertCanContribute"> = ProjectService.Instance,
    private readonly guides: Pick<TestGuideService, "create"> = TestGuideService.Instance
  ) {}

  async generate(actor: Actor, input: GuideFromSpecInput) {
    const project = await this.projects.getProject(actor, input.projectId);
    await this.projects.assertCanContribute(actor, input.projectId);

    const result = await this.ai.generateJson(actor, {
      feature: "test_guide_from_spec",
      projectId: input.projectId,
      system: GUIDE_FROM_SPEC_SYSTEM_PROMPT,
      prompt: buildGuideFromSpecPrompt({
        request: input.request ?? "",
        projectName: (project as { name?: string }).name ?? "",
        spec: input.spec,
        screenshots: input.images?.length ?? 0,
      }),
      images: input.images,
      schema: specReplySchema,
      schemaName: "testing_guide",
      jsonSchema: specReplyJsonSchema,
      maxOutputTokens: 32_000,
      timeoutMs: 240_000,
    });

    const guide = await this.guides.create(actor, {
      projectId: input.projectId,
      title: result.data.title,
      feature: result.data.feature || null,
      content: result.data.guide,
      source: {
        tool: "web-spec",
        model: result.model.slice(0, 100),
        prompt: (input.request || "").slice(0, 4000) || undefined,
        files: input.specName ? [input.specName.slice(0, 300)] : [],
      },
    });
    return { guide, imagesIgnored: result.imagesIgnored, model: result.model, creditsCharged: result.creditsCharged };
  }
}
