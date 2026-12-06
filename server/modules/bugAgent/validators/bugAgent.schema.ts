// modules/bugAgent/validators/bugAgent.schema.ts
// Requests from the VS Code extension's bug runner. The step body must also fit
// the API's 1 MB JSON limit, so the extension drops old outputs from the
// history (keeping the agent's notes).
import { z } from "zod";
import { BUG_AGENT_ACTIONS, BUG_AGENT_MODES, bugTestCaseDraftSchema } from "../domain/bugAgentPrompt";
import { BUG_CHECK_KINDS, BUG_CHECK_OUTCOMES, OUTCOMES_BY_KIND } from "../entities/bugCheck.entity";

export const MAX_BUG_AGENT_STEPS = 60;
const uuid = z.string().uuid();
const MAX_REPORT_CHARS = 200_000;

const historyEntry = z.object({
  action: z.enum(BUG_AGENT_ACTIONS),
  path: z.string().max(500).default(""),
  pattern: z.string().max(300).default(""),
  startLine: z.number().int().min(0).max(1_000_000).default(1),
  runner: z.string().max(100).default(""),
  thought: z.string().max(1000).default(""),
  note: z.string().max(6000).default(""),
  observation: z.string().max(40_000).default(""),
});

export const bugAgentStepRequestSchema = z.object({
  body: z.object({
    bugId: uuid,
    mode: z.enum(BUG_AGENT_MODES),
    repository: z.object({
      name: z.string().trim().max(200).default("repository"),
      tree: z.string().max(20_000).default(""),
    }),
    // The runners the extension found in the workspace; the agent can only pick one of these.
    testRunners: z
      .array(z.object({ id: z.string().trim().min(1).max(100), label: z.string().max(300) }))
      .max(30)
      .default([]),
    history: z.array(historyEntry).max(MAX_BUG_AGENT_STEPS),
    // The latest report on this bug (for verify and fix), as JSON text.
    previousReport: z.string().max(20_000).default(""),
    // Anything the developer added ("the fix should keep the old API").
    instructions: z.string().trim().max(2000).default(""),
    maxSteps: z.number().int().min(5).max(MAX_BUG_AGENT_STEPS).default(30),
  }),
});
export type BugAgentStepRequest = z.infer<typeof bugAgentStepRequestSchema>["body"];

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const recordBugCheckSchema = z.object({
  params: z.object({ bugId: uuid }),
  body: z
    .object({
      kind: z.enum(BUG_CHECK_KINDS),
      outcome: z.enum(BUG_CHECK_OUTCOMES),
      summary: z.string().trim().max(2000).default(""),
      report: z
        .record(z.unknown())
        .default({})
        .refine((r) => JSON.stringify(r).length <= MAX_REPORT_CHARS, "The report is too large"),
      repository: optionalText(200),
      branch: optionalText(200),
      commitHash: z
        .string()
        .regex(/^[0-9a-f]{7,40}$/i, "Not a commit hash")
        .nullable()
        .optional(),
      toolVersion: optionalText(60),
      durationMs: z.number().int().min(0).max(24 * 3600 * 1000).nullable().optional(),
    })
    .refine((b) => OUTCOMES_BY_KIND[b.kind].includes(b.outcome), {
      message: "That outcome doesn't go with this kind of check",
      path: ["outcome"],
    }),
});
export type RecordBugCheckBody = z.infer<typeof recordBugCheckSchema>["body"];

export const bugChecksHistorySchema = z.object({
  params: z.object({ bugId: uuid }),
  query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }),
});

export const latestBugChecksSchema = z.object({
  query: z.object({ projectId: uuid }),
});

// The bug's test case: whether it has one, and whether the caller may add one.
export const bugTestCaseSchema = z.object({
  params: z.object({ bugId: uuid }),
});

// Saves a test case for the bug in one of its project's suites and links it to
// the bug. The case is the agent's draft (or the developer's edit of it).
export const saveBugTestCaseSchema = z.object({
  params: z.object({ bugId: uuid }),
  body: bugTestCaseDraftSchema.extend({
    suiteId: uuid,
    // The automated test that checks the same thing, mentioned in the case.
    automatedTest: z
      .object({
        path: z.string().trim().min(1).max(500),
        name: z.string().trim().max(300).default(""),
        runner: z.string().trim().max(100).default(""),
      })
      .nullable()
      .default(null),
    source: z.enum(["vscode", "web"]).default("vscode"),
  }),
});
export type SaveBugTestCaseBody = z.infer<typeof saveBugTestCaseSchema>["body"];
