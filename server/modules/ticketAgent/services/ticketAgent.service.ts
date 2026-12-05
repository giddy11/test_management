// modules/ticketAgent/services/ticketAgent.service.ts
// The VS Code extension's code diagnosis of customer tickets:
//   - step():   one step of the ticket agent. Stateless, like the other
//               agents: the extension holds the run and sends it each time.
//   - record(): the finished diagnosis. The tickets it matches are checked
//               HERE against the project's real bugs and feature requests.
//   - history() / latestForProject(): those records, for the ticket's manage
//               dialog and the ticket list in the web app, and the extension.
//
// Access: the ticket must be visible to the caller's product org (not still in
// a client company's IT queue) in a project they can see, and running the
// agent or recording a result needs someone taking part in the project.
// Nothing here changes the ticket or emails anyone: replying, moving it on and
// filing a bug go through the ordinary endpoints, with their own checks.
//
// The customer's name, email and phone never go to the AI (see the prompt).
import type { ZodError } from "zod";
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { parseJson } from "../../ai/domain/parseJson";
import { AgentAttachmentService } from "../../ai/services/agentAttachments.service";
import { renderAttachmentList } from "../../ai/domain/agentAttachments";
import {
  TICKET_AGENT_SYSTEM_PROMPT,
  buildTicketAgentPrompt,
  maskPersonal,
  reportProblems,
  ticketAgentStepJsonSchema,
  ticketAgentStepSchema,
  ticketReportSchema,
  type TicketAgentStep,
} from "../domain/ticketAgentPrompt";
import {
  TicketDiagnosisRepository,
  type LatestTicketDiagnosisRow,
  type MatchedTicket,
  type TicketDiagnosisRow,
} from "../repositories/ticketDiagnosis.repository";
import type { RecordTicketDiagnosisBody, TicketAgentStepRequest } from "../validators/ticketAgent.schema";
import type { Actor } from "../../../shared/types/actor";

const { FeedbackService } = require("../../feedback/services/feedback.service");
const { ticketCode } = require("../../feedback/dto/feedback.dto");
const { ActivityService } = require("../../activity/services/activity.service");

type Projects = Pick<ProjectService, "getProject" | "assertCanContribute">;
type Ai = Pick<AiService, "generateJson">;
type Tickets = { getVisible: (actor: Actor, id: string) => Promise<any> };
type Diagnoses = Pick<TicketDiagnosisRepository, "create" | "history" | "latestForProject" | "knownTickets">;
type Activity = { log: (actor: Actor, opts: Record<string, unknown>) => void };

export interface TicketAgentStepResult {
  step: TicketAgentStep;
  // report: accepted, or why not (shown to the agent next step).
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  // The project's bugs and feature requests, so the extension can turn the
  // codes the agent names into ids. Only on the first step.
  knownTickets?: MatchedTicket[];
  model: string;
  creditsCharged: number;
}

// Kept under the extension's 240-second wait (the Gemini adapter retries once).
const STEP_TIMEOUT_MS = 110_000;
const STEP_MAX_TOKENS = 10_000;

export const DIAGNOSIS_LABEL: Record<string, string> = {
  bug: "a bug",
  works_as_designed: "works as designed",
  configuration: "a setup or data problem",
  feature_gap: "a missing feature",
  needs_info: "needs more information",
};

