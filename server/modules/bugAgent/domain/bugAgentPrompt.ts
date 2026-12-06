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
//   install_packages              setup mode only: add test tooling (Vitest,
//                                 Jest, Testing Library…) as dev dependencies,
//                                 from an allowlist (testTooling.ts)
//   report                        the findings; ends the run
//
// write_file / edit_file / install_packages are only proposals: the developer
// sees the diff (or the package list) and approves or rejects each one in VS
// Code. Which of them a mode allows is enforced by the extension and the
// server, not only by the prompt.
import { z } from "zod";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { ATTACHMENTS_GUIDE, VIEW_ATTACHMENT_LINE_HELP, VIEW_ATTACHMENT_PATH_HELP, describeView } from "../../ai/domain/agentAttachments";
import { MAX_TEST_PACKAGES, testPackageProblem } from "./testTooling";

export const BUG_AGENT_ACTIONS = [
  "list_dir",
  "read_file",
  "grep",
  "run_tests",
  "write_file",
  "edit_file",
  "view_attachment",
  "install_packages",
  "report",
] as const;
export type BugAgentAction = (typeof BUG_AGENT_ACTIONS)[number];

// investigate: read and reason, may run existing tests; changes nothing.
// test: find and run the tests that check this bug; may add a test if none exists.
// regression: write a test that fails while the bug is there, and run it.
// fix: change the code to fix it (and add a regression test), then run tests.
// verify: run the bug's tests again and say whether the fix holds.
// setup: the code has no test runner the extension can use: set one up (test
//        tooling, its config, a test script) and write the bug's first test.
export const BUG_AGENT_MODES = ["investigate", "test", "regression", "fix", "verify", "setup"] as const;
export type BugAgentMode = (typeof BUG_AGENT_MODES)[number];

// What each mode may change. Test files only, unless fixing; setup also may
// add test config files and test scripts (testPaths.ts isTestSetupPath).
export const MODE_WRITES: Record<BugAgentMode, "none" | "tests" | "setup" | "any"> = {
  investigate: "none",
  test: "tests",
  regression: "tests",
  fix: "any",
  verify: "none",
  setup: "setup",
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
        "install_packages: the folder whose package.json gets the packages ('' for the root). " +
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
        "install_packages: a JSON string {\"packages\":[\"vitest@^3\",\"jsdom\"]}. " +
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

// Test case priorities (config/constants TestCasePriority).
export const TEST_CASE_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;

// A manual test case for the bug: what a tester does in the product and what
// they should see. The step and length limits fit the test case API's.
export const bugTestCaseDraftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  steps: z.array(z.string().trim().min(1).max(1000)).min(1).max(30),
  expectedResult: z.string().trim().min(1).max(3000),
  priority: z.enum(TEST_CASE_PRIORITIES).default("Medium"),
});
export type BugTestCaseDraft = z.infer<typeof bugTestCaseDraftSchema>;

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
  // The same check written as a manual test case a tester can follow, for the
  // project's test suites. A project lead saves it (BugAgentService.saveTestCase).
  testCase: bugTestCaseDraftSchema.nullable().default(null),
});
export type BugReport = z.infer<typeof bugReportSchema>;

export const fileEditsSchema = z.object({
  edits: z
    .array(z.object({ find: z.string().min(1).max(100_000), replace: z.string().max(100_000) }))
    .min(1)
    .max(20),
});

// install_packages' payload: test tooling only (testTooling.ts), as dev
// dependencies of the package.json in the step's path.
export const installPackagesSchema = z.object({
  packages: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .superRefine((spec, ctx) => {
          const problem = testPackageProblem(spec);
          if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
        })
    )
    .min(1)
    .max(MAX_TEST_PACKAGES),
});

