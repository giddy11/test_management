// modules/flowVideo/services/flowVideoTranscriptClean.service.ts
// "Clean up with AI" on a transcript (feature flow_video_guide): the words as the
// speech recogniser heard them go in, the same words tidied come back. Nothing is saved
// here. The person looks at the result in the transcript box (in the web app, or the
// browser extension's review step) and keeps it by saving, or puts the old text back.
//
// It is not tied to a saved video, so it also works on a transcript that is still being
// edited before the video is saved. What it needs is the project (to check the person can
// open it, and to tell the AI what the product is, so it can tell a misheard word from a
// real one). AI use needs the ai.use permission (at the route) and runs on the
// organisation's or the person's own key, as any AI feature does. A request that fails
// costs nothing.
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import type { Actor } from "../../../shared/types/actor";
import {
  CLEAN_JSON_SCHEMA_NAME,
  CLEAN_MAX_CHARS,
  CLEAN_SYSTEM_PROMPT,
  buildCleanPrompt,
  cleanJsonSchema,
  cleanReplySchema,
  finishClean,
  parseLines,
  type CleanedTranscript,
} from "../domain/transcriptClean";

const { AppError } = require("../../../shared/errors/AppError");

// Under this there is nothing to tidy.
const MIN_CHARS = 20;

export interface CleanTranscriptInput {
  projectId: string;
  transcript: string;
  title?: string | null;
  description?: string | null;
}

export class FlowVideoTranscriptCleanService {
  static Instance = new FlowVideoTranscriptCleanService();

  constructor(
    private readonly projects: Pick<ProjectService, "getProject"> = ProjectService.Instance,
    private readonly ai: Pick<AiService, "generateJson"> = AiService.Instance
  ) {}

  async clean(actor: Actor, input: CleanTranscriptInput) {
    const project = await this.projects.getProject(actor, input.projectId); // access check

    const lines = parseLines(input.transcript);
    const chars = lines.reduce((total, l) => total + l.text.length, 0);
    if (chars < MIN_CHARS) throw new AppError("There is too little in the transcript to clean up.", 422);
    if (input.transcript.length > CLEAN_MAX_CHARS) {
      throw new AppError(
        `This transcript is too long to clean up in one go (${input.transcript.length.toLocaleString("en-US")} characters; the most is ${CLEAN_MAX_CHARS.toLocaleString("en-US")}). Clean it in parts.`,
        422
      );
    }

    const result = await this.ai.generateJson(actor, {
      feature: "flow_video_guide",
      projectId: input.projectId,
      system: CLEAN_SYSTEM_PROMPT,
      prompt: buildCleanPrompt({
        projectName: (project as { name?: string })?.name ?? "",
        projectDescription: (project as { description?: string | null })?.description ?? null,
        title: input.title ?? null,
        description: input.description ?? null,
        lines,
      }),
      schema: cleanReplySchema,
      schemaName: CLEAN_JSON_SCHEMA_NAME,
      jsonSchema: cleanJsonSchema as unknown as Record<string, unknown>,
      // The answer is about as long as the transcript, plus the JSON around each line.
      maxOutputTokens: Math.min(16_000, Math.ceil(chars / 3) + lines.length * 16 + 800),
      timeoutMs: 120_000,
    });

    const cleaned: CleanedTranscript | null = finishClean(lines, result.data);
    if (!cleaned || !cleaned.transcript.trim()) {
      throw new AppError("The AI's answer didn't match this transcript, so nothing was changed. Try again.", 422);
    }
    return { ...cleaned, provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }
}
