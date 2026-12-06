// modules/ai/services/browserTestAgent.service.ts
// "Run with AI" in the browser extension: one action of the agent that carries
// out a test case in the tester's own tab (domain/browserTestAgent.ts).
//
// Access is the same as drafting from that test case: the caller contributes
// to the project, and the test case is readable and belongs to it. The case's
// title, steps and expected result are read here, not taken from the request,
// so the agent always works from the case as it is saved. If the project
// lists its websites, the page must be on one of them. Nothing is saved:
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
import { siteMatches } from "../../project/domain/projectPlaces";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 80);
  }
}

// Per attempt. The SDKs retry a timed-out or failed attempt once, so a step
// can take about twice this. The extension waits longer than that
// (BROWSER_STEP_TIMEOUT_MS in chrome-extension/src/shared/api.ts): keep them
// apart, or the tester sees "took too long" while the server is still working.
const STEP_TIMEOUT_MS = 75_000;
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
    // The AI acts on the page, so a project that lists its websites keeps it on
    // them: a run started on another site (a wrong project picked, say) stops
    // here, before any AI cost.
    if (project.sites?.length && !siteMatches(project.sites, body.page.url)) {
      throw new AppError(
        `This page (${hostOf(body.page.url)}) isn't one of the websites listed for ${project.name || "this project"}, so the AI won't test it here. ` +
          "Check that the right project is picked, or ask a team lead to add the site to the project.",
        422
      );
    }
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
      // Each step is one quick choice of what to do next, and the tester is
      // watching: a model that thinks hard by default (Gemini 3) is told not to.
      reasoning: "low",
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
