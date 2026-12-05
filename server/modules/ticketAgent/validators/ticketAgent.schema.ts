// modules/ticketAgent/validators/ticketAgent.schema.ts
// Requests from the VS Code extension's ticket agent. The step body must also
// fit the API's 1 MB JSON limit, so the extension drops old outputs from the
// history (keeping the agent's notes).
import { z } from "zod";
import { TICKET_AGENT_ACTIONS, ticketReportSchema } from "../domain/ticketAgentPrompt";

export const MAX_TICKET_AGENT_STEPS = 50;
const uuid = z.string().uuid();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const historyEntry = z.object({
  action: z.enum(TICKET_AGENT_ACTIONS),
  path: z.string().max(500).default(""),
  pattern: z.string().max(300).default(""),
  startLine: z.number().int().min(0).max(1_000_000).default(1),
  thought: z.string().max(1000).default(""),
  note: z.string().max(6000).default(""),
  observation: z.string().max(40_000).default(""),
});

export const ticketAgentStepRequestSchema = z.object({
  body: z.object({
    feedbackId: uuid,
    repository: z.object({
      name: z.string().trim().max(200).default("repository"),
      tree: z.string().max(20_000).default(""),
    }),
    history: z.array(historyEntry).max(MAX_TICKET_AGENT_STEPS),
    // The latest diagnosis of this ticket, as JSON text (for a second look).
    previousReport: z.string().max(20_000).default(""),
    // Anything the developer added ("this customer is on the old plan").
    instructions: z.string().trim().max(2000).default(""),
    maxSteps: z.number().int().min(5).max(MAX_TICKET_AGENT_STEPS).default(20),
  }),
});
export type TicketAgentStepRequest = z.infer<typeof ticketAgentStepRequestSchema>["body"];

export const recordTicketDiagnosisSchema = z.object({
  params: z.object({ feedbackId: uuid }),
  body: z.object({
    // The agent's report, checked again here.
    agent: ticketReportSchema,
    warnings: z.array(z.string().max(500)).max(20).default([]),
    filesRead: z.array(z.string().max(500)).max(500).default([]),
    steps: z.number().int().min(0).max(MAX_TICKET_AGENT_STEPS).default(0),
    repository: optionalText(200),
    branch: optionalText(200),
    commitHash: z
      .string()
      .regex(/^[0-9a-f]{7,40}$/i, "Not a commit hash")
      .nullable()
      .optional(),
    toolVersion: optionalText(60),
    durationMs: z.number().int().min(0).max(24 * 3600 * 1000).nullable().optional(),
  }),
});
export type RecordTicketDiagnosisBody = z.infer<typeof recordTicketDiagnosisSchema>["body"];

export const ticketDiagnosisHistorySchema = z.object({
  params: z.object({ feedbackId: uuid }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
});

export const latestTicketDiagnosesSchema = z.object({
  query: z.object({ projectId: uuid }),
});
