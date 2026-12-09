// lib/agentPrompt.ts — Prompt Studio for the browser (FR-20261208-422): a
// ready prompt for the developer's own coding agent (Claude Code, Cursor,
// Copilot, Windsurf…), tailored to the failure in front of them and carrying
// the evidence the browser has: the request and its (already redacted) bodies,
// console errors with their stack, what the tester did, the page and viewport.
//
// Shared by the web app's log inspector and bug page and, through the same
// relative import as browserLog.ts, the Chrome extension's inspector and
// report page. No imports beyond ./browserLog, so both can bundle it.
//
// The layout is the VS Code extension's prompt generator's
// (vscode-extension/src/prompts/build.ts): title, Objective, Context,
// Instructions, then Testing requirements, Constraints and Deliverables. The
// baseline rules (BASE below) are word for word its template.ts; a test there
// checks they haven't drifted apart. Nothing here calls an AI or the network.
import {
  asCurl,
  errorExplainContext,
  explainContext,
  errorsAfter,
  headline,
  isFailed,
  mappedFrames,
  SLOW_MS,
  splitUrl,
  type BrowserLog,
  type ConsoleGroup,
  type LogRequest,
  type StackFrame,
} from "./browserLog"

export type PromptKind =
  | "console_error"
  | "failed_request"
  | "responsive_layout"
  | "css_conflict"
  | "broken_interaction"
  | "performance"
  | "regression_test"
  | "review_fix"

export interface PromptKindInfo {
  id: PromptKind
  label: string
  icon: string
  description: string
  mode: "change" | "readonly"
}

export const PROMPT_KINDS: Record<PromptKind, PromptKindInfo> = {
  console_error: { id: "console_error", label: "Fix this console error", icon: "🐞", description: "Root cause and fix, starting from the stack.", mode: "change" },
  failed_request: { id: "failed_request", label: "Investigate this failed API request", icon: "🌐", description: "Why it failed, which side to fix, and a test.", mode: "change" },
  responsive_layout: { id: "responsive_layout", label: "Fix this responsive layout issue", icon: "📐", description: "Fix it at this viewport without breaking others.", mode: "change" },
  css_conflict: { id: "css_conflict", label: "Investigate this CSS conflict", icon: "🎨", description: "Which rules compete, and fix it at the source.", mode: "change" },
  broken_interaction: { id: "broken_interaction", label: "Fix this broken user interaction", icon: "🖱️", description: "A click or input that does nothing or the wrong thing.", mode: "change" },
  performance: { id: "performance", label: "Investigate this performance problem", icon: "⏱️", description: "Measure, find the biggest cost, fix it, measure again.", mode: "change" },
  regression_test: { id: "regression_test", label: "Write a regression test for this bug", icon: "🧪", description: "A test that fails on the bug and passes once fixed.", mode: "change" },
  review_fix: { id: "review_fix", label: "Review the fix", icon: "🔎", description: "Did the fix work, and did it break anything around it?", mode: "readonly" },
}

export const PROMPT_KIND_LIST: PromptKindInfo[] = Object.values(PROMPT_KINDS)

/** The evidence the browser has. Every part is optional. */
export interface PromptEvidence {
  page?: string
  browser?: string
  viewport?: { width: number; height: number }
  request?: LogRequest
  error?: { level: string; message: string; count: number; frames: StackFrame[] }
  likelyRequest?: string // the failed request that most likely caused the error
  consoleErrors?: string[] // console errors around it
  otherRequests?: string[]
  slowRequests?: string[]
  steps?: string[]
  observations?: string[] // what the screenshot shows (a visual bug's evidence)
  leads?: string[] // where to start looking (a visual bug's suggested investigation)
  analysis?: { summary: string; likelyCause?: string; whereToLook?: string[]; suggestedFix?: string; confidence?: string } | null
  bug?: { reference?: string; title: string; description?: string | null; status?: string; steps?: string[]; environment?: string | null }
  fix?: FixDetails | null
}

