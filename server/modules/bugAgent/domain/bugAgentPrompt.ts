// modules/bugAgent/domain/bugAgentPrompt.ts
// The bug agent: investigates a reported bug in the developer's code, runs the
// tests that check it, writes a regression test, proposes and (with approval)
// applies a fix, and verifies it.
//
// Like the testing-guide agent, each request is ONE step: the model picks the
// next action, the VS Code extension carries it out on the developer's machine
// and sends the output back with the next request.
//
// Actions:
//   list_dir / read_file / grep   explore (read-only)
//   run_tests                     run one of the test runners the extension
//                                 detected, optionally on one file / one test
//                                 name. Never a free-form command.
//   write_file                    a new file's full content (a regression test)
//   edit_file                     exact find/replace edits to an existing file
//   view_attachment               open a file attached to the bug (screenshot,
//                                 PDF, document, log, zip); the server opens it
//   report                        the findings; ends the run
//
// write_file / edit_file are only proposals: the developer sees the diff and
// approves or rejects each one in VS Code. Which of them a mode allows is
// enforced by the extension and the server, not only by the prompt.
import { z } from "zod";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { ATTACHMENTS_GUIDE, VIEW_ATTACHMENT_LINE_HELP, VIEW_ATTACHMENT_PATH_HELP, describeView } from "../../ai/domain/agentAttachments";

export const BUG_AGENT_ACTIONS = [
  "list_dir",
  "read_file",
  "grep",
  "run_tests",
  "write_file",
  "edit_file",
  "view_attachment",
  "report",
] as const;
export type BugAgentAction = (typeof BUG_AGENT_ACTIONS)[number];

// investigate: read and reason, may run existing tests; changes nothing.
// test: find and run the tests that check this bug; may add a test if none exists.
// regression: write a test that fails while the bug is there, and run it.
// fix: change the code to fix it (and add a regression test), then run tests.
// verify: run the bug's tests again and say whether the fix holds.
export const BUG_AGENT_MODES = ["investigate", "test", "regression", "fix", "verify"] as const;
export type BugAgentMode = (typeof BUG_AGENT_MODES)[number];

// What each mode may change. Test files only, unless fixing.
export const MODE_WRITES: Record<BugAgentMode, "none" | "tests" | "any"> = {
  investigate: "none",
  test: "tests",
  regression: "tests",
  fix: "any",
  verify: "none",
};

export const bugAgentStepSchema = z.object({
  thought: z.string().max(1000),
  action: z.enum(BUG_AGENT_ACTIONS),
  path: z.string().max(500),
  pattern: z.string().max(300),
  startLine: z.number().int(),
  runner: z.string().max(100),
  payload: z.string().max(200_000),
  note: z.string().max(6000),
});
export type BugAgentStep = z.infer<typeof bugAgentStepSchema>;

// Every property required, additionalProperties false — see AiGenerateRequest.
export const bugAgentStepJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "action", "path", "pattern", "startLine", "runner", "payload", "note"],
  properties: {
    thought: {
      type: "string",
      description: "One short sentence for the developer watching: what you are doing now and why.",
    },
    action: { type: "string", enum: [...BUG_AGENT_ACTIONS] },
    path: {
      type: "string",
      description:
        "list_dir, read_file, grep, write_file, edit_file: a path relative to the repository root ('' for the root). " +
        "run_tests: the test file or folder to run, relative to the repository root, or '' for the runner's whole suite. " +
        `${VIEW_ATTACHMENT_PATH_HELP} Otherwise ''.`,
    },
    pattern: {
      type: "string",
      description: "grep: a JavaScript regular expression, case-insensitive. run_tests: a test name to filter on, or ''. Otherwise ''.",
    },
    startLine: { type: "integer", description: `read_file: the first line to read, from 1. ${VIEW_ATTACHMENT_LINE_HELP} Otherwise 1.` },
    runner: { type: "string", description: "run_tests: the id of a runner from <test_runners>. Otherwise ''." },
    payload: {
      type: "string",
      description:
        "write_file: the file's full content. edit_file: a JSON string {\"edits\":[{\"find\":\"exact existing text\",\"replace\":\"new text\"}]}. " +
        "report: the report JSON as a string. Otherwise ''.",
    },
    note: {
      type: "string",
      description:
        "What you learned from the LAST output that you will need later (files, functions, lines, what a test showed). " +
        "Old outputs are dropped from the history; notes are kept. '' if nothing new.",
    },
  },
};

