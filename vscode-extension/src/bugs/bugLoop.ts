// src/bugs/bugLoop.ts
// Runs the bug agent on one bug: ask ServiceDesk4u for the next step, carry it
// out on this machine, repeat until the agent reports.
//
//   list_dir / read_file / grep  read-only, through RepoTools (no secrets,
//                                nothing outside the folder)
//   run_tests                    one of the detected runners (runners.ts)
//   write_file / edit_file       checked by safety.ts, then shown to the
//                                developer, and written only if approved
//   install_packages             "Set up tests" only: test tooling from the
//                                list in testTooling.ts, installed only if the
//                                developer approves the command
//   report                       the findings; the outcome is then worked out
//                                from what actually ran (outcome.ts)
//
// In setup mode the runners are looked for again after each install or
// change, so a runner the agent just set up can be used straight away.
//
// No VS Code imports, so it can be tested with fakes for the API, the test
// runner and the developer's approval.
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RepoTools, ToolError } from "../agent/tools";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import type { BugAgentHistoryEntry, BugAgentMode, BugAgentStepReply, BugItem, ServiceDesk4uClient } from "../api/servicedesk4uClient";
import { applyEdits, assertWritable, isPackageJson, MODE_WRITES, packageJsonEditProblem, SafetyError, type FileEdit } from "./safety";
import { describeRun, detectRunners, runTests, type TestRunner, type TestRunResult } from "./runners";
import { computeOutcome, type AgentReport, type FileChange, type Outcome, type PackageInstall, type RecordedRun } from "./outcome";
import { MAX_TEST_PACKAGES, testPackageProblem, type InstallResult } from "./testTooling";

const KEEP_FULL_OUTPUTS = 6;
const MAX_OUTPUT_CHARS = 12_000;
const MAX_REQUEST_CHARS = 850_000;
const STEP_RETRY_DELAYS_MS = [4_000, 12_000, 30_000];

export interface ProposedChange {
  path: string;
  kind: "create" | "edit";
  before: string; // "" for a new file
  after: string;
  // The file has uncommitted changes (true), none (false), or git can't tell (null).
  dirty: boolean | null;
  why: string; // the agent's thought for this step
}

export interface InstallRequest {
  folder: string; // repository-relative, "." for the root
  abs: string; // the folder with the package.json
  packages: string[];
  why: string; // the agent's thought for this step
}

export type BugAgentEvent =
  | { type: "start"; repository: string; runners: string[] }
  | { type: "step"; n: number; maxSteps: number; action: string; target: string; thought: string }
  | { type: "tests"; run: RecordedRun }
  | { type: "change"; change: FileChange }
  | { type: "install"; install: PackageInstall }
  | { type: "runners"; runners: string[] }
  | { type: "retry"; attempt: number; of: number; waitSeconds: number; message: string }
  | { type: "done"; outcome: Outcome["outcome"] };

export interface BugAgentOptions {
  client: Pick<ServiceDesk4uClient, "bugAgentStep">;
  root: string;
  bug: BugItem;
  mode: BugAgentMode;
  runners: TestRunner[];
  maxSteps: number;
  previousReport?: string;
  knownTests?: AgentReport["regressionTests"];
  instructions?: string;
  // Batch runs: no changes at all, even in a mode that allows test files.
  readOnly?: boolean;
  // No test is run in this run (none is offered to the agent). The outcome then
  // doesn't warn that the fix wasn't checked by a test.
  testsOff?: boolean;
  signal?: AbortSignal;
  onEvent?: (e: BugAgentEvent) => void;
  // Shows the change to the developer; true only if they approve it.
  approve: (change: ProposedChange) => Promise<boolean>;
  // "Set up tests": asks the developer, and installs only if they approve.
  // Leave it out and installs are refused.
  install?: (request: InstallRequest) => Promise<{ approved: boolean; result?: InstallResult }>;
  // Looks for the test runners again (setup mode). Defaults to detectRunners.
  redetect?: () => Promise<TestRunner[]>;
  // Overridable for tests.
  run?: (runner: TestRunner, path: string, pattern: string, signal?: AbortSignal) => Promise<TestRunResult>;
  isDirty?: (root: string, rel: string) => Promise<boolean | null>;
  testTimeoutMs?: number;
}

export interface BugRunResult extends Outcome {
  mode: BugAgentMode;
  report: AgentReport | null;
  runs: RecordedRun[];
  changes: FileChange[];
  installs: PackageInstall[];
  // The runners at the end (setup mode may have added one).
  runners: TestRunner[];
  steps: number;
  creditsCharged: number;
  filesRead: string[];
  durationMs: number;
  stoppedBecause?: string;
}