/** What's known about the change that fixed a bug (from the VS Code bug agent's fix check, if one was recorded). */
export interface FixDetails {
  summary?: string
  rootCause?: string
  branch?: string | null
  commit?: string | null
  changedFiles?: string[]
  sideEffects?: string[]
  regressionTests?: string[]
}

export interface PromptInput {
  kind: PromptKind
  title?: string // what's wrong, in one line
  expected?: string
  actual?: string
  notes?: string // the developer's own words
  evidence: PromptEvidence
}

// ── Baseline rules: word for word vscode-extension/src/prompts/template.ts ──

export const BASE = {
  understand: "Before changing anything, understand the existing codebase around the task: read the relevant code, the code that calls it, and its tests.",
  conventions: "Follow the project's existing architecture, coding conventions and naming patterns. Match how the neighbouring code is written.",
  minimal: "Keep the change focused: no unnecessary rewrites and no unrelated changes (renames, reformatting, drive-by fixes). List anything else you notice instead of changing it.",
  rootCause: "Work out the underlying cause and address it, rather than applying a superficial fix.",
  reuse: "Reuse existing services, utilities, components and patterns where appropriate instead of adding new ones.",
  runTests: "Run the appropriate tests (and the project's type-check and lint, if it has them) and report the results, including anything that fails or that you couldn't run.",
  filesChanged: "Explain which files you modified and why.",
  assumptions: "Highlight any assumptions you made, limitations, and outstanding issues.",
  readOnly: "This is read-only: don't modify, create or delete any file.",
  readOnlyConventions: "Judge and explain the code by this project's own architecture, conventions and naming patterns, not generic ones.",
} as const

// ── Text helpers (as vscode-extension/src/prompts/format.ts) ────────────────

const MAX_BODY = 4000

