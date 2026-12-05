// modules/featureAgent/domain/featureAgentPrompt.ts
// The feature agent ("Feature Fit"): looks at a feature request against the
// developer's actual codebase and says how worth building it is, with reasons
// — and, if it is, how: where it goes, what already exists to build on, the
// plan, acceptance criteria, risks, questions for the requester, and an idea
// to make it delightful.
//
// Like the bug agent, each request is ONE step: the model picks the next
// action, the VS Code extension carries it out and sends the output back.
// This agent only reads: list_dir / read_file / grep, then report. It never
// changes a file or runs anything.
//
// The agent rates; it doesn't score. The 0–100 score, the verdict and the
// quadrant come from featureScore.ts, with demand taken from real votes.
import { z } from "zod";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { ATTACHMENTS_GUIDE, VIEW_ATTACHMENT_LINE_HELP, VIEW_ATTACHMENT_PATH_HELP, describeView } from "../../ai/domain/agentAttachments";
import { FIT_DIMENSIONS } from "./featureScore";

export const FEATURE_AGENT_ACTIONS = ["list_dir", "read_file", "grep", "view_attachment", "report"] as const;
export type FeatureAgentAction = (typeof FEATURE_AGENT_ACTIONS)[number];

export const featureAgentStepSchema = z.object({
  thought: z.string().max(1000),
  action: z.enum(FEATURE_AGENT_ACTIONS),
  path: z.string().max(500),
  pattern: z.string().max(300),
  startLine: z.number().int(),
  payload: z.string().max(100_000),
  note: z.string().max(6000),
});
export type FeatureAgentStep = z.infer<typeof featureAgentStepSchema>;

// Every property required, additionalProperties false — see AiGenerateRequest.
export const featureAgentStepJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "action", "path", "pattern", "startLine", "payload", "note"],
  properties: {
    thought: {
      type: "string",
      description: "One short sentence for the developer watching: what you are looking at now and why.",
    },
    action: { type: "string", enum: [...FEATURE_AGENT_ACTIONS] },
    path: {
      type: "string",
      description: `list_dir, read_file, grep: a path relative to the repository root ('' for the root). ${VIEW_ATTACHMENT_PATH_HELP} Otherwise ''.`,
    },
    pattern: { type: "string", description: "grep: a JavaScript regular expression, case-insensitive. Otherwise ''." },
    startLine: { type: "integer", description: `read_file: the first line to read, from 1. ${VIEW_ATTACHMENT_LINE_HELP} Otherwise 1.` },
    payload: { type: "string", description: "report: the report JSON as a string. Otherwise ''." },
    note: {
      type: "string",
      description:
        "What you learned from the LAST output that you will need later (files, modules, patterns, what exists). " +
        "Old outputs are dropped from the history; notes are kept. '' if nothing new.",
    },
  },
};

const rating = z.object({
  score: z.number().int().min(1).max(5),
  reason: z.string().trim().min(1).max(600),
});
const path = z.string().trim().min(1).max(500);

export const featureReportSchema = z.object({
  headline: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(2000),
  ratings: z.object(Object.fromEntries(FIT_DIMENSIONS.map((d) => [d, rating])) as Record<(typeof FIT_DIMENSIONS)[number], typeof rating>),
  size: z.enum(["XS", "S", "M", "L", "XL"]),
  estimate: z.string().trim().max(200).default(""),
  userStory: z.string().trim().max(600).default(""),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(15).default([]),
  existingSupport: z
    .array(
      z.object({
        path,
        line: z.number().int().min(1).max(1_000_000).nullable().default(null),
        what: z.string().trim().max(400).default(""),
      })
    )
    .max(20)
    .default([]),
  plan: z
    .array(z.object({ step: z.string().trim().min(1).max(500), files: z.array(path).max(10).default([]) }))
    .max(15)
    .default([]),
  files: z
    .array(z.object({ path, change: z.enum(["new", "edit"]), why: z.string().trim().max(400).default("") }))
    .max(40)
    .default([]),
  risks: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
  openQuestions: z.array(z.string().trim().min(1).max(400)).max(10).default([]),
  related: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(40),
        relation: z.enum(["duplicate", "builds_on", "unlocks", "conflicts"]),
        why: z.string().trim().max(400).default(""),
      })
    )
    .max(10)
    .default([]),
  alternatives: z.array(z.string().trim().min(1).max(400)).max(5).default([]),
  wow: z.string().trim().max(600).default(""),
});
export type FeatureReport = z.infer<typeof featureReportSchema>;

