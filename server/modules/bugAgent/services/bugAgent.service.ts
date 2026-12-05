// modules/bugAgent/services/bugAgent.service.ts
// The VS Code extension's bug runner:
//   - step():   one step of the bug agent. Stateless, like the testing-guide
//               agent: the extension holds the run and sends it each time.
//   - record(): what a run found (its outcome and details), kept on the bug.
//   - history() / latestForProject(): those records, for the web app's bug
//               pages and the extension's list.
//
// Access: the bug must be in a project the caller can see, and running the
// agent or recording a result needs someone taking part in the project (the
// same as filing a bug). Each step runs through AiService, so keys, credits
// and the usage log apply.
import type { ZodError } from "zod";
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { parseJson } from "../../ai/domain/parseJson";
import { AgentAttachmentService } from "../../ai/services/agentAttachments.service";
import { renderAttachmentList } from "../../ai/domain/agentAttachments";
import {
  BUG_AGENT_SYSTEM_PROMPT,
  MODE_WRITES,
  bugAgentStepJsonSchema,
  bugAgentStepSchema,
  bugReportSchema,
  buildBugAgentPrompt,
  fileEditsSchema,
  type BugAgentStep,
  type BugAgentMode,
} from "../domain/bugAgentPrompt";
import { isTestPath } from "../domain/testPaths";
import { BugCheckRepository, type BugCheckRow, type LatestBugCheckRow } from "../repositories/bugCheck.repository";
import type { BugAgentStepRequest, RecordBugCheckBody } from "../validators/bugAgent.schema";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { BugService } = require("../../bug/services/bug.service");
const { formatReferenceCode } = require("../../../shared/utils/referenceCode");
const { ActivityService } = require("../../activity/services/activity.service");

type Projects = Pick<ProjectService, "getProject" | "assertCanContribute">;
type Ai = Pick<AiService, "generateJson">;
type Bugs = { getAccessible: (actor: Actor, id: string) => Promise<any> };
type Checks = Pick<BugCheckRepository, "create" | "history" | "latestForProject">;
type Activity = { log: (actor: Actor, opts: Record<string, unknown>) => void };

export interface BugAgentStepResult {
  step: BugAgentStep;
  // report / write_file / edit_file: accepted, or why not (shown to the agent next step).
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

const KIND_LABEL: Record<string, string> = {
  investigate: "Investigated",
  test: "Ran the tests for",
  regression: "Wrote a regression test for",
  fix: "Worked on a fix for",
  verify: "Verified",
};

export class BugAgentService {
  static Instance = new BugAgentService();

  constructor(
    private readonly ai: Ai = AiService.Instance,
    private readonly projects: Projects = ProjectService.Instance,
    private readonly bugs: Bugs = BugService.Instance,
    private readonly checks: Checks = BugCheckRepository.Instance,
    private readonly activity: Activity = ActivityService.Instance,
    private readonly attachments: Pick<AgentAttachmentService, "forBug" | "resolveViews"> = AgentAttachmentService.Instance
  ) {}

  async step(actor: Actor, body: BugAgentStepRequest): Promise<BugAgentStepResult> {
    const bug = await this.bugs.getAccessible(actor, body.bugId);
    const project = await this.projects.getProject(actor, bug.projectId);
    await this.projects.assertCanContribute(actor, bug.projectId);
    // The files attached to the bug, and what the agent opened of them.
    const files = await this.attachments.forBug(bug.id).catch(() => []);
    const views = await this.attachments.resolveViews(files, body.history);

    const prompt = buildBugAgentPrompt({
      mode: body.mode,
      bug: {
        referenceCode: formatReferenceCode("BF", bug.bugNumber, bug.createdAt),
        title: bug.title,
        description: bug.description ?? "",
        stepsToReproduce: bug.stepsToReproduce ?? [],
        expectedBehavior: bug.expectedBehavior ?? null,
        actualBehavior: bug.actualBehavior ?? null,
        environment: bug.environment ?? null,
        severity: bug.severity,
        priority: bug.priority,
        status: bug.status,
      },
      projectName: (project as { name?: string }).name ?? "",
      repository: body.repository,
      testRunners: body.testRunners,
      history: views.history,
      attachments: renderAttachmentList(files),
      previousReport: body.previousReport,
      instructions: body.instructions,
      maxSteps: body.maxSteps,
    });

    const result = await this.ai.generateJson(actor, {
      feature: "bug_agent",
      projectId: bug.projectId,
      system: BUG_AGENT_SYSTEM_PROMPT,
      prompt,
      schema: bugAgentStepSchema,
      schemaName: "bug_agent_step",
      jsonSchema: bugAgentStepJsonSchema,
      images: views.media,
      maxOutputTokens: STEP_MAX_TOKENS,
      timeoutMs: STEP_TIMEOUT_MS,
    });

    return {
      step: result.data,
      part: checkPart(result.data, body.mode),
      model: result.model,
      creditsCharged: result.creditsCharged,
    };
  }