const cap = (text: string) =>
  text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… output cut at ${MAX_OUTPUT_CHARS} characters.` : text;

const compact = (history: BugAgentHistoryEntry[], keep: number) =>
  history.map((h, i) => (i < history.length - keep ? { ...h, observation: "" } : h));

function isTransient(e: unknown): boolean {
  if (!(e instanceof ServiceDesk4uApiError) || e.message === "Cancelled") return false;
  if (e.reason) return e.reason === "unreachable" || e.reason === "busy" || e.reason === "bad_output";
  return e.statusCode === 0 || e.statusCode === 503 || e.statusCode === 504;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

// Whether git shows uncommitted changes to the file. null: not a git
// repository, or git isn't installed.
export function gitDirty(root: string, rel: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    execFile("git", ["status", "--porcelain", "--", rel], { cwd: root, timeout: 15_000 }, (err, stdout) => {
      if (err) resolve(null);
      else resolve(stdout.trim().length > 0);
    });
  });
}

function targetOf(step: BugAgentStepReply["step"]): string {
  switch (step.action) {
    case "grep":
      return `/${step.pattern}/ in ${step.path || "."}`;
    case "read_file":
      return `${step.path}:${step.startLine}`;
    case "run_tests":
      return `${step.runner}${step.path ? ` ${step.path}` : ""}${step.pattern ? ` -t "${step.pattern}"` : ""}`;
    case "view_attachment":
      return `attachment ${step.path}`;
    case "install_packages": {
      let packages = "";
      try {
        packages = ((JSON.parse(step.payload) as { packages?: unknown }).packages as string[]).join(" ");
      } catch {
        /* shown without the list */
      }
      return `${packages} in ${step.path || "."}`.trim();
    }
    default:
      return step.path || "";
  }
}

export async function runBugAgent(opts: BugAgentOptions): Promise<BugRunResult> {
  const started = Date.now();
  const maxSteps = Math.min(60, Math.max(5, opts.maxSteps));
  const tools = await RepoTools.open(opts.root);
  const root = tools.root;
  const tree = await tools.overview();
  const run = opts.run ?? ((r: TestRunner, p: string, pat: string, signal?: AbortSignal) => runTests(root, r, p, pat, { signal, timeoutMs: opts.testTimeoutMs }));
  const isDirty = opts.isDirty ?? gitDirty;
  const redetect = opts.redetect ?? (() => detectRunners(root));
  let runners = opts.runners;
  const runnersById = new Map(runners.map((r) => [r.id, r]));
  opts.onEvent?.({ type: "start", repository: path.basename(root), runners: runners.map((r) => r.id) });

  const history: BugAgentHistoryEntry[] = [];
  const runs: RecordedRun[] = [];
  const changes: FileChange[] = [];
  const installs: PackageInstall[] = [];
  let report: AgentReport | null = null;
  let creditsCharged = 0;
  let stoppedBecause: string | undefined;
  let steps = 0;
  const cancelled = () => new ServiceDesk4uApiError("Cancelled", 0);

  const instructions = [
    opts.instructions?.trim() ?? "",
    opts.readOnly ? "This is part of a batch run over many bugs: don't change any file. If no test checks this bug, say so in the report." : "",
  ]
    .filter(Boolean)
    .join("\n");

  for (let n = 1; n <= maxSteps; n++) {
    if (opts.signal?.aborted) throw cancelled();
    let keep = KEEP_FULL_OUTPUTS;
    const bodyFor = (k: number) => ({
      bugId: opts.bug.id,
      mode: opts.mode,
      repository: { name: path.basename(root), tree },
      testRunners: runners.map((r) => ({ id: r.id, label: r.label })),
      history: compact(history, k),
      previousReport: (opts.previousReport ?? "").slice(0, 20_000),
      instructions,
      maxSteps,
    });
    let body = bodyFor(keep);
    while (JSON.stringify(body).length > MAX_REQUEST_CHARS && keep > 0) body = bodyFor(--keep);

    let reply: BugAgentStepReply | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        reply = await opts.client.bugAgentStep(body, opts.signal);
        break;
      } catch (e) {
        if (opts.signal?.aborted) throw cancelled();
        if (!isTransient(e) || attempt >= STEP_RETRY_DELAYS_MS.length) {
          stoppedBecause = e instanceof Error ? e.message : String(e);
          break;
        }
        const wait = STEP_RETRY_DELAYS_MS[attempt];
        opts.onEvent?.({ type: "retry", attempt: attempt + 1, of: STEP_RETRY_DELAYS_MS.length, waitSeconds: wait / 1000, message: e instanceof Error ? e.message : String(e) });
        await sleep(wait, opts.signal);
        if (opts.signal?.aborted) throw cancelled();
      }
    }
    if (!reply) break;
    steps = n;
    const { step } = reply;
    creditsCharged += reply.creditsCharged;
    opts.onEvent?.({ type: "step", n, maxSteps, action: step.action, target: targetOf(step), thought: step.thought });

    let observation = "";
    try {
      switch (step.action) {
        case "list_dir":
          observation = await tools.listDir(step.path);
          break;
        case "read_file":
          observation = await tools.readFile(step.path, step.startLine);
          break;
        case "grep":
          observation = await tools.grep(step.path, step.pattern);
          break;
        case "run_tests": {
          const runner = runnersById.get(step.runner);
          if (!runner) {
            observation = `Error: there is no runner "${step.runner}". Use one of: ${[...runnersById.keys()].join(", ") || "(none)"}.`;
            break;
          }
          const result = await run(runner, step.path, step.pattern, opts.signal);
          if (opts.signal?.aborted) throw cancelled();
          const recorded: RecordedRun = { ...result, step: n };
          runs.push(recorded);
          opts.onEvent?.({ type: "tests", run: recorded });
          observation = describeRun(result);
          break;
        }
        case "write_file":
        case "edit_file":
          observation = await proposeChange(step, n, reply.part);
          break;
        case "view_attachment":
          // Attachments live in ServiceDesk4u, not in this folder: the server
          // opens the file and shows it to the agent on the next request.
          observation = "";
          break;
        case "install_packages":
          observation = await proposeInstall(step, n, reply.part);
          break;
        case "report":
          if (reply.part?.ok) {
            report = reply.part.data as AgentReport;
          } else {
            observation = `Report refused — fix and send it again:\n${(reply.part?.problems ?? ["unknown problem"]).join("\n")}`;
          }
          break;
      }
    } catch (e) {
      if (e instanceof ToolError || e instanceof SafetyError) observation = `Error: ${e.message}`;
      else throw e;
    }
    if (report) break;

    history.push({
      action: step.action,
      path: step.path,
      pattern: step.pattern,
      startLine: step.startLine,
      runner: step.runner,
      thought: step.thought,
      note: step.note,
      observation: cap(observation),
    });
  }

  if (!report && !stoppedBecause) stoppedBecause = `Ran out of steps (${maxSteps}) before the report.`;
  const outcome = computeOutcome({ mode: opts.mode, runs, changes, installs, report, knownTests: opts.knownTests, testsOff: opts.testsOff });
  if (stoppedBecause) outcome.warnings.unshift(`Stopped early: ${stoppedBecause}`);
  opts.onEvent?.({ type: "done", outcome: outcome.outcome });
  return {
    mode: opts.mode,
    ...outcome,
    report,
    runs,
    changes,
    installs,
    runners,
    steps,
    creditsCharged,
    filesRead: [...tools.filesSent].sort(),
    durationMs: Date.now() - started,
    stoppedBecause,
  };

  // A write_file / edit_file step: refused, or shown to the developer and
  // written only if they approve. Returns what the agent is told.
  async function proposeChange(step: BugAgentStepReply["step"], n: number, part: BugAgentStepReply["part"]): Promise<string> {
    if (opts.readOnly) return "Refused: this run can't change files. Report what should change instead.";
    // The server checks the mode's rule too; its refusal goes back to the agent.
    if (part && !part.ok) return `Refused:\n${part.problems.join("\n")}`;
    const target = await assertWritable(root, step.path, opts.mode);
    const current = await fs.readFile(target.abs, "utf8").then(
      (t) => t,
      () => null
    );
    let after: string;
    let kind: "create" | "edit";
    const setup = MODE_WRITES[opts.mode] === "setup";
    if (step.action === "write_file") {
      if (current !== null) return `Refused: ${target.rel} already exists. Use edit_file to change it.`;
      if (!step.payload) return "Refused: the new file's content is empty.";
      if (setup && isPackageJson(target.rel)) return "Refused: a new package.json can't be created here. Set up the runner in the package the code already belongs to.";
      after = step.payload;
      kind = "create";
    } else {
      if (current === null) return `Refused: ${target.rel} doesn't exist. Use write_file to create it.`;
      let edits: FileEdit[];
      try {
        edits = (JSON.parse(step.payload) as { edits: FileEdit[] }).edits;
        if (!Array.isArray(edits) || !edits.length) throw new Error();
      } catch {
        return 'Refused: payload must be {"edits":[{"find":"…","replace":"…"}]}.';
      }
      const applied = applyEdits(current, edits);
      if (!applied.ok) return `Refused:\n${applied.problems.join("\n")}`;
      after = applied.text;
      kind = "edit";
      if (setup && isPackageJson(target.rel)) {
        const problem = packageJsonEditProblem(current, after);
        if (problem) return `Refused: ${problem}`;
      }
    }

    const dirty = current === null ? false : await isDirty(root, target.rel);
    const approved = opts.signal?.aborted
      ? false
      : await opts.approve({ path: target.rel, kind, before: current ?? "", after, dirty, why: step.thought });
    if (opts.signal?.aborted) throw cancelled();
    const change: FileChange = { path: target.rel, kind, applied: false, step: n };
    if (approved) {
      // Re-read: never write over something that changed while the developer was deciding.
      const now = await fs.readFile(target.abs, "utf8").then(
        (t) => t,
        () => null
      );
      if (now !== current) {
        changes.push(change);
        opts.onEvent?.({ type: "change", change });
        return `Not applied: ${target.rel} changed on disk while the developer was reviewing. Read it again.`;
      }
      await fs.mkdir(path.dirname(target.abs), { recursive: true });
      await fs.writeFile(target.abs, after, "utf8");
      change.applied = true;
    }
    changes.push(change);
    opts.onEvent?.({ type: "change", change });
    if (!approved) return `The developer rejected this change to ${target.rel}. Don't send it again: adapt your approach, or report.`;
    const done = `The developer approved the change: ${target.rel} was ${kind === "create" ? "created" : "updated"}.`;
    // A new config file or test script can make a runner appear.
    return setup ? `${done}\n${await refreshRunners()}` : done;
  }

  // An install_packages step ("Set up tests"): refused, or shown to the
  // developer and run only if they approve. Returns what the agent is told.
  async function proposeInstall(step: BugAgentStepReply["step"], n: number, part: BugAgentStepReply["part"]): Promise<string> {
    if (opts.readOnly) return "Refused: this run can't install anything.";
    if (part && !part.ok) return `Refused:\n${part.problems.join("\n")}`;
    if (MODE_WRITES[opts.mode] !== "setup") return "Refused: packages can only be installed in Set up tests mode.";
    if (!opts.install) return "Refused: installing packages isn't available here. Say in the report what should be installed.";
    let packages: string[];
    try {
      const list = (JSON.parse(step.payload) as { packages?: unknown }).packages;
      if (!Array.isArray(list) || !list.length) throw new Error();
      packages = list.map((p) => String(p).trim());
    } catch {
      return 'Refused: payload must be {"packages":["vitest@^3","jsdom"]}.';
    }
    if (packages.length > MAX_TEST_PACKAGES) return `Refused: at most ${MAX_TEST_PACKAGES} packages at once.`;
    const problems = packages.map(testPackageProblem).filter((p): p is string => Boolean(p));
    if (problems.length) return `Refused:\n${problems.join("\n")}`;

    // The folder's package.json gets the packages, so it must be one the agent may change.
    const folder = step.path.trim().replace(/\\/g, "/").replace(/\/+$/, "") || ".";
    const pkg = await assertWritable(root, folder === "." ? "package.json" : `${folder}/package.json`, opts.mode);
    const exists = await fs.access(pkg.abs).then(() => true, () => false);
    if (!exists) return `Refused: there's no package.json in ${folder}. Install into the folder of the package the code belongs to.`;
    const rel = path.posix.dirname(pkg.rel);

    const answer = opts.signal?.aborted ? { approved: false } : await opts.install({ folder: rel, abs: path.dirname(pkg.abs), packages, why: step.thought });
    if (opts.signal?.aborted) throw cancelled();
    const result = answer.approved ? answer.result : undefined;
    const record: PackageInstall = { folder: rel, packages, command: result?.command ?? "", applied: Boolean(result?.ok), step: n };
    installs.push(record);
    opts.onEvent?.({ type: "install", install: record });
    if (!answer.approved) return `The developer declined installing ${packages.join(", ")} in ${rel}. Don't ask again: say in the report what would be needed.`;
    if (!result?.ok) {
      return [`The install didn't work: ${result?.error ?? "unknown error"}`, result?.command ? `Command: ${result.command}` : "", result?.outputTail ? `Output (end):\n${result.outputTail.slice(-3000)}` : ""]
        .filter(Boolean)
        .join("\n");
    }
    return `Installed in ${rel} as dev dependencies: ${packages.join(", ")} (${result.command}).\n${await refreshRunners()}`;
  }

  // Looks for the runners again (setup mode), and says what there is now.
  async function refreshRunners(): Promise<string> {
    const found = await redetect().catch(() => null);
    if (!found) return "Couldn't look for the test runners again.";
    const before = new Set(runnersById.keys());
    runners = found;
    runnersById.clear();
    for (const r of found) runnersById.set(r.id, r);
    opts.onEvent?.({ type: "runners", runners: found.map((r) => r.id) });
    const added = found.filter((r) => !before.has(r.id)).map((r) => r.id);
    return `Test runners now: ${found.map((r) => `${r.id} (${r.label})`).join("; ") || "none"}.${added.length ? ` New: ${added.join(", ")}.` : ""}`;
  }
}