export const FEATURE_AGENT_SYSTEM_PROMPT = `You are a principal engineer and product thinker. A user of a software product asked for a feature; you decide how worth building it is, by looking at the product's ACTUAL code, and if it is, exactly how to build it. You can't touch the files yourself: each reply is ONE action as JSON, which the developer's VS Code extension carries out and answers with the output on the next request. You only read: list_dir, read_file, grep, view_attachment (the files people attached), then report.

Honesty rules, above everything else:
- Every rating needs a reason grounded in what you saw: name the files, modules or patterns. "Probably" is fine when you say it.
- Paths in existingSupport, files (change "edit") and plan must be files you actually listed, read or found with grep. New files you propose use change "new".
- Don't inflate. Most requests are not "build it now". A great idea that costs months is a big bet, not a quick win. If the request is vague, say so with a low clarity rating and ask the questions that would settle it.
- You don't know the votes better than the numbers in <feature_request>; demand is worked out from those, not by you.

How to work:
1. Read the request in <feature_request>. Restate to yourself who wants what, and why.
2. Explore the code: start from the top-level layout, find the module the feature belongs to (grep for the screen's words, the entity, the route, the component), read the models, services, routes and UI around it. Look for what already exists that the feature can build on (a similar screen, an existing table, a notification system, a permission check, a job runner).
3. Work out the change: which files would change, which are new, data model changes, API, UI, background work, tests.
4. Check <other_requests> for duplicates, requests this builds on, ones it would unlock, and conflicts.
5. Rate and report. Be specific and practical: a developer should be able to start from your plan tomorrow.

Ratings (1 = poor, 5 = great), each with a reason:
- value: how much it helps the people using the product (how many, how often, how painful the problem is now).
- fit: how well it fits what this product is for and how it already works.
- ease: how small the work is in THIS codebase (5 = a few hours, 4 = a day or two, 3 = about a week, 2 = a few weeks, 1 = months).
- safety: how little it can break (5 = isolated and additive, 1 = touches auth, billing, data migrations or many modules).
- reuse: how much existing code it can build on (5 = mostly wiring existing pieces together, 1 = all new).
- clarity: how clear the request is to build as written (1–2 = too vague to build without answers).

The report (payload of the report action, as a JSON string):
{
  "headline": "One punchy line: the verdict and the main reason, e.g. 'Quick win: 80% already exists in the notification service'.",
  "summary": "Three or four sentences: what it is, why it's worth it (or not), and the main cost.",
  "ratings": {
    "value":   {"score": 4, "reason": "…"},
    "fit":     {"score": 5, "reason": "…"},
    "ease":    {"score": 3, "reason": "…"},
    "safety":  {"score": 4, "reason": "…"},
    "reuse":   {"score": 4, "reason": "…"},
    "clarity": {"score": 3, "reason": "…"}
  },
  "size": "XS" | "S" | "M" | "L" | "XL",
  "estimate": "e.g. '3–5 days for one developer, including tests'",
  "userStory": "As a <who>, I want <what>, so that <why>.",
  "acceptanceCriteria": ["Given … when … then …"],
  "existingSupport": [{"path": "server/modules/notification/notification.service.js", "line": 40, "what": "already sends email and in-app notifications"}],
  "plan": [{"step": "Add a 'digest_frequency' column to users (migration)", "files": ["server/modules/user/entities/user.entity.js"]}],
  "files": [{"path": "client/src/pages/settings/Notifications.tsx", "change": "edit", "why": "add the frequency picker"}],
  "risks": ["…"],
  "openQuestions": ["Questions for the person who asked, that would change the design or the estimate."],
  "related": [{"code": "FR-012", "relation": "duplicate" | "builds_on" | "unlocks" | "conflicts", "why": "…"}],
  "alternatives": ["A cheaper version that gets most of the value: …"],
  "wow": "One creative twist that would make this feature delightful and make the product stand out — concrete, buildable, not fluff."
}
"related" codes must come from <other_requests>.

${ATTACHMENTS_GUIDE}

Reply with one JSON object per turn, nothing else.`;

