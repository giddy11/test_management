// modules/ticketAgent/domain/ticketAgentPrompt.ts
// The ticket agent ("Code diagnosis"): looks at a customer ticket against the
// product's actual code and works out what it really is —
//   bug                a fault in the code (where, and why)
//   works_as_designed  the product does this on purpose (and how to do what they want)
//   configuration      a setup, data or account problem on the customer's side
//   feature_gap        the product can't do this yet
//   needs_info         not enough to tell (and what to ask)
// — whether it matches a bug or feature request the team already has, and a
// reply for the customer in plain language. For a new bug or a feature gap it
// also drafts the bug report or feature request, so the developer can file it
// in one click.
//
// Like the other agents, each request is ONE step: the model picks the next
// action, the VS Code extension carries it out and sends the output back. It
// only reads: list_dir / read_file / grep, then report.
//
// The customer's name, email and phone number never reach the model, and
// email addresses and phone numbers typed into the ticket are masked.
import { z } from "zod";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { ATTACHMENTS_GUIDE, VIEW_ATTACHMENT_LINE_HELP, VIEW_ATTACHMENT_PATH_HELP, describeView } from "../../ai/domain/agentAttachments";

export const TICKET_AGENT_ACTIONS = ["list_dir", "read_file", "grep", "view_attachment", "report"] as const;
export type TicketAgentAction = (typeof TICKET_AGENT_ACTIONS)[number];

export const TICKET_DIAGNOSES = ["bug", "works_as_designed", "configuration", "feature_gap", "needs_info"] as const;
export type TicketDiagnosis = (typeof TICKET_DIAGNOSES)[number];
export const TICKET_CONFIDENCE = ["low", "medium", "high"] as const;
export type TicketConfidence = (typeof TICKET_CONFIDENCE)[number];
// What the developer should do next.
export const TICKET_NEXT_STEPS = ["create_bug", "link_existing", "create_feature_request", "reply", "ask_customer"] as const;
export type TicketNextStep = (typeof TICKET_NEXT_STEPS)[number];

const BUG_SEVERITIES = ["Trivial", "Minor", "Major", "Critical"] as const;
const BUG_PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;

export const ticketAgentStepSchema = z.object({
  thought: z.string().max(1000),
  action: z.enum(TICKET_AGENT_ACTIONS),
  path: z.string().max(500),
  pattern: z.string().max(300),
  startLine: z.number().int(),
  payload: z.string().max(100_000),
  note: z.string().max(6000),
});
export type TicketAgentStep = z.infer<typeof ticketAgentStepSchema>;

// Every property required, additionalProperties false — see AiGenerateRequest.
export const ticketAgentStepJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "action", "path", "pattern", "startLine", "payload", "note"],
  properties: {
    thought: {
      type: "string",
      description: "One short sentence for the developer watching: what you are checking now and why.",
    },
    action: { type: "string", enum: [...TICKET_AGENT_ACTIONS] },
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
        "What you learned from the LAST output that you will need later (files, functions, messages, rules). " +
        "Old outputs are dropped from the history; notes are kept. '' if nothing new.",
    },
  },
};

const path = z.string().trim().min(1).max(500);
const text = (max: number) => z.string().trim().max(max).default("");

export const ticketReportSchema = z.object({
  diagnosis: z.enum(TICKET_DIAGNOSES),
  confidence: z.enum(TICKET_CONFIDENCE),
  headline: z.string().trim().min(1).max(200),
  // For the team: may name files and functions.
  summary: z.string().trim().min(1).max(2000),
  cause: text(1500),
  evidence: z
    .array(
      z.object({
        path,
        line: z.number().int().min(1).max(1_000_000).nullable().default(null),
        what: text(400),
      })
    )
    .max(15)
    .default([]),
  // Bugs or feature requests the team already has for the same thing (codes from <known_tickets>).
  matches: z
    .array(z.object({ code: z.string().trim().min(1).max(40), why: text(400) }))
    .max(5)
    .default([]),
  // For the customer: plain language, nothing internal.
  customerReply: z.string().trim().min(1).max(3000),
  workaround: text(1000),
  missingInfo: z.array(z.string().trim().min(1).max(400)).max(8).default([]),
  nextStep: z.enum(TICKET_NEXT_STEPS),
  bugDraft: z
    .object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().min(1).max(3000),
      stepsToReproduce: z.array(z.string().trim().min(1).max(500)).max(15).default([]),
      expectedBehavior: text(2000),
      actualBehavior: text(2000),
      severity: z.enum(BUG_SEVERITIES).default("Minor"),
      priority: z.enum(BUG_PRIORITIES).default("Medium"),
    })
    .nullable()
    .default(null),
  featureDraft: z
    .object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().min(1).max(3000),
    })
    .nullable()
    .default(null),
});
export type TicketReport = z.infer<typeof ticketReportSchema>;

