// modules/chatAgent/validators/chatAgent.schema.ts
// Requests from the VS Code extension's AI chat. The step body must also fit
// the API's 1 MB JSON limit, so the extension drops old outputs from the
// history (keeping the agent's notes) and caps the earlier turns.
import { z } from "zod";
import { CHAT_AGENT_ACTIONS } from "../domain/chatAgentPrompt";

export const MAX_CHAT_AGENT_STEPS = 60;
// Earlier turns of the chat sent with each step.
export const MAX_CHAT_TURNS = 12;
const uuid = z.string().uuid();

const historyEntry = z.object({
  action: z.enum(CHAT_AGENT_ACTIONS),
  path: z.string().max(500).default(""),
  pattern: z.string().max(300).default(""),
  startLine: z.number().int().min(0).max(1_000_000).default(1),
  thought: z.string().max(1000).default(""),
  note: z.string().max(6000).default(""),
  observation: z.string().max(40_000).default(""),
});

const turn = z.object({
  message: z.string().max(8000),
  reply: z.string().max(8000).default(""),
  changed: z.array(z.string().max(600)).max(100).default([]),
  notes: z.string().max(4000).default(""),
});

export const chatAgentStepRequestSchema = z.object({
  body: z.object({
    // The project the chat runs for: its access rules, AI key and usage log.
    projectId: uuid,
    repository: z.object({
      name: z.string().trim().max(200).default("repository"),
      tree: z.string().max(20_000).default(""),
    }),
    // What the developer just asked.
    message: z.string().trim().min(1, "Write a message").max(8000),
    // The file they have open and the code they selected, if they chose to include it.
    editor: z.string().max(20_000).default(""),
    conversation: z.array(turn).max(MAX_CHAT_TURNS).default([]),
    history: z.array(historyEntry).max(MAX_CHAT_AGENT_STEPS),
    // Changes are written without asking (true) or approved one by one (false).
    autoApply: z.boolean().default(false),
    maxSteps: z.number().int().min(5).max(MAX_CHAT_AGENT_STEPS).default(30),
  }),
});
export type ChatAgentStepRequest = z.infer<typeof chatAgentStepRequestSchema>["body"];