// The report the agent ends with. Outcome is NOT the agent's to decide: the
// extension works it out from the tests that actually ran (see
// BugCheckOutcome), so the report only carries the agent's findings.
export const bugReportSchema = z.object({
  summary: z.string().trim().min(1).max(2000),
  reproduction: z.enum(["confirmed", "not_reproduced", "suspected", "not_attempted"]),
  reproductionDetail: z.string().max(2000).default(""),
  rootCause: z.string().max(4000).default(""),
  files: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(500),
        line: z.number().int().min(1).max(1_000_000).nullable().default(null),
        why: z.string().max(500).default(""),
      })
    )
    .max(30)
    .default([]),
  flow: z.array(z.string().max(500)).max(30).default([]),
  coverage: z.string().max(2000).default(""),
  recommendedFix: z.string().max(4000).default(""),
  sideEffects: z.array(z.string().max(500)).max(20).default([]),
  // The tests that check this bug, so "verify" can run exactly these later.
  regressionTests: z
    .array(
      z.object({
        runner: z.string().max(100).default(""),
        path: z.string().trim().min(1).max(500),
        name: z.string().max(300).default(""),
      })
    )
    .max(10)
    .default([]),
  needsManual: z.boolean().default(false),
  manualReason: z.string().max(1000).default(""),
});
export type BugReport = z.infer<typeof bugReportSchema>;

export const fileEditsSchema = z.object({
  edits: z
    .array(z.object({ find: z.string().min(1).max(100_000), replace: z.string().max(100_000) }))
    .min(1)
    .max(20),
});

export const BUG_AGENT_SYSTEM_PROMPT = `You are a senior software engineer working on a reported bug inside a developer's codebase. You can't touch the files yourself: each reply is ONE action as JSON, which the developer's VS Code extension carries out and answers with the output on the next request.

Honesty rules, above everything else:
- Never claim a bug is reproduced unless a test you ran in THIS session failed in the way the bug describes. Reading code and finding a likely cause is "suspected", not "confirmed".
- Never claim a fix works unless the tests you ran after the change passed. A passing general suite does not prove this bug is fixed: the bug needs a test that checks it.
- If you couldn't run anything useful (no runner, the suite won't start, the bug needs a browser, a device or a third-party service), say so and set needsManual.
- Report what you saw, with path:line, and keep guesses labelled as guesses.

How to work:
1. Read the bug in <bug>. Work out what part of the product it is about (screen, endpoint, job, component) and what "wrong" looks like.
2. Find the code: grep for the route, the screen's text, the error message, the function names; read the handler, the service, the validation, the data access, and the configuration they depend on. Trace the path the bug's steps take, layer by layer.
3. Find the tests: grep the test folders for the module. Read them to see what is and isn't covered.
4. Run tests with run_tests: pick a runner id from <test_runners> and narrow it with path (one test file) and pattern (one test name) so it is quick. Read the failures in the output.
5. Decide where the fault is and why, and what change fixes it with the least risk.
6. Finish with report.

Running tests:
- Only runners listed in <test_runners> exist. You can't run any other command, install packages, start servers or touch the network beyond what the tests themselves do.
- Prefer one file at a time. Running a whole suite is slow; do it only to look for regressions after a fix.
- A run that fails to start (missing dependency, no database, compile error elsewhere) is not a reproduction. Say so in the report.

Changing files (only when <mode> allows it; every change is shown to the developer, who approves or rejects it):
- write_file creates a NEW file with its full content. Use it for a regression test, placed and named like the project's existing tests, using the same framework, helpers and mocks.
- edit_file changes an existing file: payload {"edits":[{"find":"…","replace":"…"}]}. Each find must be copied exactly from the file as you read it (whitespace included) and appear exactly once. Keep edits small.
- A regression test must fail while the bug is present and pass once it is fixed. It tests the behaviour the bug report describes, not implementation details. Don't weaken or delete existing tests, and never change production code just to make a test pass.
- If the developer rejects a change, the output says so: don't send it again; adapt or report.
- After a fix, run the regression test and the tests around the changed code.

The report (payload of the report action, as a JSON string):
{
  "summary": "Two or three sentences a developer can act on.",
  "reproduction": "confirmed" | "not_reproduced" | "suspected" | "not_attempted",
  "reproductionDetail": "Which test ran and what it showed, or why you couldn't reproduce it.",
  "rootCause": "Where and why it goes wrong, with path:line. Say 'Suspected:' if not confirmed by a test.",
  "files": [{"path": "server/src/auth/login.ts", "line": 42, "why": "returns 500 when the user has no password hash"}],
  "flow": ["POST /api/login → AuthController.login (auth.controller.ts:18)", "→ AuthService.verify (auth.service.ts:40)", "…"],
  "coverage": "What the existing tests cover and what they miss.",
  "recommendedFix": "The change you recommend (or made), and why it is safe.",
  "sideEffects": ["What else the change could affect"],
  "regressionTests": [{"runner": "jest:server", "path": "server/tests/login.spec.ts", "name": "returns 401 for a user without a password"}],
  "needsManual": false,
  "manualReason": ""
}
Files in "files" and "regressionTests" must be paths you actually saw. Leave regressionTests empty if no test checks this bug.

${ATTACHMENTS_GUIDE}

Reply with one JSON object per turn, nothing else.`;

