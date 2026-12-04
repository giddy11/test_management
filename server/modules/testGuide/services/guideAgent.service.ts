// modules/testGuide/services/guideAgent.service.ts
// One step of the testing-guide agent. Stateless: the VS Code extension holds
// the run (history, the parts written so far) and sends it with every step.
//
// Access is what creating a guide needs: someone taking part in the project.
// The request runs through AiService, so the usual keys, credits, usage log
// and error messages apply — and each step is one priced request.
//
// A write_overview / write_section payload is parsed and validated here, so
// the extension only ever keeps parts the API will accept. A part that fails
// comes back with its problems, which the extension shows the agent on the
// next step so it can fix them.
import type { ZodError } from "zod";
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { parseJson } from "../../ai/domain/parseJson";
import {
  GUIDE_AGENT_SYSTEM_PROMPT,
  agentStepJsonSchema,
  agentStepSchema,
  REVIEW_INSTRUCTION,
  buildGuideAgentPrompt,
  type AgentStep,
} from "../domain/guideAgentPrompt";
import { section } from "../../ai/domain/prompt";
import { guideOverviewSchema, guideSectionSchema } from "../validators/testGuideContent.schema";
import type { AgentStepRequest } from "../validators/guideAgent.schema";
import type { Actor } from "../../../shared/types/actor";

type Projects = Pick<ProjectService, "getProject" | "assertCanContribute">;
type Ai = Pick<AiService, "generateJson">;

export interface AgentStepResult {
  step: AgentStep;
  // write_overview / write_section: the validated part, or why it was refused.
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

// The Gemini adapter retries a timed-out call once, so the worst case is twice
// this: kept under the extension's 240-second wait.
const STEP_TIMEOUT_MS = 110_000;
const STEP_MAX_TOKENS = 16_000;

function problemsOf(error: ZodError): string[] {
  return error.errors.slice(0, 20).map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`);
}

export class GuideAgentService {
  static Instance = new GuideAgentService();

  constructor(
    private readonly ai: Ai = AiService.Instance,
    private readonly projects: Projects = ProjectService.Instance
  ) {}

  async step(actor: Actor, body: AgentStepRequest): Promise<AgentStepResult> {
    const project = await this.projects.getProject(actor, body.projectId);
    await this.projects.assertCanContribute(actor, body.projectId);

    const prompt = buildGuideAgentPrompt({
      request: body.request,
      projectName: (project as { name?: string }).name ?? "",
      repository: body.repository,
      history: body.history,
      outline: body.outline,
      maxSteps: body.maxSteps,
      update: body.update,
    });
    const ask = (text: string) =>
      this.ai.generateJson(actor, {
        feature: "test_guide_agent",
        projectId: body.projectId,
        system: GUIDE_AGENT_SYSTEM_PROMPT,
        prompt: text,
        schema: agentStepSchema,
        schemaName: "guide_agent_step",
        jsonSchema: agentStepJsonSchema,
        maxOutputTokens: STEP_MAX_TOKENS,
        timeoutMs: STEP_TIMEOUT_MS,
      });

    let result = await ask(prompt);
    let creditsCharged = result.creditsCharged;

    // The first time the agent says "finish", make it check the guide against
    // its own inventory. Whatever it answers is the step: more writing, more
    // reading, or finish again. The "Review:" prefix on the thought is what
    // later requests see, so this happens once per run.
    if (result.data.action === "finish" && this.shouldReview(body)) {
      try {
        const review = await ask(`${prompt}\n\n${section("review", REVIEW_INSTRUCTION)}`);
        creditsCharged += review.creditsCharged;
        result = { ...review, data: { ...review.data, thought: `Review: ${review.data.thought}`.slice(0, 1000) } };
      } catch {
        // The review is an extra. If it fails, the guide is as complete as it was.
      }
    }

    return {
      step: result.data,
      part: this.checkPart(result.data),
      model: result.model,
      creditsCharged,
    };
  }

  // A review costs one more request, so only a guide that exists, with steps
  // to spare, and not a refresh (which is already targeted) gets one.
  private shouldReview(body: AgentStepRequest): boolean {
    if (body.update?.mode === "refresh") return false;
    if (!body.outline.overviewWritten || body.outline.sections.length === 0) return false;
    if (body.history.some((h) => h.thought.startsWith("Review:"))) return false;
    return body.maxSteps - body.history.length >= 4;
  }

  private checkPart(step: AgentStep): AgentStepResult["part"] {
    if (step.action !== "write_overview" && step.action !== "write_section") return null;
    const json = parseJson(step.payload);
    if (json === undefined) return { ok: false, problems: ["payload is not valid JSON"] };
    const parsed = (step.action === "write_overview" ? guideOverviewSchema : guideSectionSchema).safeParse(json);
    if (!parsed.success) return { ok: false, problems: problemsOf(parsed.error) };
    if (step.action === "write_section" && !(parsed.data as { id?: string }).id) {
      return { ok: false, problems: ["id: give the section an id so it can be replaced later"] };
    }
    return { ok: true, data: parsed.data };
  }
}
