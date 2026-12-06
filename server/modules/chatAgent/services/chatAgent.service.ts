// modules/chatAgent/services/chatAgent.service.ts
// The VS Code extension's AI chat: one step of the agent. Stateless, like the
// other code agents: the extension holds the chat and the turn, and sends them
// with every step.
//
// Access: the project must be one the caller can see, and they must take part
// in it (the same as filing a bug), since the agent changes the project's code.
// Each step runs through AiService ("chat_agent"), so the organisation's key,
// credits and the usage log apply. Nothing is stored: the chat stays in the
// developer's editor.
import type { ZodError } from "zod";
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { parseJson } from "../../ai/domain/parseJson";
import { fileEditsSchema } from "../../bugAgent/domain/bugAgentPrompt";
import {
  CHAT_AGENT_SYSTEM_PROMPT,
  MAX_REPLY_CHARS,
  buildChatAgentPrompt,
  chatAgentStepJsonSchema,
  chatAgentStepSchema,
  type ChatAgentStep,
} from "../domain/chatAgentPrompt";
import type { ChatAgentStepRequest } from "../validators/chatAgent.schema";
import type { Actor } from "../../../shared/types/actor";

type Ai = Pick<AiService, "generateJson">;
type Projects = Pick<ProjectService, "getProject" | "assertCanContribute">;

export interface ChatAgentStepResult {
  step: ChatAgentStep;
  // reply / write_file / edit_file: accepted, or why not (shown to the agent next step).
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

// Kept under the extension's 240-second wait (the Gemini adapter retries once).
const STEP_TIMEOUT_MS = 110_000;
const STEP_MAX_TOKENS = 16_000;

function problemsOf(error: ZodError): string[] {
  return error.errors.slice(0, 20).map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`);
}

// What the extension may act on. Which files may change is the extension's
// rule (it knows the folder); this checks the step is complete.
export function checkPart(step: ChatAgentStep): ChatAgentStepResult["part"] {
  switch (step.action) {
    case "reply": {
      const text = step.payload.trim();
      if (!text) return { ok: false, problems: ["payload: write your reply to the developer"] };
      return { ok: true, data: { text: text.slice(0, MAX_REPLY_CHARS) } };
    }
    case "write_file":
      if (!step.path.trim()) return { ok: false, problems: ["path: say which file to create"] };
      if (!step.payload) return { ok: false, problems: ["payload: the new file's content is empty"] };
      return { ok: true, data: null };
    case "edit_file": {
      if (!step.path.trim()) return { ok: false, problems: ["path: say which file to change"] };
      const json = parseJson(step.payload);
      if (json === undefined) return { ok: false, problems: ['payload is not valid JSON: send {"edits":[{"find":"…","replace":"…"}]}'] };
      const parsed = fileEditsSchema.safeParse(json);
      return parsed.success ? { ok: true, data: parsed.data } : { ok: false, problems: problemsOf(parsed.error) };
    }
    default:
      return null;
  }
}

export class ChatAgentService {
  static Instance = new ChatAgentService();

  constructor(
    private readonly ai: Ai = AiService.Instance,
    private readonly projects: Projects = ProjectService.Instance
  ) {}

  async step(actor: Actor, body: ChatAgentStepRequest): Promise<ChatAgentStepResult> {
    const project = await this.projects.getProject(actor, body.projectId);
    await this.projects.assertCanContribute(actor, body.projectId);

    const prompt = buildChatAgentPrompt({
      projectName: (project as { name?: string }).name ?? "",
      repository: body.repository,
      message: body.message,
      editor: body.editor,
      conversation: body.conversation,
      history: body.history,
      autoApply: body.autoApply,
      maxSteps: body.maxSteps,
    });

    const result = await this.ai.generateJson(actor, {
      feature: "chat_agent",
      projectId: body.projectId,
      system: CHAT_AGENT_SYSTEM_PROMPT,
      prompt,
      schema: chatAgentStepSchema,
      schemaName: "chat_agent_step",
      jsonSchema: chatAgentStepJsonSchema,
      maxOutputTokens: STEP_MAX_TOKENS,
      timeoutMs: STEP_TIMEOUT_MS,
    });

    return { step: result.data, part: checkPart(result.data), model: result.model, creditsCharged: result.creditsCharged };
  }
}