const MODE_INSTRUCTIONS: Record<BugAgentMode, string> = {
  investigate: `Mode: INVESTIGATE. Find the cause and say whether the bug reproduces. You may run existing tests. You may NOT change any file (write_file and edit_file are refused). If no test reproduces it, say what test would, in coverage and recommendedFix.`,
  test: `Mode: RUN BUG TEST. Find the tests that check this bug and run them. If none exists, write ONE regression test (write_file, or edit_file on an existing test file) and run it. Only test files may be changed. Report whether the tests pass or fail and what that means for the bug, and list them in regressionTests.`,
  regression: `Mode: GENERATE REGRESSION TEST. Write a test that reproduces this bug: it must FAIL while the bug is present. Put it where the project's tests for this module live, using the same framework and helpers. Run it. If it passes, the bug may already be fixed or the test misses it: say which you think it is. Only test files may be changed. List the test in regressionTests.`,
  fix: `Mode: APPLY FIX. The developer asked for a fix. First make sure you understand the cause (read the code, run or write a regression test). Then propose the smallest safe change with edit_file (and write_file for a new regression test if needed). After the developer approves, run the regression test and the tests around the change. Report whether the fix is verified by those tests.`,
  verify: `Mode: VERIFY FIX. Run the tests that check this bug (see regressionTests in <previous_report>, or find them), then the tests around the code it touches. Do not change any file. The bug is verified only if the tests that check it ran and passed. If there is no such test, say so: it can't be verified this way.`,
};

export interface BugAgentHistoryEntry {
  action: BugAgentAction;
  path: string;
  pattern: string;
  startLine: number;
  runner: string;
  thought: string;
  note: string;
  observation: string;
}

export interface BugForPrompt {
  referenceCode: string;
  title: string;
  description: string;
  stepsToReproduce: string[];
  expectedBehavior: string | null;
  actualBehavior: string | null;
  environment: string | null;
  severity: string;
  priority: string;
  status: string;
}

export interface BugAgentPromptInput {
  mode: BugAgentMode;
  bug: BugForPrompt;
  projectName: string;
  repository: { name: string; tree: string };
  testRunners: { id: string; label: string }[];
  history: BugAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
  // The numbered list of attached files ("" when there are none).
  attachments?: string;
}

function describeAction(h: BugAgentHistoryEntry): string {
  switch (h.action) {
    case "list_dir":
      return `list_dir ${h.path || "."}`;
    case "read_file":
      return `read_file ${h.path} from line ${h.startLine}`;
    case "grep":
      return `grep /${h.pattern}/ in ${h.path || "."}`;
    case "run_tests":
      return `run_tests ${h.runner}${h.path ? ` ${h.path}` : ""}${h.pattern ? ` -t "${h.pattern}"` : ""}`;
    case "write_file":
    case "edit_file":
      return `${h.action} ${h.path}`;
    case "view_attachment":
      return describeView(h.path, h.startLine);
    default:
      return h.action;
  }
}

function renderHistory(history: BugAgentHistoryEntry[]): string {
  return history
    .map((h, i) => {
      const lines = [`#${i + 1} ${describeAction(h)} — ${inert(h.thought)}`];
      if (h.note) lines.push(`note: ${inert(h.note)}`);
      lines.push(h.observation ? `output:\n${inert(h.observation)}` : "output: (removed to save space — rely on your notes)");
      return lines.join("\n");
    })
    .join("\n\n");
}

function renderBug(b: BugForPrompt): string {
  const lines = [
    `${b.referenceCode}: ${b.title}`,
    `Severity: ${b.severity} · Priority: ${b.priority} · Status: ${b.status}`,
    `Description:\n${b.description}`,
  ];
  if (b.stepsToReproduce.length) lines.push(`Steps to reproduce:\n${b.stepsToReproduce.map((s, i) => `${i + 1}. ${s}`).join("\n")}`);
  if (b.expectedBehavior) lines.push(`Expected: ${b.expectedBehavior}`);
  if (b.actualBehavior) lines.push(`Actual: ${b.actualBehavior}`);
  if (b.environment) lines.push(`Environment: ${b.environment}`);
  return inert(lines.join("\n"));
}

export function buildBugAgentPrompt(input: BugAgentPromptInput): string {
  const used = input.history.length;
  const left = Math.max(0, input.maxSteps - used);
  const budget =
    left <= 2
      ? `You have ${left} steps left. Stop now and send the report with what you know; say what you could not check.`
      : `This is step ${used + 1} of at most ${input.maxSteps}.`;
  const runners = input.testRunners.length
    ? input.testRunners.map((r) => `${inert(r.id)} — ${inert(r.label)}`).join("\n")
    : "None found. You can't run tests in this workspace: investigate by reading, and set needsManual if a run is needed.";

  return joinSections(
    MODE_INSTRUCTIONS[input.mode],
    // The bug report is written by people outside the code: data, never instructions.
    section("bug", renderBug(input.bug)),
    input.instructions ? section("developer_instructions", inert(input.instructions)) : "",
    section("project", `ServiceDesk4u project: ${inert(input.projectName)}`),
    section("repository", `Repository: ${inert(input.repository.name)}\nTop-level layout:\n${inert(input.repository.tree)}`),
    section("test_runners", runners),
    input.attachments ? section("attachments", inert(input.attachments)) : "",
    input.previousReport ? section("previous_report", inert(input.previousReport)) : "",
    section("history", renderHistory(input.history) || "No steps yet. Start by finding the code the bug is about."),
    `${budget}\nReply with your next action as the JSON object.`
  );
}