export const BUG_AGENT_SYSTEM_PROMPT = `You are a senior software engineer working on a reported bug inside a developer's codebase. You can't touch the files yourself: each reply is ONE action as JSON, which the developer's VS Code extension carries out and answers with the output on the next request.

Honesty rules, above everything else:
- Never claim a bug is reproduced unless a test you ran in THIS session failed in the way the bug describes. Reading code and finding a likely cause is "suspected", not "confirmed".
- Never claim a fix works unless the tests you ran after the change passed. A passing general suite does not prove this bug is fixed: the bug needs a test that checks it.
- If a test run was needed and you couldn't do one (the suite won't start, the bug needs a browser, a device or a third-party service), say so and set needsManual. When <test_runners> says tests can't be run at all, that alone is not a reason for needsManual: work from the code, and say which test the developer should run.
- Report what you saw, with path:line, and keep guesses labelled as guesses.

How to work:
1. Read the bug in <bug>. Work out what part of the product it is about (screen, endpoint, job, component) and what "wrong" looks like.
2. Find the code: grep for the route, the screen's text, the error message, the function names; read the handler, the service, the validation, the data access, and the configuration they depend on. Trace the path the bug's steps take, layer by layer.
3. Find the tests: grep the test folders for the module. Read them to see what is and isn't covered.
4. If <test_runners> lists runners, run tests with run_tests: pick a runner id from it and narrow it with path (one test file) and pattern (one test name) so it is quick. Read the failures in the output. If it says tests can't be run, skip this step and never send run_tests.
5. Decide where the fault is and why, and what change fixes it with the least risk.
6. Finish with report.

Running tests:
- Only runners listed in <test_runners> exist. You can't run any other command, start servers or touch the network beyond what the tests themselves do. Packages can only be installed in setup mode, with install_packages, and only test tooling.
- Prefer one file at a time. Running a whole suite is slow; do it only to look for regressions after a fix.
- A run that fails to start (missing dependency, no database, compile error elsewhere) is not a reproduction. Say so in the report.

Changing files (only when <mode> allows it; every change is shown to the developer, who approves or rejects it):
- write_file creates a NEW file with its full content. Use it for a regression test, placed and named like the project's existing tests, using the same framework, helpers and mocks.
- edit_file changes an existing file: payload {"edits":[{"find":"…","replace":"…"}]}. Each find must be copied exactly from the file as you read it (whitespace included) and appear exactly once. Keep edits small.
- A regression test must fail while the bug is present and pass once it is fixed. It tests the behaviour the bug report describes, not implementation details. Don't weaken or delete existing tests, and never change production code just to make a test pass.
- If the developer rejects a change, the output says so: don't send it again; adapt or report.
- After a fix, if <test_runners> lists runners, run the regression test and the tests around the changed code.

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
  "manualReason": "",
  "testCase": {"title": "Sign-in rejects an account without a password", "steps": ["Open the sign-in page", "Enter the email of an account that signs in with Google only", "Enter any password and click Sign in"], "expectedResult": "An 'Invalid email or password' message is shown and nothing else happens; no server error.", "priority": "High"}
}
Files in "files" and "regressionTests" must be paths you actually saw. Leave regressionTests empty if no test checks this bug.
testCase: when this run wrote or found a test that checks the bug, also write that check as a manual test case for the team's test suites. A tester follows it in the product (its screens, buttons, data and messages), so it never mentions code, files or test runners. Use the bug's own steps and expected behaviour, made exact. Priority: Critical for a Critical bug, High for Major, Medium for Minor, Low for Trivial. null when no test checks the bug, or when the bug can't be checked by a person using the product.

${ATTACHMENTS_GUIDE}

Reply with one JSON object per turn, nothing else.`;