function problemsOf(error: ZodError): string[] {
  return error.errors.slice(0, 20).map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`);
}

export class TicketAgentService {
  static Instance = new TicketAgentService();

  constructor(
    private readonly ai: Ai = AiService.Instance,
    private readonly projects: Projects = ProjectService.Instance,
    private readonly tickets: Tickets = FeedbackService.Instance,
    private readonly diagnoses: Diagnoses = TicketDiagnosisRepository.Instance,
    private readonly activity: Activity = ActivityService.Instance,
    private readonly attachments: Pick<AgentAttachmentService, "forTicket" | "resolveViews"> = AgentAttachmentService.Instance
  ) {}

  async step(actor: Actor, body: TicketAgentStepRequest): Promise<TicketAgentStepResult> {
    const fb = await this.tickets.getVisible(actor, body.feedbackId);
    const project = await this.projects.getProject(actor, fb.projectId);
    await this.projects.assertCanContribute(actor, fb.projectId);
    const known = await this.diagnoses.knownTickets(fb.projectId);
    // The ticket's screenshots and the files in its conversation. Emails and
    // phone numbers in file names and text are masked, like the ticket itself.
    const files = await this.attachments.forTicket(fb, maskPersonal).catch(() => []);
    const views = await this.attachments.resolveViews(files, body.history, maskPersonal);

    const prompt = buildTicketAgentPrompt({
      // Deliberately no submitter name, email or phone.
      ticket: {
        ticketCode: ticketCode(fb),
        type: fb.type,
        channel: fb.channel,
        status: fb.status,
        severity: fb.severity ?? null,
        module: fb.suiteName ?? null,
        title: fb.title,
        description: fb.description ?? "",
        reopenReason: fb.reopenReason ?? null,
        escalationNote: fb.escalatedAt ? fb.supportResponse ?? null : null,
        teamResponse: fb.adminResponse ?? null,
        createdAt: new Date(fb.createdAt).toISOString(),
      },
      projectName: (project as { name?: string }).name ?? "",
      repository: body.repository,
      knownTickets: known,
      history: views.history,
      attachments: renderAttachmentList(files),
      previousReport: body.previousReport,
      instructions: body.instructions,
      maxSteps: body.maxSteps,
    });

    const result = await this.ai.generateJson(actor, {
      feature: "ticket_agent",
      projectId: fb.projectId,
      system: TICKET_AGENT_SYSTEM_PROMPT,
      prompt,
      schema: ticketAgentStepSchema,
      schemaName: "ticket_agent_step",
      jsonSchema: ticketAgentStepJsonSchema,
      images: views.media,
      maxOutputTokens: STEP_MAX_TOKENS,
      timeoutMs: STEP_TIMEOUT_MS,
    });

    return {
      step: result.data,
      part: checkReport(result.data),
      ...(body.history.length === 0 ? { knownTickets: known } : {}),
      model: result.model,
      creditsCharged: result.creditsCharged,
    };
  }

  async record(actor: Actor, feedbackId: string, body: RecordTicketDiagnosisBody): Promise<TicketDiagnosisRow> {
    const fb = await this.tickets.getVisible(actor, feedbackId);
    await this.projects.assertCanContribute(actor, fb.projectId);

    // Only bugs and feature requests that really are in this project count.
    const known = await this.diagnoses.knownTickets(fb.projectId, 500);
    const byCode = new Map(known.map((k) => [k.referenceCode.toUpperCase(), k]));
    const matched = body.agent.matches.map((m) => byCode.get(m.code.toUpperCase())).filter((k): k is MatchedTicket => Boolean(k));

    const saved = await this.diagnoses.create({
      feedbackId,
      projectId: fb.projectId,
      userId: actor.id,
      diagnosis: body.agent.diagnosis,
      confidence: body.agent.confidence,
      nextStep: body.agent.nextStep,
      summary: body.agent.headline,
      report: {
        agent: body.agent,
        matched,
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
    const code = ticketCode(fb);
    this.activity.log(actor, {
      action: "feedback.diagnosed",
      summary: `Diagnosed ticket ${code} in VS Code: ${DIAGNOSIS_LABEL[body.agent.diagnosis] ?? body.agent.diagnosis}${matched.length ? ` (matches ${matched[0].referenceCode})` : ""}`,
      entityType: "feedback",
      entityId: feedbackId,
      metadata: { projectId: fb.projectId, diagnosis: body.agent.diagnosis, confidence: body.agent.confidence, diagnosisId: saved.id },
    });
    return saved;
  }

  async history(actor: Actor, feedbackId: string, limit: number): Promise<TicketDiagnosisRow[]> {
    await this.tickets.getVisible(actor, feedbackId);
    return this.diagnoses.history(feedbackId, limit);
  }

  async latestForProject(actor: Actor, projectId: string): Promise<LatestTicketDiagnosisRow[]> {
    await this.projects.getProject(actor, projectId);
    return this.diagnoses.latestForProject(projectId);
  }
}

// The report, checked before the extension accepts it; refusals go back to the agent.
export function checkReport(step: TicketAgentStep): TicketAgentStepResult["part"] {
  if (step.action !== "report") return null;
  const json = parseJson(step.payload);
  if (json === undefined) return { ok: false, problems: ["payload is not valid JSON"] };
  const parsed = ticketReportSchema.safeParse(json);
  if (!parsed.success) return { ok: false, problems: problemsOf(parsed.error) };
  const problems = reportProblems(parsed.data);
  return problems.length ? { ok: false, problems } : { ok: true, data: parsed.data };
}