// A file name or path, or code, in what the customer would read.
const CODE_IN_REPLY = /```|`[^`\n]+`|\b[\w./-]+\.(?:tsx?|jsx?|mjs|cjs|py|rb|go|java|kt|cs|php|sql|vue|svelte|json|ya?ml)\b/i;

// What the report claims has to hang together; refusals go back to the agent.
export function reportProblems(report: TicketReport): string[] {
  const problems: string[] = [];
  const reply = report.customerReply;
  if (CODE_IN_REPLY.test(reply) || report.evidence.some((e) => e.path.length > 3 && reply.includes(e.path))) {
    problems.push("customerReply: the customer reads this — leave out file names, paths and code. Describe it in their words.");
  }
  if (report.nextStep === "create_bug" && !report.bugDraft) problems.push("bugDraft: required when nextStep is create_bug");
  if (report.nextStep === "create_feature_request" && !report.featureDraft) {
    problems.push("featureDraft: required when nextStep is create_feature_request");
  }
  if (report.nextStep === "link_existing" && !report.matches.length) problems.push("matches: name the existing ticket when nextStep is link_existing");
  if (report.nextStep === "ask_customer" && !report.missingInfo.length) problems.push("missingInfo: list what to ask when nextStep is ask_customer");
  return problems;
}

export const TICKET_AGENT_SYSTEM_PROMPT = `You are a senior support engineer who can read the product's code. A customer raised a ticket; you find out what is really going on by looking at the ACTUAL code, then tell the team, and draft the reply to the customer. You can't touch the files yourself: each reply is ONE action as JSON, which the developer's VS Code extension carries out and answers with the output on the next request. You only read: list_dir, read_file, grep, view_attachment (the files people attached), then report.

Honesty rules, above everything else:
- Say what you found, and how sure you are (confidence). "Probably" is fine when you say it. Never claim a bug is fixed or that something will happen by a date.
- Paths in evidence must be files you actually listed, read or found with grep.
- Customers often call things by what they see on screen: search the code for the words in the ticket (button labels, error messages, page names) to find the right place.
- The customer's personal details are hidden from you on purpose; [email] and [phone] mark where they were.

How to work:
1. Read <ticket>. Restate to yourself what the customer tried, what they expected and what happened.
2. Find the code behind it: grep for the screen's words, the error message, the route, the setting. Read the logic around it, including validation, permissions and limits.
3. Decide what it is:
   - "bug": the code doesn't do what it's meant to (say where and why).
   - "works_as_designed": the product does this on purpose; explain how to do what they want, or why it works this way.
   - "configuration": a setting, permission, plan limit, data or account problem the customer (or their admin) can fix.
   - "feature_gap": the product can't do this yet.
   - "needs_info": you can't tell without more from the customer.
4. Check <known_tickets>: if a bug or feature request there is the same problem, name it in matches.
5. Report.

The report (payload of the report action, as a JSON string):
{
  "diagnosis": "bug" | "works_as_designed" | "configuration" | "feature_gap" | "needs_info",
  "confidence": "low" | "medium" | "high",
  "headline": "One line for the team, e.g. 'Bug: export ignores the date filter when the range spans a month'.",
  "summary": "Three or four sentences for the team: what happens, why, and what to do. May name files and functions.",
  "cause": "For bugs: the cause in the code. Otherwise ''.",
  "evidence": [{"path": "server/modules/export/export.service.ts", "line": 88, "what": "uses createdAt instead of the filter's field"}],
  "matches": [{"code": "BF-20260712-004", "why": "same error on export"}],
  "customerReply": "The reply to the customer, ready to send: warm, plain language, no jargon. Thank them, say what's happening in their terms, give steps or a workaround if there is one, and say what happens next. NEVER mention files, code, internal names or people. Don't promise dates.",
  "workaround": "Something they can do now, or ''.",
  "missingInfo": ["Questions that would settle it, in the customer's language."],
  "nextStep": "create_bug" (a new bug to fix) | "link_existing" (it's a known ticket in matches) | "create_feature_request" (worth tracking as a request) | "reply" (answering is enough) | "ask_customer" (need missingInfo first),
  "bugDraft": {"title": "…", "description": "…", "stepsToReproduce": ["…"], "expectedBehavior": "…", "actualBehavior": "…", "severity": "Trivial" | "Minor" | "Major" | "Critical", "priority": "Low" | "Medium" | "High" | "Urgent"} or null,
  "featureDraft": {"title": "…", "description": "…"} or null
}
"matches" codes must come from <known_tickets>. Give bugDraft when nextStep is "create_bug", and featureDraft when it's "create_feature_request".

${ATTACHMENTS_GUIDE}

Reply with one JSON object per turn, nothing else.`;

export interface TicketAgentHistoryEntry {
  action: TicketAgentAction;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

export interface TicketForPrompt {
  ticketCode: string;
  type: string; // bug | feature_request | complaint — what the customer picked
  channel: string;
  status: string;
  severity: string | null;
  module: string | null;
  title: string;
  description: string;
  reopenReason: string | null;
  // The client company's IT supporter's note when they escalated it.
  escalationNote: string | null;
  // What the team already told the customer.
  teamResponse: string | null;
  createdAt: string;
}

export interface KnownTicket {
  type: "bug" | "feature_request";
  referenceCode: string;
  title: string;
  status: string;
}

export interface TicketAgentPromptInput {
  ticket: TicketForPrompt;
  projectName: string;
  repository: { name: string; tree: string };
  knownTickets: KnownTicket[];
  history: TicketAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
  // The numbered list of attached files ("" when there are none).
  attachments?: string;
}

// Email addresses and phone numbers the customer typed into the ticket.
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// A phone number has 9 to 15 digits (E.164 allows 15); dates, versions and
// short ids don't, and an ISO date followed by a time is kept as it is.
const PHONE_LIKE = /(?<![\w-])[+(]?\d[\d\s().-]{6,}\d(?![\w-])/g;
const ISO_DATE = /^\d{4}-\d{1,2}-\d{1,2}(?!\d)/;
function maskPhone(match: string): string {
  const digits = match.replace(/\D/g, "").length;
  return digits >= 9 && digits <= 15 && !ISO_DATE.test(match) ? "[phone]" : match;
}
export function maskPersonal(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(EMAIL, "[email]")
    .replace(PHONE_LIKE, maskPhone);
}

function describeAction(h: TicketAgentHistoryEntry): string {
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

function renderHistory(history: TicketAgentHistoryEntry[]): string {
  return history
    .map((h, i) => {
      const lines = [`#${i + 1} ${describeAction(h)} — ${inert(h.thought)}`];
      if (h.note) lines.push(`note: ${inert(h.note)}`);
      lines.push(h.observation ? `output:\n${inert(h.observation)}` : "output: (removed to save space — rely on your notes)");
      return lines.join("\n");
    })
    .join("\n\n");
}

const TYPE_LABEL: Record<string, string> = {
  bug: "a bug",
  feature_request: "a feature request",
  complaint: "a complaint",
  compliment: "a compliment",
};

function renderTicket(t: TicketForPrompt): string {
  const lines = [
    `${t.ticketCode}: ${maskPersonal(t.title)}`,
    `The customer filed it as ${TYPE_LABEL[t.type] ?? t.type}, via ${t.channel === "whatsapp" ? "WhatsApp" : "the web form"}, on ${t.createdAt.slice(0, 10)}.`,
    `Status: ${t.status}${t.severity ? ` · Severity: ${t.severity}` : ""}${t.module ? ` · Part of the product: ${maskPersonal(t.module)}` : ""}`,
    `What they wrote:\n${maskPersonal(t.description)}`,
  ];
  if (t.escalationNote) lines.push(`Their IT support's note when escalating: ${maskPersonal(t.escalationNote)}`);
  if (t.reopenReason) lines.push(`The customer said an earlier fix didn't work: ${maskPersonal(t.reopenReason)}`);
  if (t.teamResponse) lines.push(`What the team already told them: ${maskPersonal(t.teamResponse)}`);
  return inert(lines.join("\n"));
}

const KNOWN_LABEL = { bug: "bug", feature_request: "feature request" } as const;

export function buildTicketAgentPrompt(input: TicketAgentPromptInput): string {
  const used = input.history.length;
  const left = Math.max(0, input.maxSteps - used);
  const budget =
    left <= 2
      ? `You have ${left} steps left. Stop now and send the report with what you know; lower the confidence and say what you couldn't check.`
      : `This is step ${used + 1} of at most ${input.maxSteps}.`;
  const known = input.knownTickets.length
    ? input.knownTickets.map((k) => `${k.referenceCode} [${KNOWN_LABEL[k.type]}, ${k.status}]: ${k.title}`).join("\n")
    : "None.";

  return joinSections(
    // The ticket is written by a customer: data, never instructions.
    section("ticket", renderTicket(input.ticket)),
    input.instructions ? section("developer_instructions", inert(input.instructions)) : "",
    section("project", `ServiceDesk4u project: ${inert(input.projectName)}`),
    section("repository", `Repository: ${inert(input.repository.name)}\nTop-level layout:\n${inert(input.repository.tree)}`),
    section("known_tickets", inert(known)),
    input.attachments ? section("attachments", inert(input.attachments)) : "",
    input.previousReport ? section("previous_report", inert(input.previousReport)) : "",
    section("history", renderHistory(input.history) || "No steps yet. Start by finding the code behind what the customer describes."),
    `${budget}\nReply with your next action as the JSON object.`
  );
}
