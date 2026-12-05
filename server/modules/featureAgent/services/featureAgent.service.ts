// modules/featureAgent/services/featureAgent.service.ts
// The VS Code extension's Feature Fit analysis:
//   - step():   one step of the feature agent. Stateless, like the bug agent:
//               the extension holds the run and sends it each time.
//   - record(): the finished analysis. The score, verdict and quadrant are
//               worked out HERE from the agent's ratings and the request's
//               real votes and comments, whatever the client sent.
//   - history() / latestForProject(): those records, for the web app's
//               feature request pages, the opportunity matrix and the
//               extension's list.
//
// Access: the request must be in a project the caller can see, and running
// the agent or recording a result needs someone taking part in the project.
// Each step runs through AiService, so keys, credits and the usage log apply.
import type { ZodError } from "zod";
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { parseJson } from "../../ai/domain/parseJson";
import { AgentAttachmentService } from "../../ai/services/agentAttachments.service";
import { renderAttachmentList } from "../../ai/domain/agentAttachments";
import {
  FEATURE_AGENT_SYSTEM_PROMPT,
  buildFeatureAgentPrompt,
  featureAgentStepJsonSchema,
  featureAgentStepSchema,
  featureReportSchema,
  type FeatureAgentStep,
} from "../domain/featureAgentPrompt";
import { computeFit, FIT_DIMENSIONS, type FitDimension } from "../domain/featureScore";
import {
  FeatureAssessmentRepository,
  type FeatureAssessmentRow,
  type LatestFeatureAssessmentRow,
} from "../repositories/featureAssessment.repository";
import type { FeatureAgentStepRequest, RecordFeatureAssessmentBody } from "../validators/featureAgent.schema";
import type { Actor } from "../../../shared/types/actor";

const { FeatureRequestService } = require("../../featureRequest/services/featureRequest.service");
const { formatReferenceCode } = require("../../../shared/utils/referenceCode");
const { ActivityService } = require("../../activity/services/activity.service");

type Projects = Pick<ProjectService, "getProject" | "assertCanContribute">;
type Ai = Pick<AiService, "generateJson">;
type Requests = { getAccessible: (actor: Actor, id: string) => Promise<any> };
type Assessments = Pick<FeatureAssessmentRepository, "create" | "history" | "latestForProject" | "otherRequests" | "countOtherRequests">;
type Activity = { log: (actor: Actor, opts: Record<string, unknown>) => void };

export interface FeatureAgentStepResult {
  step: FeatureAgentStep;
  // report: accepted, or why not (shown to the agent next step).
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  // The project's other requests, so the extension can turn the codes the
  // agent names into ids. Only on the first step.
  otherRequests?: { id: string; referenceCode: string; title: string }[];
  model: string;
  creditsCharged: number;
}

// Kept under the extension's 240-second wait (the Gemini adapter retries once).
const STEP_TIMEOUT_MS = 110_000;
const STEP_MAX_TOKENS = 12_000;

const VERDICT_LABEL: Record<string, string> = {
  build_now: "build it",
  worth_it: "worth building",
  maybe_later: "maybe later",
  not_now: "not now",
  needs_info: "needs more detail",
};