/** A code fence long enough that nothing inside can close it early. */
export function fence(text: string, language = ""): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const ticks = "`".repeat(Math.max(3, longest + 1))
  return `${ticks}${language}\n${text.replace(/\s+$/, "")}\n${ticks}`
}

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (cut: ${s.length - max} more characters)` : s)
const bullets = (items: string[]) => items.map((i) => `- ${i}`).join("\n")
const numbered = (items: string[]) => items.map((i, n) => `${n + 1}. ${i}`).join("\n")
const firstLine = (s: string, max = 200) => {
  const line = (s.split("\n").find((l) => l.trim()) ?? "").trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
const isOwnFrame = (f: StackFrame) => !/node_modules|\/deps\/|vendor|chunk-|webpack\/bootstrap/i.test(f.file)

const LEVEL_NAME: Record<string, string> = {
  error: "console.error",
  warn: "console.warn",
  exception: "Uncaught exception",
  rejection: "Unhandled promise rejection",
}

const NOT_STATED = "Not stated in the report: work it out from the evidence and the code, and say what you assumed."
const PRIVACY = "Values shown as [hidden] were removed from the log for privacy: don't try to recover them, and don't treat them as the cause."

// ── Evidence ────────────────────────────────────────────────────────────────

const requestLine = (r: LogRequest) => `${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"}`

function requestBlock(r: LogRequest): string {
  const { origin, path, hadQuery } = splitUrl(r.url)
  const facts = [
    `Method: ${r.method}`,
    `URL: ${code(`${origin}${path}`)}${hadQuery ? " (it had a query string, which isn't recorded)" : ""}`,
    `Status: ${r.status === 0 ? "no answer (status 0: network error, blocked, CORS or cancelled)" : r.status}`,
    `Took: ${r.ms} ms`,
    r.error ? `Error: ${r.error}` : "",
  ].filter(Boolean)
  const body = (label: string, text: string | undefined, cut: boolean | undefined, none: string) =>
    text?.trim() ? `**${label}${cut ? " (cut short by the extension: only the start was kept)" : ""}**\n\n${fence(clip(text, MAX_BODY))}` : `**${label}:** ${none}`
  return [
    `#### The ${isFailed(r) ? "failed " : ""}request`,
    bullets(facts),
    body("What the page sent", r.request, r.requestCut, r.method === "GET" || r.method === "HEAD" ? "nothing (a GET sends no body)." : "no copy was kept."),
    body("What the server answered", r.response, r.responseCut, r.status === 0 ? "no answer came back." : "no copy was kept."),
  ].join("\n\n")
}

function errorBlock(e: NonNullable<PromptEvidence["error"]>): string {
  return [
    "### The error",
    bullets([`Kind: ${LEVEL_NAME[e.level] ?? e.level}`, `Happened: ${e.count === 1 ? "once" : `${e.count} times`}`]),
    fence(e.message),
    e.frames.length
      ? `### Stack frames (top first)\n${numbered(e.frames.slice(0, 10).map((f) => `${f.fn ? `${code(f.fn)} in ` : ""}${code(`${f.file}:${f.line}${f.col ? `:${f.col}` : ""}`)}`))}`
      : "### Stack frames\nThe browser gave no stack frames for this error.",
  ].join("\n\n")
}

function evidenceBlocks(input: PromptInput): string[] {
  const e = input.evidence
  const out: string[] = []
  const where = [e.page ? `Page: ${e.page}` : "", e.viewport ? `Viewport: ${e.viewport.width} × ${e.viewport.height}` : "", e.browser ? `Browser: ${e.browser}` : ""].filter(Boolean)
  if (where.length) out.push(`### Where\n${bullets(where)}`)
  if (e.error) out.push(errorBlock(e.error))
  if (e.request) {
    out.push(`### Evidence\n\n${requestBlock(e.request)}`)
    if (input.kind === "failed_request" || input.kind === "regression_test") out.push(`### Reproduce it\nThe recorded request, to send again against your own server (headers aren't recorded):\n\n${fence(asCurl(e.request), "bash")}`)
  }
  if (e.likelyRequest) out.push(`### The request that most likely caused it\n${e.likelyRequest}`)
  if (e.observations?.length) out.push(`### What the screenshot shows\n${bullets(e.observations)}`)
  if (e.consoleErrors?.length) out.push(`### ${e.request ? "Console errors right after it" : e.error ? "Other errors just before" : "Console errors"}\n${bullets(e.consoleErrors)}`)
  if (e.slowRequests?.length) out.push(`### Slow requests (${SLOW_MS} ms or more)\n${bullets(e.slowRequests)}`)
  if (e.steps?.length) out.push(`### What the tester did\n${numbered(e.steps)}`)
  if (e.otherRequests?.length) out.push(`### Requests around it\n${bullets(e.otherRequests)}`)
  if (e.leads?.length) out.push(`### Where to start (from what the screenshot and the log show)\n${bullets(e.leads)}`)
  return out
}

// What the prompt says should happen and what happened, when nobody wrote it.
function expectedActual(input: PromptInput): { expected: string; actual: string } {
  const e = input.evidence
  let expected = input.expected?.trim() ?? ""
  let actual = input.actual?.trim() ?? ""
  if (e.request && (!expected || !actual)) {
    const r = e.request
    const line = `${r.method} ${splitUrl(r.url).path}`
    if (!expected)
      expected =
        r.status >= 400 && r.status < 500
          ? `${code(line)} succeeds with a 2xx answer; or, if what the page sent is invalid, the server says why and the page shows that to the user.`
          : `${code(line)} succeeds with a 2xx answer and the page shows the result.`
    if (!actual) {
      const answer = r.response ? firstLine(r.response) : ""
      actual = `It answered ${r.status === 0 ? "nothing (status 0)" : r.status} after ${r.ms} ms${r.error ? ` (${r.error})` : ""}${answer ? `: ${code(answer)}` : "."}`
    }
  }
  if (e.error && (!expected || !actual)) {
    if (!expected) expected = "No error: the page handles this case (for example data that is still loading, missing or shaped differently) and keeps working."
    if (!actual) {
      const top = e.error.frames.find(isOwnFrame) ?? e.error.frames[0]
      actual = `${code(headline(e.error.message) || firstLine(e.error.message))}, ${e.error.count === 1 ? "once" : `${e.error.count} times`}${top ? `, thrown at ${code(`${top.file}:${top.line}`)}` : ""}.`
    }
  }
  if (input.kind === "review_fix" && !expected) expected = "The bug no longer happens, and nothing that worked before the fix is broken."
  return { expected: expected || NOT_STATED, actual: actual || NOT_STATED }
}

function analysisBlock(a: NonNullable<PromptEvidence["analysis"]>): string {
  return [
    "### AI explanation (from the browser log only, not the code: verify it)",
    `- Problem: ${a.summary}`,
    a.likelyCause ? `- Likely cause: ${a.likelyCause}` : "",
    a.whereToLook?.length ? `- Where to investigate:\n${a.whereToLook.map((w) => `  - ${w}`).join("\n")}` : "",
    a.suggestedFix ? `- Suggested fix: ${a.suggestedFix}` : "",
    a.confidence ? `- Confidence: ${a.confidence}` : "",
  ]
    .filter(Boolean)
    .join("\n")
}

function bugBlock(b: NonNullable<PromptEvidence["bug"]>): string {
  return [
    `### The bug${b.reference ? ` (${b.reference})` : ""}`,
    `**${b.title}**${b.status ? ` · status: ${b.status}` : ""}`,
    b.description?.trim() ? clip(b.description.trim(), 3000) : "",
    b.steps?.length ? `Steps to reproduce:\n${numbered(b.steps)}` : "",
    b.environment?.trim() ? `Environment: ${b.environment.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}

function fixBlock(f: FixDetails | null | undefined, reference: string | undefined): string {
  if (!f || !(f.changedFiles?.length || f.commit || f.branch || f.summary)) {
    return [
      "### The fix to review",
      `No fix was recorded with the bug. Find the change first: search the history for ${reference ? `${code(reference)} or ` : ""}the bug's title (\`git log --grep\`), and look at recent changes to the code the bug is about. If you can't tell which change it is, ask me before reviewing.`,
    ].join("\n\n")
  }
  return [
    "### The fix to review",
    bullets(
      [
        f.summary ? `What was done: ${f.summary}` : "",
        f.rootCause ? `Root cause, as the fix saw it: ${f.rootCause}` : "",
        f.branch ? `Branch: ${code(f.branch)}` : "",
        f.commit ? `Commit: ${code(f.commit)}` : "",
      ].filter(Boolean)
    ),
    f.changedFiles?.length ? `Changed files (the changed area):\n${bullets(f.changedFiles.map(code))}` : "",
    f.sideEffects?.length ? `Possible side effects noted at the time:\n${bullets(f.sideEffects)}` : "",
    f.regressionTests?.length ? `Regression tests added for the bug:\n${bullets(f.regressionTests.map(code))}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}

// ── The kinds ───────────────────────────────────────────────────────────────

interface Shape {
  title: string
  objective: string
  instructions: string[]
  testing: string[]
  constraints: string[]
  deliverables: string[]
}

const CHANGE_CONSTRAINTS = [
  BASE.conventions,
  BASE.minimal,
  BASE.reuse,
  "Don't weaken, skip or delete an existing test to make it pass. If a test is wrong, explain why before you change it.",
  PRIVACY,
]
const CHANGE_DELIVERABLES = [
  "The root cause, in a few sentences, with the file and line.",
  BASE.filesChanged,
  "The regression test and the test results (before and after, if you could run it).",
  BASE.assumptions,
]
const CANT_REPRODUCE = "If you can't reproduce it, say so plainly and list what you tried, rather than guessing at a fix."

function shapeOf(input: PromptInput): Shape {
  const e = input.evidence
  const r = e.request
  const what = input.title?.trim() || e.bug?.title || ""
  const vw = e.viewport ? `${e.viewport.width} × ${e.viewport.height}` : "the viewport in the report"
  const lead = e.analysis ? " Treat the AI explanation as a lead, not a fact." : ""

  switch (input.kind) {
    case "console_error": {
      const own = e.error?.frames.find(isOwnFrame)
      const title = (e.error && headline(e.error.message)) || what || "Console error"
      return {
        title: `Fix bug: ${title.slice(0, 160)}`,
        objective: `Find the root cause of this JavaScript error and fix it properly in the code, so it can't come back. Prove the fix with a test that fails before the change and passes after it.${own ? ` Start in ${code(`${own.file}:${own.line}`)}.` : ""}`,
        instructions: [
          "Before changing anything, understand the code where the error is thrown: start from the topmost stack frame in the app's own code and trace where the failing value comes from (an API answer, props, state).",
          "Reproduce the error first: with a failing test if the project has a test setup, otherwise by describing the exact steps and what you observe.",
          `Find the root cause and say what it is and where.${lead} Don't patch the symptom: no swallowing the error, no optional chaining that only hides it, no special-casing the input that triggered it.`,
          "Check where else the same mistake could occur, and consider edge cases: loading, empty, null and error answers, repeated and concurrent input.",
          "Implement the smallest change that removes the root cause.",
          CANT_REPRODUCE,
        ],
        testing: [
          "Add a regression test that fails without the fix and passes with it, exercising the code path in the stack with the data that broke it (missing, still loading, or shaped like the answer in the evidence).",
          "Cover the edge cases you found.",
          BASE.runTests,
        ],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: CHANGE_DELIVERABLES,
      }
    }
    case "failed_request": {
      const line = r ? `${r.method} ${splitUrl(r.url).path}` : what || "the failed request"
      return {
        title: `Investigate failed request: ${r ? requestLine(r) : line}`,
        objective: `Find out why ${code(line)} ${r ? (r.status === 0 ? "got no answer" : `fails with ${r.status}`) : "fails"}, and fix the cause on the side it belongs to: the page that sends it, the server that answers it, or both. Prove the fix with a test that fails before the change and passes after it.`,
        instructions: [
          `${BASE.understand} Start from the route that handles ${code(line)} and from the page code that sends it.`,
          "Read the server's answer first: a validation message, an error code or a stack trace usually names the cause. Compare it with what the page sent, field by field.",
          "Use the status: 400/422 usually means the page sent something the server rejects; 401/403 a sign-in or permission problem; 404 a wrong address or a missing record; 409 a conflict; 5xx a server fault; status 0 a network, CORS, timeout or cancelled request.",
          "Reproduce it with the recorded request (the cURL above, or a test with the same body), and say which side should change and why.",
          `${BASE.rootCause} If the server failed on valid input, fix the server; if the page sent bad data, fix the page, and make sure it shows the server's error to the user.${lead}`,
          "Use the console errors and the requests around it as context: an earlier failure may be the real start of the problem.",
          CANT_REPRODUCE,
        ],
        testing: [
          `A test for ${code(line)} with the recorded body that asserts the expected answer (status and shape), in the layer the fix is in: a route/integration test on the server, or a test that the page sends valid data and handles an error answer.`,
          "A case for the error path too: the page must not break when the server says no.",
          BASE.runTests,
        ],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: [
          "Which side was at fault (page, server or both), and why.",
          ...CHANGE_DELIVERABLES,
        ],
      }
    }
    case "responsive_layout":
      return {
        title: `Fix responsive layout: ${what || `the page at ${vw}`}`,
        objective: `Fix this layout problem at ${vw} so the page lays out as expected at this size and at the sizes around it, without breaking the other breakpoints.`,
        instructions: [
          "Find the component and the styles that render the affected area: search the code for the visible text, labels or headings from the report.",
          `Reproduce it at ${vw} (browser responsive mode or a test viewport) before changing anything.`,
          "Check the media and container queries and the breakpoints around this width, fixed widths and heights, margins and padding, position (fixed, sticky, absolute) with z-index, overflow, and flex or grid settings.",
          `${BASE.rootCause} Fix it in the shared layout or styles where it belongs, not with a one-off override for this page.`,
          "Check the result at common widths too: 320, 375, 768, 1024, 1280, 1366, 1440 and 1920.",
        ],
        testing: [
          `If the project has end-to-end or visual tests, add one at ${vw} that asserts the layout (for example that the two areas don't overlap, using their bounding boxes).`,
          "Otherwise, list the widths you checked by hand and what you saw at each.",
          BASE.runTests,
        ],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: ["The cause (which rule, at which breakpoint), with the file and line.", BASE.filesChanged, "The widths you checked and the test you added.", BASE.assumptions],
      }
    case "css_conflict":
      return {
        title: `Investigate CSS conflict: ${what || "styles that don't apply as expected"}`,
        objective: "Find which CSS rules compete for the affected element and why the wrong one wins, then fix it at the source so the intended style applies everywhere it should.",
        instructions: [
          "Find the element's component and every place its styles come from: global stylesheets, component styles, CSS modules or CSS-in-JS, utility classes and inline styles.",
          "Work out which rules match and why the winner wins: specificity, source order, !important, cascade layers, inheritance, or a style injected later at runtime.",
          `${BASE.rootCause} Prefer fixing the conflicting rule or the component's API over adding more specificity or !important.`,
          "Check every other place that uses the same classes, variables or components, so the fix doesn't move the problem there.",
        ],
        testing: ["Check the other screens that use the same styles and list them.", "Add a visual or component test if the project has them.", BASE.runTests],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: ["The competing rules (file and line each) and why the wrong one won.", BASE.filesChanged, "Where else you checked.", BASE.assumptions],
      }
    case "broken_interaction":
      return {
        title: `Fix broken interaction: ${what || "a control that doesn't respond as expected"}`,
        objective: "Find why this user interaction doesn't do what it should, and fix it so it works every time. Prove it with a test that performs the interaction.",
        instructions: [
          "Find the element from the report (its visible text or label) and the handler wired to it.",
          "Reproduce the steps above. The last step is usually the one that fails.",
          "Check, in this order: an error thrown in the handler (see the console errors), a request it sends that failed, the handler not being attached or the element being re-rendered, a disabled or loading state that never clears, and another element covering it and taking the click (pointer-events, z-index, an invisible overlay).",
          `${BASE.rootCause}${lead}`,
          CANT_REPRODUCE,
        ],
        testing: [
          "An interaction test (Testing Library, Playwright or Cypress, whatever the project uses) that performs the steps and asserts the expected result.",
          "Cover keyboard use too if the control can be reached by keyboard.",
          BASE.runTests,
        ],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: CHANGE_DELIVERABLES,
      }
    case "performance":
      return {
        title: `Investigate performance: ${r ? `${r.method} ${splitUrl(r.url).path} took ${r.ms} ms` : what || "a slow page"}`,
        objective: "Find what makes this slow, fix the biggest cost, and show the difference with numbers measured before and after.",
        instructions: [
          "Measure first: reproduce the slow step and note the time it takes, so you can compare afterwards.",
          `Follow the slow request${r ? ` (${code(`${r.method} ${splitUrl(r.url).path}`)})` : "s"} from the page to the server and the database: look for N+1 queries, missing indexes, unbounded result sets, large payloads, requests made one after another that could run together, repeated work, and needless re-renders on the page.`,
          "Fix the largest cost first. Don't trade correctness for speed.",
          "Measure again the same way and compare.",
        ],
        testing: [
          "Report the before and after numbers, and how you measured them.",
          "Where the project allows it, add a test that guards the fix (for example the number of queries a request makes, or the size of a page of results).",
          BASE.runTests,
        ],
        constraints: CHANGE_CONSTRAINTS,
        deliverables: ["What was slow and why, with the file and line.", BASE.filesChanged, "The before and after numbers.", BASE.assumptions],
      }
    case "regression_test":
      return {
        title: `Write a regression test: ${e.bug?.reference ? `${e.bug.reference} ` : ""}${what || (r ? requestLine(r) : e.error ? headline(e.error.message) : "this bug")}`.slice(0, 200),
        objective: "Write a test that reproduces this bug: it must fail while the bug is present and pass once it's fixed. Change test code only, not the application code.",
        instructions: [
          `${BASE.understand}`,
          "Pick the lowest level that can show the bug: a unit test if one function is at fault, an integration or route test for a request, an end-to-end test for a flow across pages.",
          "Build the test from the evidence: the recorded request body as the input, the server's answer as a mocked response, the steps as the test's actions.",
          "Assert the expected behaviour above, not the buggy one.",
          "Run it. If the bug is still there, it should fail: say so, and mark it the way this project marks known failures, if it has a way. If it passes, check that it would have failed before the fix.",
        ],
        testing: ["The new test, named after the bug so it's easy to find.", BASE.runTests],
        constraints: [BASE.conventions, "Change test code and test data only: don't modify the application code.", "Don't weaken, skip or delete an existing test.", PRIVACY],
        deliverables: ["The test (file and name) and what it asserts.", "Whether it fails or passes now, with the output.", BASE.assumptions],
      }
    case "review_fix": {
      const ref = e.bug?.reference
      return {
        title: `Review the fix${ref ? ` for ${ref}` : ""}: did it work, and did it break anything?`,
        objective: `Review the change that fixed this bug: confirm it removes the root cause, and check for regressions around the changed area — the other code that calls or depends on the changed files, the related flows and the edge cases. Don't change any code.`,
        instructions: [
          `Read the change itself${e.fix?.commit ? ` (${code(`git show ${e.fix.commit}`)})` : e.fix?.branch ? ` (${code(`git diff main...${e.fix.branch}`)})` : ""} and the files around each changed line. ${BASE.readOnlyConventions}`,
          "Check that it fixes the root cause described in the bug, not only the symptom in the report.",
          "Check for regressions around the changed area: for each changed function, component or route, find its other callers and the flows that use it, and check they still behave as before.",
          "Think through edge cases and side effects the fix may have introduced: empty, null and very large input, error answers, permissions, concurrent use, and data saved before the change.",
          "Verify each finding by reading the actual code path. Report only what you can point to (file and line) and explain; no speculative or generic findings.",
        ],
        testing: [
          "Run the bug's regression test and the tests that cover each changed file, without changing anything, and report the results.",
          "Name any changed code path that no test covers.",
        ],
        constraints: [BASE.readOnly, "This is a review, not a fix: don't apply fixes unless I ask in a follow-up.", "Say what you did not check (files, paths, scenarios) so the review's limits are clear.", PRIVACY],
        deliverables: [
          "A verdict: does the fix work, and is it safe to keep?",
          "Regressions or new problems, most serious first, each with severity, file:line, why it matters and a suggested fix.",
          "Tests that are missing for the changed area.",
          "List the files you examined. No file should have been modified.",
          "Assumptions you made, what you could not verify, and open questions.",
        ],
      }
    }
  }
}

/** The prompt, in the VS Code prompt generator's layout. */
export function buildAgentPrompt(input: PromptInput): string {
  const s = shapeOf(input)
  const e = input.evidence
  const { expected, actual } = expectedActual(input)
  const context = [
    e.bug ? bugBlock(e.bug) : "",
    input.notes?.trim() ? `### In my words\n${input.notes.trim()}` : "",
    ...evidenceBlocks(input),
    `### Expected behaviour\n${expected}`,
    `### Actual behaviour\n${actual}`,
    e.analysis ? analysisBlock(e.analysis) : "",
    input.kind === "review_fix" ? fixBlock(e.fix, e.bug?.reference) : "",
  ].filter(Boolean)
  return `${[
    `# ${s.title}`,
    `## Objective\n\n${s.objective}`,
    `## Context\n\n${context.join("\n\n")}`,
    `## Instructions\n\n${numbered(s.instructions)}`,
    `## Testing requirements\n\n${bullets(s.testing)}`,
    `## Constraints\n\n${bullets(s.constraints)}`,
    `## Deliverables\n\n${bullets(s.deliverables)}`,
  ].join("\n\n")}\n`
}

// ── Evidence from a browser log ─────────────────────────────────────────────

const shortSlow = (r: LogRequest) => `${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"} in ${r.ms} ms`

/** The evidence for one request: the request, the errors after it, the requests around it and the steps. */
export function requestEvidence(log: BrowserLog, r: LogRequest): PromptEvidence {
  const around = explainContext(log, r)
  return {
    ...(log.page ? { page: log.page } : {}),
    ...(log.browser ? { browser: log.browser } : {}),
    request: r,
    consoleErrors: errorsAfter(log, r).map((c) => `${c.level}: ${c.message}`.slice(0, 1500)).slice(0, 8),
    otherRequests: around.otherRequests,
    slowRequests: log.network.filter((o) => o.ms >= SLOW_MS).slice(-10).map(shortSlow),
    steps: around.steps,
  }
}

// The frames as the original file:line where the extension wrote one into the log.
function withOriginals(g: ConsoleGroup): StackFrame[] {
  const mapped = mappedFrames(g.first.message)
  return g.frames.map((f, i) => {
    const m = mapped[i]
    return m ? { ...(f.fn ? { fn: f.fn } : {}), file: m.path, line: m.line, ...(m.column ? { col: m.column } : {}) } : f
  })
}

/** The evidence for a console error (a group of the same error). */
export function consoleEvidence(log: BrowserLog, g: ConsoleGroup): PromptEvidence {
  const context = errorExplainContext(log, g)
  return {
    ...(log.page ? { page: log.page } : {}),
    ...(log.browser ? { browser: log.browser } : {}),
    error: { level: g.first.level, message: g.first.message, count: g.count, frames: withOriginals(g) },
    ...(context.likelyRequest ? { likelyRequest: context.likelyRequest } : {}),
    consoleErrors: context.otherErrors.map((o) => o.replace(/^before: /, "")),
    otherRequests: context.otherRequests,
    steps: context.steps,
  }
}

/** The kinds that fit a request: the first is the one to offer first. */
export function kindsForRequest(r: LogRequest): PromptKind[] {
  const slow = r.ms >= SLOW_MS
  const first: PromptKind[] = isFailed(r) ? ["failed_request"] : slow ? ["performance"] : ["failed_request"]
  return [...first, ...(["performance", "broken_interaction", "regression_test"] as PromptKind[]).filter((k) => !first.includes(k))]
}

/**
 * A bug-fix prompt for a console error, with the AI's explanation if there is
 * one (FR-20261208-409's "Agent prompt").
 */
export function errorAgentPrompt(log: BrowserLog, g: ConsoleGroup, analysis?: PromptEvidence["analysis"]): string {
  return buildAgentPrompt({ kind: "console_error", evidence: { ...consoleEvidence(log, g), analysis: analysis ?? null } })
}

// ── Sending it to a coding agent ────────────────────────────────────────────

/** The ServiceDesk4u VS Code extension (publisher.name in vscode-extension/package.json). */
export const VSCODE_EXTENSION_ID = "ServiceDeck4u.servicedesk4u-vscode"
// Long links are refused by some systems (and the OS hands them to VS Code on
// a command line); past this, the prompt is copied instead.
export const MAX_LINK_LENGTH = 32_000

// The text travels base64url-encoded (UTF-8), so it arrives intact whatever VS
// Code does with percent-escapes in a link's query.
function base64url(text: string): string {
  let binary = ""
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/**
 * A vscode:// link that opens the prompt in VS Code, where the ServiceDesk4u
 * extension shows it and offers to send it to the editor's chat (Copilot, or
 * the agent the developer uses there) or copy it for Claude Code, Cursor or
 * Windsurf. Read by vscode-extension/src/prompts/promptUri.ts. Null when the
 * prompt is too long for a link.
 */
export function vscodePromptLink(prompt: string, kind?: PromptKind): string | null {
  const link = `vscode://${VSCODE_EXTENSION_ID}/prompt?${kind ? `kind=${kind}&` : ""}b64=${base64url(prompt)}`
  return link.length > MAX_LINK_LENGTH ? null : link
}
