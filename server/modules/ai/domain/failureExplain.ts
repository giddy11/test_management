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

// ── A console error ("Explain" on a console row) ─────────────────────────────
// The AI error detective (FR-20261208-409): one JavaScript error from the log,
// with its stack, how often it happened and what happened just before it. Same
// feature (failure_explain), same reply shape: summary is the problem in plain
// words, whereToLook comes from the stack frames only. The model is told not
// to invent file names, and finishErrorExplanation makes sure of it.

export const errorExplainJsonSchema = {
  ...failureExplainJsonSchema,
  properties: {
    ...failureExplainJsonSchema.properties,
    summary: str("The problem in one or two plain sentences: what operation failed on what, e.g. \".map() is called on a value that is undefined\"."),
    likelyCause: str("The most likely root cause and why, reasoning from the message, the stack and what happened just before. Say so if another cause is about as likely."),
    evidence: list("Up to 5 short facts from the log that support the cause: the message, a stack frame, a request that failed just before, how often it happened."),
    whereToLook: list(
      "Up to 5 places to investigate, most likely first. Name only files, functions and lines that appear in the stack frames you were given, as file:line. Never invent a file name, path, component or function; when the stack shows none of the app's own code, describe the place instead (\"the component that renders the list from GET /api/v1/users\")."
    ),
    suggestedFix: str("What to change, concretely, such as handling the loading state or checking the shape of the data. Plain text; short \"- \" lists and `code` are fine."),
    howToConfirm: list("Up to 5 quick checks that would confirm or rule out the cause, such as logging the value just before the failing line."),
  },
} as const;

export const ERROR_EXPLAIN_SYSTEM_PROMPT = `You are a senior front-end engineer helping a developer understand a JavaScript error from a bug report, so they can start fixing instead of investigating.

The browser log was recorded by a browser extension while a tester or customer used the app. You get one console error, uncaught exception or unhandled promise rejection, with the stack frames the browser gave and how many times it happened; the request that failed just before it, if any; other errors and requests shortly before it; and what the tester did. You don't see the code.

Work it out like a careful engineer:
- Read the message and say in plain words what operation failed on what, such as ".map() is called on a value that is undefined".
- Use the stack: the topmost frame from the app's own code (not a library, node_modules, a vendor chunk or the browser) is usually where to start; library frames above it show what the app called.
- Common causes: data that hasn't arrived yet (a loading state that isn't handled), an API answer shaped differently from what the code expects, a failed request whose error answer is used as data, a missing null check, code that runs before what it needs exists.
- A request that failed or answered just before the error is often the cause: say so and why.
- An error that happened many times is usually in a render, a timer or an event handler that runs again and again.

Where to look: name only files, functions and lines that appear in the stack frames you were given, written as file:line. Never invent file names, paths, components or functions the stack doesn't show. When the stack has none of the app's own frames (minified bundles, a library only, or no stack at all), say so and describe the place instead ("the component that renders the list from GET /api/v1/users"). Minified names (single letters, chunks like index-3f2a1b.js) are poor guides: say that source maps would help.

Side: frontend if the page's code should handle it, backend if the server sent something wrong, both, network, or unclear.

Values shown as [hidden], [hidden token] or [hidden card] were removed by the extension for privacy: never treat them as the cause, and never ask for them. A message marked "cut short" is incomplete.

Be concrete and brief. If the log can't tell you the cause, say so, set confidence to low, and use howToConfirm to say what would find out.

Write plain text: short "- " lists and \`code\` are fine, no headings.

${UNTRUSTED_RULE(["console_error", "likely_request", "console_errors", "network", "tester_steps", "bug", "project"])}`;

export interface ErrorExplainInput {
  projectDescription: string | null;
  error: { level: string; message: string; count: number; cut?: boolean };
  likelyRequest?: string;
  otherErrors?: string[];
  otherRequests?: string[];
  steps?: string[];
  ticket?: { title?: string; description?: string };
  page?: string;
  browser?: string;
}

const LEVEL: Record<string, string> = {
  error: "console.error",
  warn: "console.warn",
  exception: "uncaught exception",
  rejection: "unhandled promise rejection",
};

