// modules/ai/domain/failureExplain.ts
// "Explain this failure" in the web app's request inspector (feature:
// failure_explain). A developer opens a request from the browser log the
// extension attached to a bug or a ticket; the model reads what the page sent,
// what came back, the console errors that followed, the other requests around
// it and what the tester did, and says what most likely went wrong, which side
// to fix (the page or the server), where in the code to look and how to check.
//
// The model sees no code: "where to look" comes from what the log shows (the
// address, stack frames, messages), and it's told never to make up file names.
// Nothing is saved; the answer is shown to the developer, who may copy it.
import { z } from "zod";
import { fit, looseChoice, looseList, looseText } from "./lenient";
import { inert, joinSections, section } from "./prompt";
import { projectSection, UNTRUSTED_RULE } from "./draftContext";

export const FAILURE_SIDES = ["frontend", "backend", "both", "network", "unclear"] as const;
export type FailureSide = (typeof FAILURE_SIDES)[number];
export const CONFIDENCE = ["high", "medium", "low"] as const;

const MAX = { summary: 400, cause: 1200, fix: 1500, item: 400, test: 600, list: 5 };

export const failureExplainReplySchema = z.object({
  summary: looseText.refine((s) => s.trim().length > 0, "the summary was empty"),
  likelyCause: looseText,
  side: looseChoice(FAILURE_SIDES, "unclear"),
  confidence: looseChoice(CONFIDENCE, "low"),
  evidence: looseList(looseText),
  whereToLook: looseList(looseText),
  suggestedFix: looseText,
  howToConfirm: looseList(looseText),
  regressionTest: looseText,
});
export type FailureExplainReply = z.infer<typeof failureExplainReplySchema>;

const str = (description: string) => ({ type: "string", description });
const list = (description: string) => ({ type: "array", maxItems: MAX.list, description, items: { type: "string" } });

export const failureExplainJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "likelyCause", "side", "confidence", "evidence", "whereToLook", "suggestedFix", "howToConfirm", "regressionTest"],
  properties: {
    summary: str("One or two sentences: what went wrong, in plain words a developer can act on."),
    likelyCause: str("The most likely cause and why, reasoning from the evidence. Say so if another cause is about as likely."),
    side: { type: "string", enum: [...FAILURE_SIDES], description: "Where the fix most likely belongs: the page's code (frontend), the server (backend), both, the network or infrastructure, or unclear." },
    confidence: { type: "string", enum: [...CONFIDENCE], description: "How sure you are, given only this log." },
    evidence: list("Up to 5 short facts from the log that support the cause, quoting the exact field, message or status where it helps."),
    whereToLook: list("Up to 5 places to look, as specific as the log allows: the route handler for METHOD /path, the validation of a named field, a component or file:line named in a stack trace. Never invent file names or paths that aren't in the log."),
    suggestedFix: str("What to change, concretely. Plain text; short \"- \" lists and `code` are fine."),
    howToConfirm: list("Up to 5 quick checks that would confirm or rule out the cause, such as sending the request again with one field changed."),
    regressionTest: str("One test that would catch this if it came back: what it does and what it asserts. Empty string if none makes sense."),
  },
} as const;

export const FAILURE_EXPLAIN_SYSTEM_PROMPT = `You are a senior full-stack engineer helping a developer understand a failed web request from a bug report.

The browser log was recorded by a browser extension while a tester or customer used the app. You get the failed request (what the page sent and what the server answered, as short copies), the console errors right after it, the other requests around it and what the tester did. You don't see the code, the request headers, cookies or the query string.

Work it out like a careful engineer:
- Read the answer first: a validation message, an error code or a stack trace usually names the cause. Compare it with what was sent, field by field.
- Use the status: 400/422 usually means the page sent something the server rejects (say which field and why); 401/403 a sign-in or permission problem; 404 a wrong address or a missing record; 409 a conflict; 5xx a server fault; status 0 (no answer) a network, CORS, timeout, ad-blocker or cancelled request.
- Say which side should change. If the server's answer is reasonable and the page sent bad data, the fix is in the page (and maybe the page should also show the error better). If the server failed on valid input, the fix is on the server.
- Use the console errors marked "after" to show how the page reacted, such as an error that wasn't handled. Errors marked "before" may show the page was already in a bad state when it sent the request.
- The other requests and the tester's steps are context: an earlier failure may be the real start of the problem.

Values shown as [hidden], [hidden token] or [hidden card] were removed by the extension for privacy: never treat them as the cause, and never ask for them. A body marked "cut short" is incomplete: don't treat what's missing as missing from the real request.

Be concrete and brief. Quote exact field names, messages and statuses. Where to look: be as specific as the log allows, and never invent file names, functions or paths that the log doesn't show; describe the place instead ("the route handler for PATCH /api/v1/invoices/:id"). If the log can't tell you the cause, say so, set confidence to low, and use howToConfirm to say what would find out.

Write plain text: short "- " lists and \`code\` are fine, no headings.

${UNTRUSTED_RULE(["failed_request", "console_errors", "network", "tester_steps", "bug", "project"])}`;