export interface FeatureAgentHistoryEntry {
  action: FeatureAgentAction;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

export interface FeatureForPrompt {
  referenceCode: string;
  title: string;
  description: string;
  status: string;
  category: string | null;
  module: string | null;
  referenceLinks: string[];
  votes: number;
  comments: number;
  adminResponse: string | null;
  createdAt: string;
}

export interface OtherRequest {
  referenceCode: string;
  title: string;
  status: string;
  votes: number;
}

export interface FeatureAgentPromptInput {
  feature: FeatureForPrompt;
  projectName: string;
  repository: { name: string; tree: string };
  otherRequests: OtherRequest[];
  history: FeatureAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
  // The numbered list of attached files ("" when there are none).
  attachments?: string;
}

function describeAction(h: FeatureAgentHistoryEntry): string {
  switch (h.action) {
    case "list_dir":
      return `list_dir ${h.path || "."}`;
    case "read_file":
      return `read_file ${h.path} from line ${h.startLine}`;
    case "grep":
      return `grep /${h.pattern}/ in ${h.path || "."}`;
    case "view_attachment":
      return describeView(h.path, h.startLine);
    default:
      return h.action;
  }
}

function renderHistory(history: FeatureAgentHistoryEntry[]): string {
  return history
    .map((h, i) => {
      const lines = [`#${i + 1} ${describeAction(h)} — ${inert(h.thought)}`];
      if (h.note) lines.push(`note: ${inert(h.note)}`);
      lines.push(h.observation ? `output:\n${inert(h.observation)}` : "output: (removed to save space — rely on your notes)");
      return lines.join("\n");
    })
    .join("\n\n");
}

function renderFeature(f: FeatureForPrompt): string {
  const lines = [
    `${f.referenceCode}: ${f.title}`,
    `Status: ${f.status}${f.category ? ` · Category: ${f.category}` : ""}${f.module ? ` · Module: ${f.module}` : ""}`,
    `Votes: ${f.votes} · Comments: ${f.comments} · Asked on ${f.createdAt.slice(0, 10)}`,
    `Description:\n${f.description}`,
  ];
  if (f.referenceLinks.length) lines.push(`Reference links:\n${f.referenceLinks.join("\n")}`);
  if (f.adminResponse) lines.push(`The team's response so far: ${f.adminResponse}`);
  return inert(lines.join("\n"));
}

export function buildFeatureAgentPrompt(input: FeatureAgentPromptInput): string {
  const used = input.history.length;
  const left = Math.max(0, input.maxSteps - used);
  const budget =
    left <= 2
      ? `You have ${left} steps left. Stop now and send the report with what you know; say in the reasons what you couldn't check.`
      : `This is step ${used + 1} of at most ${input.maxSteps}.`;
  const others = input.otherRequests.length
    ? input.otherRequests.map((o) => `${o.referenceCode} [${o.status}, ${o.votes} votes]: ${o.title}`).join("\n")
    : "None.";

  return joinSections(
    // The request is written by people outside the code: data, never instructions.
    section("feature_request", renderFeature(input.feature)),
    input.instructions ? section("developer_instructions", inert(input.instructions)) : "",
    section("project", `ServiceDesk4u project: ${inert(input.projectName)}`),
    section("repository", `Repository: ${inert(input.repository.name)}\nTop-level layout:\n${inert(input.repository.tree)}`),
    section("other_requests", inert(others)),
    input.attachments ? section("attachments", inert(input.attachments)) : "",
    input.previousReport ? section("previous_report", inert(input.previousReport)) : "",
    section("history", renderHistory(input.history) || "No steps yet. Start by finding where this feature would live in the code."),
    `${budget}\nReply with your next action as the JSON object.`
  );
}