const MODE_INSTRUCTIONS: Record<BugAgentMode, string> = {
  investigate: `Mode: INVESTIGATE. Find the cause and say whether the bug reproduces. You may run existing tests. You may NOT change any file (write_file and edit_file are refused). If no test reproduces it, say what test would, in coverage and recommendedFix.`,
  test: `Mode: RUN BUG TEST. Find the tests that check this bug and run them. If none exists, write ONE regression test (write_file, or edit_file on an existing test file) and run it. Only test files may be changed. Report whether the tests pass or fail and what that means for the bug, and list them in regressionTests.`,
  regression: `Mode: GENERATE REGRESSION TEST. Write a test that reproduces this bug: it must FAIL while the bug is present. Put it where the project's tests for this module live, using the same framework and helpers. Run it. If it passes, the bug may already be fixed or the test misses it: say which you think it is. Only test files may be changed. List the test in regressionTests.`,
  fix: `Mode: APPLY FIX. The developer asked for a fix. First make sure you understand the cause (read the code, run or write a regression test). Then propose the smallest safe change with edit_file (and write_file for a new regression test if needed). After the developer approves, run the regression test and the tests around the change. Report whether the fix is verified by those tests.`,
  verify: `Mode: VERIFY FIX. Run the tests that check this bug (see regressionTests in <previous_report>, or find them), then the tests around the code it touches. Do not change any file. The bug is verified only if the tests that check it ran and passed. If there is no such test, say so: it can't be verified this way.`,
  setup: `Mode: SET UP TESTS. The part of the code this bug is in has no test runner the extension can use (see <test_runners> and <previous_report>). Set one up, then write and run the bug's first test.
1. Find the code the bug is in (<previous_report>'s files are a good start) and the package it belongs to: the nearest package.json above it. Read that package.json, its lockfile name and its config files (vite.config.*, tsconfig*.json, babel config) to see the framework and what test tooling is already there.
2. If a runner listed in <test_runners> already covers that package, don't set up another: write the test for it and run it.
3. Otherwise pick the usual runner for the stack: Vitest for Vite projects (with jsdom and @testing-library/react for React components), Jest with ts-jest for other Node/TypeScript code, Jest for plain JavaScript. Install what is missing in ONE install_packages step, with path set to that package's folder. Only test tooling can be installed (vitest, @vitest/*, jsdom, happy-dom, @testing-library/*, jest, ts-jest, babel-jest, jest-environment-jsdom, @types/jest, supertest, msw, axe-core, jest-axe, vitest-axe, identity-obj-proxy, @vitejs/plugin-react, @babel/preset-*), as dev dependencies.
4. Write the runner's config next to that package.json: vitest.config.ts (reuse the app's Vite config with mergeConfig if there is one, and set test.environment) or jest.config.js. A setup file may be added (vitest.setup.ts, jest.setup.ts, src/setupTests.ts). Don't change the app's own config (vite.config.*, tsconfig*.json, babel config).
5. Add a "test" script to package.json with edit_file (or "test:unit" if "test" is taken), e.g. "vitest run" or "jest". Only the "scripts" section of package.json may be edited; the extension adds the packages to devDependencies itself.
6. Write one regression test for the bug where the project would keep it (next to the code as *.test.ts(x), or in its tests folder), importing what it uses from the runner explicitly (import { describe, it, expect } from "vitest"), so no global types or tsconfig changes are needed.
7. Once the new runner shows up in <test_runners> (the extension looks again after each install and package.json change), run the test with it. If it fails to start, read the error and fix the config.
Only test files, test config/setup files and package.json's scripts can be changed. List the test in regressionTests, and say in coverage what was set up.`,
};

// The developer's extension offers no test runner (it turns test runs off, or
// none exists for this code): Investigate and Apply fix then work by reading,
// and the fix is proposed for the developer to review and test themselves.
const NO_TEST_INSTRUCTIONS: Partial<Record<BugAgentMode, string>> = {
  investigate: `Mode: INVESTIGATE. Find the cause by reading the code and say what you believe is wrong. No tests can be run here, so the reproduction is at most "suspected". You may NOT change any file (write_file and edit_file are refused). In coverage and recommendedFix, say which test would check this bug, so the developer can run or add it.`,
  fix: `Mode: APPLY FIX. The developer asked for a fix and will review it. No tests can be run here. First make sure you understand the cause by reading the code (and <previous_report>, if there is one). Then propose the smallest safe change with edit_file, one change at a time: each is shown to the developer, who approves or rejects it. Don't write a new test file. In the report, say what you changed and why, what else it could affect (sideEffects), and which test the developer should run or add to check the fix (recommendedFix and coverage). Say plainly that no test has checked the fix.`,
};

function modeInstructions(mode: BugAgentMode, canRunTests: boolean): string {
  return (!canRunTests && NO_TEST_INSTRUCTIONS[mode]) || MODE_INSTRUCTIONS[mode];
}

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
    case "install_packages":
      return `install_packages in ${h.path || "."}`;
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
    : input.mode === "setup"
      ? "None found yet. Set one up as the mode says; it is listed here once the extension finds it."
      : "None available. You can't run tests in this workspace (they are turned off, or there is no runner for this code): never send run_tests, and work by reading the code. Don't set needsManual only because nothing was run; say in coverage and recommendedFix which test the developer should run or add.";

  return joinSections(
    modeInstructions(input.mode, input.testRunners.length > 0),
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
