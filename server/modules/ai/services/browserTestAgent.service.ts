// modules/ai/services/browserTestAgent.service.ts
// "Run with AI" in the browser extension: one action of the agent that carries
// out a test case in the tester's own tab (domain/browserTestAgent.ts).
//
// Access is the same as drafting from that test case: the caller contributes
// to the project, and the test case is readable and belongs to it. The case's
// title, steps and expected result are read here, not taken from the request,
// so the agent always works from the case as it is saved. Nothing is saved:
// the tester reviews the verdict and records the result the ordinary way.
import { AiService } from "./ai.service";
import { DraftContextService } from "./draftContext.service";
import {
  BROWSER_TEST_SYSTEM_PROMPT,
  browserStepJsonSchema,
  browserStepReplySchema,
  buildBrowserTestPrompt,
  finishBrowserStep,
  type BrowserStep,
} from "../domain/browserTestAgent";
import type { BrowserTestStepBody } from "../validators/ai.schema";
import type { Actor } from "../../../shared/types/actor";

const STEP_TIMEOUT_MS = 90_000;
// Room for a reasoning model's thinking as well as the small JSON reply.
const STEP_MAX_TOKENS = 4000;

export interface BrowserTestStepDTO {
  step: BrowserStep;
  provider: string;
  model: string;
  creditsCharged: number;
  imagesIgnored: boolean;
}

export class BrowserTestAgentService {
  static Instance = new BrowserTestAgentService();

  constructor(
    private readonly ai: AiService = AiService.Instance,
    private readonly context: DraftContextService = DraftContextService.Instance
  ) {}

  async step(actor: Actor, body: BrowserTestStepBody): Promise<BrowserTestStepDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);
    const { testCase } = await this.context.testCase(actor, body.testCaseId, body.projectId);

    const result = await this.ai.generateJson(actor, {
      feature: "browser_test_agent",
      projectId: body.projectId,
      system: BROWSER_TEST_SYSTEM_PROMPT,
      prompt: buildBrowserTestPrompt({
        testCase,
        notes: body.notes,
        projectDescription: project.description,
        history: body.history,
        page: body.page,
        screenshot: Boolean(body.images?.length),
        maxSteps: body.maxSteps,
      }),
      images: body.images,
      schema: browserStepReplySchema,
      schemaName: "browser_test_step",
      jsonSchema: browserStepJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: STEP_MAX_TOKENS,
      timeoutMs: STEP_TIMEOUT_MS,
      rejectionHints: [
        {
          includes: "needs the [number]",
          message: "The AI picked an action without saying which element. Try running the case again.",
        },
      ],
    });

    return {
      step: finishBrowserStep(result.data),
      provider: result.provider,
      model: result.model,
      creditsCharged: result.creditsCharged,
      imagesIgnored: result.imagesIgnored,
    };
  }
}
