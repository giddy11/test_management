// modules/testGuide/validators/guideAgent.schema.ts
// One step of the testing-guide agent, as the VS Code extension sends it.
// The whole body must also fit the API's 1 MB JSON limit, so the extension
// drops old outputs from the history (keeping the agent's notes).
import { z } from "zod";
import { AGENT_ACTIONS } from "../domain/guideAgentPrompt";

export const MAX_AGENT_STEPS = 80;

const historyEntry = z.object({
  action: z.enum(AGENT_ACTIONS),
  path: z.string().max(500).default(""),
  pattern: z.string().max(300).default(""),
  startLine: z.number().int().min(0).max(1_000_000).default(1),
  thought: z.string().max(1000).default(""),
  note: z.string().max(6000).default(""),
  observation: z.string().max(40_000).default(""),
});

export const agentStepRequestSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    request: z.string().trim().min(1, "Say what the guide should cover").max(4000),
    repository: z.object({
      name: z.string().trim().max(200).default("repository"),
      tree: z.string().max(20_000).default(""),
    }),
    history: z.array(historyEntry).max(MAX_AGENT_STEPS),
    outline: z
      .object({
        overviewWritten: z.boolean().default(false),
        sections: z
          .array(
            z.object({
              id: z.string().max(64),
              title: z.string().max(200),
              checks: z.array(z.string().max(200)).max(40),
            })
          )
          .max(40)
          .default([]),
      })
      .default({}),
    maxSteps: z.number().int().min(5).max(MAX_AGENT_STEPS).default(40),
    // Working on an existing guide, given as JSON. "refresh": the code changed
    // (changedFiles lists what); "extend": cover more, as asked in `request`.
    update: z
      .object({
        mode: z.enum(["refresh", "extend"]).default("refresh"),
        changedFiles: z.array(z.string().trim().min(1).max(300)).max(500),
        currentGuide: z.string().max(80_000),
      })
      .optional(),
  }),
});

export type AgentStepRequest = z.infer<typeof agentStepRequestSchema>["body"];