export function buildErrorExplainPrompt(input: ErrorExplainInput): string {
  const e = input.error;
  const frames = stackFiles([e.message]).length;
  return joinSections(
    projectSection(input.projectDescription),
    section(
      "bug",
      [input.ticket?.title?.trim() ? `Title: ${inert(input.ticket.title)}` : "", input.ticket?.description?.trim() ? `Description:\n${inert(input.ticket.description)}` : ""]
        .filter(Boolean)
        .join("\n")
    ),
    section(
      "console_error",
      [
        `Kind: ${LEVEL[e.level] ?? inert(e.level)}`,
        `Happened: ${e.count === 1 ? "once" : `${e.count} times`}`,
        input.page ? `On page: ${inert(input.page)}` : "",
        input.browser ? `Browser: ${inert(input.browser)}` : "",
        frames ? "" : "Stack: none with file names (the message is all there is).",
        `Message and stack:\n${inert(e.message)}${e.cut ? "\n(cut short)" : ""}`,
      ]
        .filter(Boolean)
        .join("\n")
    ),
    section("likely_request", input.likelyRequest ? inert(input.likelyRequest) : ""),
    section("console_errors", (input.otherErrors ?? []).map((m) => `- ${inert(m)}`).join("\n")),
    section("network", (input.otherRequests ?? []).map((r) => `- ${inert(r)}`).join("\n")),
    section("tester_steps", (input.steps ?? []).map((s, i) => `${i + 1}. ${inert(s)}`).join("\n")),
    "Explain this error."
  );
}

// ── File names: from the stack frames only ───────────────────────────────────

// A stack frame's location: "at fn (https://app/src/a.tsx?t=1:12:5)",
// "at https://app/a.js:3:9", "fn@https://app/a.js:3:9", "(src/a.tsx:12:5)".
// "]" ends the original location the extension writes after a mapped frame:
// "at r (https://app/assets/x.js:1:2034) [source: src/a.tsx:12:5]".
const FRAME_LOCATION = /([^\s()@]+?):(\d+)(?::\d+)?(?=[)\]\s,]|$)/gm;
// A file named in the AI's text: a path or name with a source-code extension,
// optionally with :line(:col).
const FILE_MENTION = /(?:[a-z][\w+.-]*:\/\/[^\s/`'"()]+|[\w.-]+:\d+(?=\/))?(?:\.{0,2}\/)?(?:[\w@~.-]+\/)*[\w@~.-]+\.(?:tsx?|jsx?|mjs|cjs|vue|svelte|astro|coffee|dart)\b(?::\d+(?::\d+)?)?/gi;
// Library names that look like file names.
const NOT_A_FILE = /^(?:node|next|vue|nuxt|react|express|three|chart|d3|moment|angular|ember|backbone|alpine|preact|solid|day|p5|pixi|ext|knockout|marionette|meteor|mithril|nest|socket\.io)\.js$/i;

const normalise = (path: string) =>
  path
    .replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "") // scheme and host
    .replace(/^[\w.-]+:\d+(?=\/)/, "") // host:port without a scheme
    .replace(/[?#].*$/, "") // query (the extension shows "?…") and fragment
    .replace(/:\d+(?::\d+)?$/, "") // :line:col
    .replace(/^(?:\.{0,2}\/)+/, "")
    .toLowerCase();

/** The files the stack frames name, as lower-case paths without host, query or line. */
export function stackFiles(texts: string[]): string[] {
  const files = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(FRAME_LOCATION)) {
      const path = normalise(m[1]!);
      if (/\.[a-z0-9]{1,6}$/i.test(path)) files.add(path);
    }
  }
  return [...files];
}

const known = (mention: string, files: string[]) => {
  const path = normalise(mention);
  return files.some((f) => f === path || f.endsWith(`/${path}`));
};

/** The file names in a text that aren't in the stack frames. */
export function inventedFiles(text: string, files: string[]): string[] {
  return [...text.matchAll(FILE_MENTION)].map((m) => m[0]).filter((m) => !NOT_A_FILE.test(m) && !known(m, files));
}

/**
 * Keeps file names to the ones the stack frames show: a place to look that
 * names any other file is dropped, and such a name elsewhere is replaced.
 */
export function keepToStackFiles(e: FailureExplanation, files: string[]): FailureExplanation {
  const clean = (text: string) => text.replace(FILE_MENTION, (m) => (NOT_A_FILE.test(m) || known(m, files) ? m : "(a file not in the stack)"));
  return {
    ...e,
    summary: clean(e.summary),
    likelyCause: clean(e.likelyCause),
    evidence: e.evidence.map(clean),
    whereToLook: e.whereToLook.filter((place) => !inventedFiles(place, files).length),
    suggestedFix: clean(e.suggestedFix),
    howToConfirm: e.howToConfirm.map(clean),
    regressionTest: clean(e.regressionTest),
  };
}

/** The explanation of a console error, held to the files in the stack frames given. */
export function finishErrorExplanation(reply: FailureExplainReply, stacks: string[]): FailureExplanation {
  return keepToStackFiles(finishFailureExplanation(reply), stackFiles(stacks));
}