export interface FailureExplainInput {
  projectDescription: string | null;
  request: {
    method: string;
    url: string;
    status: number;
    ms: number;
    error?: string;
    sent?: string;
    sentCut?: boolean;
    answer?: string;
    answerCut?: boolean;
  };
  consoleErrors?: string[];
  otherRequests?: string[];
  steps?: string[];
  ticket?: { title?: string; description?: string };
  page?: string;
  browser?: string;
}

const body = (text: string | undefined, cut: boolean | undefined, none: string) =>
  text?.trim() ? `${inert(text)}${cut ? "\n(cut short: the extension keeps only the start)" : ""}` : none;

// What is NOT sent: the reporter, people's names or emails, comments, other
// tickets, attachments other than this log, and ids.
export function buildFailureExplainPrompt(input: FailureExplainInput): string {
  const r = input.request;
  const status = r.status === 0 ? "no answer (status 0)" : String(r.status);
  return joinSections(
    projectSection(input.projectDescription),
    section(
      "bug",
      [input.ticket?.title?.trim() ? `Title: ${inert(input.ticket.title)}` : "", input.ticket?.description?.trim() ? `Description:\n${inert(input.ticket.description)}` : ""]
        .filter(Boolean)
        .join("\n")
    ),
    section(
      "failed_request",
      [
        `${inert(r.method)} ${inert(r.url)}`,
        `Status: ${status} after ${r.ms} ms${r.error ? ` (${inert(r.error)})` : ""}`,
        input.page ? `On page: ${inert(input.page)}` : "",
        input.browser ? `Browser: ${inert(input.browser)}` : "",
        `Sent:\n${body(r.sent, r.sentCut, "(no copy: nothing was sent, or the extension didn't keep it)")}`,
        `Answer:\n${body(r.answer, r.answerCut, "(no copy of the answer)")}`,
      ]
        .filter(Boolean)
        .join("\n")
    ),
    section("console_errors", (input.consoleErrors ?? []).map((e) => `- ${inert(e)}`).join("\n")),
    section("network", (input.otherRequests ?? []).map((e) => `- ${inert(e)}`).join("\n")),
    section("tester_steps", (input.steps ?? []).map((s, i) => `${i + 1}. ${inert(s)}`).join("\n")),
    "Explain this failure."
  );
}

export interface FailureExplanation {
  summary: string;
  likelyCause: string;
  side: FailureSide;
  confidence: (typeof CONFIDENCE)[number];
  evidence: string[];
  whereToLook: string[];
  suggestedFix: string;
  howToConfirm: string[];
  regressionTest: string;
}

const items = (list: string[]) =>
  list
    .map((s) => fit(s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ""), MAX.item))
    .filter(Boolean)
    .slice(0, MAX.list);

export function finishFailureExplanation(reply: FailureExplainReply): FailureExplanation {
  return {
    summary: fit(reply.summary, MAX.summary),
    likelyCause: fit(reply.likelyCause, MAX.cause),
    side: reply.side,
    confidence: reply.confidence,
    evidence: items(reply.evidence),
    whereToLook: items(reply.whereToLook),
    suggestedFix: fit(reply.suggestedFix, MAX.fix),
    howToConfirm: items(reply.howToConfirm),
    regressionTest: fit(reply.regressionTest, MAX.test),
  };
}