function problemsOf(error: ZodError): string[] {
  return error.errors.slice(0, 20).map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`);
}

export class FeatureAgentService {
  static Instance = new FeatureAgentService();

  constructor(
    private readonly ai: Ai = AiService.Instance,
    private readonly projects: Projects = ProjectService.Instance,
    private readonly requests: Requests = FeatureRequestService.Instance,
    private readonly assessments: Assessments = FeatureAssessmentRepository.Instance,
    private readonly activity: Activity = ActivityService.Instance,
    private readonly attachments: Pick<AgentAttachmentService, "forFeatureRequest" | "resolveViews"> = AgentAttachmentService.Instance
  ) {}

  async step(actor: Actor, body: FeatureAgentStepRequest): Promise<FeatureAgentStepResult> {
    const fr = await this.requests.getAccessible(actor, body.featureRequestId);
    const project = await this.projects.getProject(actor, fr.projectId);
    await this.projects.assertCanContribute(actor, fr.projectId);
    const others = await this.assessments.otherRequests(fr.projectId, fr.id);
    // The files attached to the request (mock-ups, screenshots, specs), and what the agent opened of them.
    const files = await this.attachments.forFeatureRequest(fr.id).catch(() => []);
    const views = await this.attachments.resolveViews(files, body.history);

    const prompt = buildFeatureAgentPrompt({
      feature: {
        referenceCode: formatReferenceCode("FR", fr.requestNumber, fr.createdAt),
        title: fr.title,
        description: fr.description ?? "",
        status: fr.status,
        category: fr.category ?? null,
        module: fr.module ?? null,
        referenceLinks: fr.referenceLinks ?? [],
        votes: fr.upvoteCount ?? 0,
        comments: fr.commentCount ?? 0,
        adminResponse: fr.adminResponse ?? null,
        createdAt: new Date(fr.createdAt).toISOString(),
      },
      projectName: (project as { name?: string }).name ?? "",
      repository: body.repository,
      otherRequests: others,
      history: views.history,
      attachments: renderAttachmentList(files),
      previousReport: body.previousReport,
      instructions: body.instructions,
      maxSteps: body.maxSteps,
    });

    const result = await this.ai.generateJson(actor, {
      feature: "feature_agent",
      projectId: fr.projectId,
      system: FEATURE_AGENT_SYSTEM_PROMPT,
      prompt,
      schema: featureAgentStepSchema,
      schemaName: "feature_agent_step",
      jsonSchema: featureAgentStepJsonSchema,
      images: views.media,
      maxOutputTokens: STEP_MAX_TOKENS,
      timeoutMs: STEP_TIMEOUT_MS,
    });

    return {
      step: result.data,
      part: checkReport(result.data),
      ...(body.history.length === 0 ? { otherRequests: others.map(({ id, referenceCode, title }) => ({ id, referenceCode, title })) } : {}),
      model: result.model,
      creditsCharged: result.creditsCharged,
    };
  }

  async record(actor: Actor, featureRequestId: string, body: RecordFeatureAssessmentBody): Promise<FeatureAssessmentRow> {
    const fr = await this.requests.getAccessible(actor, featureRequestId);
    await this.projects.assertCanContribute(actor, fr.projectId);

    // Only requests that really are in this project count as duplicates.
    const duplicates = await this.assessments.countOtherRequests(fr.projectId, fr.id, body.duplicateIds);
    const signals = { votes: fr.upvoteCount ?? 0, comments: fr.commentCount ?? 0, duplicates };
    const ratings = Object.fromEntries(FIT_DIMENSIONS.map((d) => [d, body.agent.ratings[d].score])) as Record<FitDimension, number>;
    const fit = computeFit(ratings, signals);

    const saved = await this.assessments.create({
      featureRequestId,
      projectId: fr.projectId,
      userId: actor.id,
      score: fit.score,
      verdict: fit.verdict,
      quadrant: fit.quadrant,
      summary: body.agent.headline,
      report: {
        agent: body.agent,
        fit,
        signals,
        warnings: body.warnings,
        filesRead: body.filesRead,
        steps: body.steps,
      },
      repository: body.repository ?? null,
      branch: body.branch ?? null,
      commitHash: body.commitHash ?? null,
      toolVersion: body.toolVersion ?? null,
      durationMs: body.durationMs ?? null,
    });
    const code = formatReferenceCode("FR", fr.requestNumber, fr.createdAt);
    this.activity.log(actor, {
      action: "feature_request.analysed",
      summary: `Analysed feature request ${code} in VS Code: ${fit.score}/100, ${VERDICT_LABEL[fit.verdict] ?? fit.verdict}`,
      entityType: "feature_request",
      entityId: featureRequestId,
      metadata: { projectId: fr.projectId, score: fit.score, verdict: fit.verdict, assessmentId: saved.id },
    });
    return saved;
  }

  async history(actor: Actor, featureRequestId: string, limit: number): Promise<FeatureAssessmentRow[]> {
    await this.requests.getAccessible(actor, featureRequestId);
    return this.assessments.history(featureRequestId, limit);
  }

  async latestForProject(actor: Actor, projectId: string): Promise<LatestFeatureAssessmentRow[]> {
    await this.projects.getProject(actor, projectId);
    return this.assessments.latestForProject(projectId);
  }
}

// The report, checked before the extension accepts it; refusals go back to the agent.
export function checkReport(step: FeatureAgentStep): FeatureAgentStepResult["part"] {
  if (step.action !== "report") return null;
  const json = parseJson(step.payload);
  if (json === undefined) return { ok: false, problems: ["payload is not valid JSON"] };
  const parsed = featureReportSchema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, problems: problemsOf(parsed.error) };
}