  async record(actor: Actor, bugId: string, body: RecordBugCheckBody): Promise<BugCheckRow> {
    const bug = await this.bugs.getAccessible(actor, bugId);
    await this.projects.assertCanContribute(actor, bug.projectId);
    const saved = await this.checks.create({
      bugId,
      projectId: bug.projectId,
      userId: actor.id,
      kind: body.kind,
      outcome: body.outcome,
      summary: body.summary,
      report: body.report,
      repository: body.repository ?? null,
      branch: body.branch ?? null,
      commitHash: body.commitHash ?? null,
      toolVersion: body.toolVersion ?? null,
      durationMs: body.durationMs ?? null,
    });
    const code = formatReferenceCode("BF", bug.bugNumber, bug.createdAt);
    this.activity.log(actor, {
      action: "bug.checked_in_code",
      summary: `${KIND_LABEL[body.kind] ?? "Checked"} bug ${code} in VS Code: ${body.outcome.replace(/_/g, " ")}`,
      entityType: "bug",
      entityId: bugId,
      metadata: { projectId: bug.projectId, kind: body.kind, outcome: body.outcome, checkId: saved.id },
    });
    return saved;
  }

  async history(actor: Actor, bugId: string, limit: number): Promise<BugCheckRow[]> {
    await this.bugs.getAccessible(actor, bugId);
    return this.checks.history(bugId, limit);
  }

  async latestForProject(actor: Actor, projectId: string): Promise<LatestBugCheckRow[]> {
    await this.projects.getProject(actor, projectId);
    return this.checks.latestForProject(projectId);
  }
}

// What the server checks before the extension acts on a step. The extension
// checks the same things (it is what touches the files); this is so a prompt
// or a modified client can't get a change past the mode's rule.
export function checkPart(step: BugAgentStep, mode: BugAgentMode): BugAgentStepResult["part"] {
  if (step.action === "report") {
    const json = parseJson(step.payload);
    if (json === undefined) return { ok: false, problems: ["payload is not valid JSON"] };
    const parsed = bugReportSchema.safeParse(json);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, problems: problemsOf(parsed.error) };
  }
  if (step.action !== "write_file" && step.action !== "edit_file") return null;

  const writes = MODE_WRITES[mode];
  if (writes === "none") {
    return { ok: false, problems: [`This is ${mode} mode: files can't be changed. Report what should change instead.`] };
  }
  if (!step.path.trim()) return { ok: false, problems: ["path: say which file to change"] };
  if (writes === "tests" && !isTestPath(step.path)) {
    return {
      ok: false,
      problems: [`${step.path} isn't a test file. In ${mode} mode only test files can be changed (e.g. *.test.ts, *.spec.js, tests/…).`],
    };
  }
  if (step.action === "edit_file") {
    const json = parseJson(step.payload);
    if (json === undefined) return { ok: false, problems: ["payload is not valid JSON"] };
    const parsed = fileEditsSchema.safeParse(json);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, problems: problemsOf(parsed.error) };
  }
  return step.payload.length ? { ok: true, data: null } : { ok: false, problems: ["payload: the new file's content is empty"] };
}
