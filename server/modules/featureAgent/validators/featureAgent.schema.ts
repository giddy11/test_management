// modules/featureAgent/validators/featureAgent.schema.ts
// Requests from the VS Code extension's Feature Fit analysis. The step body
// must also fit the API's 1 MB JSON limit, so the extension drops old outputs
// from the history (keeping the agent's notes).
import { z } from "zod";
import { FEATURE_AGENT_ACTIONS, featureReportSchema } from "../domain/featureAgentPrompt";

export const MAX_FEATURE_AGENT_STEPS = 50;
const uuid = z.string().uuid();
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const historyEntry = z.object({
  action: z.enum(FEATURE_AGENT_ACTIONS),
  path: z.string().max(500).default(""),
  pattern: z.string().max(300).default(""),
  startLine: z.number().int().min(0).max(1_000_000).default(1),
  thought: z.string().max(1000).default(""),
  note: z.string().max(6000).default(""),
  observation: z.string().max(40_000).default(""),
});

export const featureAgentStepRequestSchema = z.object({
  body: z.object({
    featureRequestId: uuid,
    repository: z.object({
      name: z.string().trim().max(200).default("repository"),
      tree: z.string().max(20_000).default(""),
    }),
    history: z.array(historyEntry).max(MAX_FEATURE_AGENT_STEPS),
    // The latest analysis of this request, as JSON text (for a re-analysis).
    previousReport: z.string().max(20_000).default(""),
    // Anything the developer added ("we're moving to GraphQL next quarter").
    instructions: z.string().trim().max(2000).default(""),
    maxSteps: z.number().int().min(5).max(MAX_FEATURE_AGENT_STEPS).default(25),
  }),
});
export type FeatureAgentStepRequest = z.infer<typeof featureAgentStepRequestSchema>["body"];

export const recordFeatureAssessmentSchema = z.object({
  params: z.object({ featureRequestId: uuid }),
  body: z.object({
    // The agent's report, checked again here: the score is worked out from it.
    agent: featureReportSchema,
    // Requests the agent found asking for the same thing (count towards demand).
    duplicateIds: z.array(uuid).max(10).default([]),
    warnings: z.array(z.string().max(500)).max(20).default([]),
    filesRead: z.array(z.string().max(500)).max(500).default([]),
    steps: z.number().int().min(0).max(MAX_FEATURE_AGENT_STEPS).default(0),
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
export type RecordFeatureAssessmentBody = z.infer<typeof recordFeatureAssessmentSchema>["body"];

export const featureAssessmentHistorySchema = z.object({
  params: z.object({ featureRequestId: uuid }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }),
});

export const latestFeatureAssessmentsSchema = z.object({
  query: z.object({ projectId: uuid }),
});
