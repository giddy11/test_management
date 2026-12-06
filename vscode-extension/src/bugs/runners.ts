// src/bugs/runners.ts
// Finds the test runners in a workspace and runs them for the bug agent.
//
// The agent never supplies a command. It picks a runner found here by id, and
// may narrow it to one path in the repository and one test-name filter. The
// command line is built here, run WITHOUT a shell (arguments go to the program
// as they are), with a time limit, and can be cancelled.
//
// Results are read from the runner's own report where it has one (Jest and
// Vitest JSON, pytest and Node's test runner JUnit XML, go test -json), and
// from its summary lines otherwise (.NET, Cargo).
import { spawn, execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { checkTestFilter, insideRoot, SafetyError } from "./safety";

export type RunnerKind = "jest" | "vitest" | "node" | "pytest" | "go" | "dotnet" | "cargo";

export interface TestRunner {
  id: string; // "jest:server"
  kind: RunnerKind;
  label: string; // shown to the agent and the developer
  cwd: string; // absolute
  cwdRel: string; // "server", or "." for the root
  bin?: string; // the runner's JS entry (Jest, Vitest), when installed
  // Node's test runner: the node flags and file patterns from the script.
  node?: NodeTestScript;
}

export interface NodeTestScript {
  script: string; // the package.json script it came from, e.g. "test:unit"
  flags: string[]; // e.g. ["--experimental-strip-types"]
  targets: string[]; // e.g. ["src/**/*.test.ts"]; [] = Node's defaults
}

export interface TestFailure {
  name: string;
  message: string;
  file: string | null; // repository-relative, when known
  line: number | null;
}

export interface TestRunResult {
  runner: string;
  command: string; // for display
  path: string; // repository-relative, "" for the whole suite
  pattern: string;
  started: boolean;
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  executed: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  failures: TestFailure[];
  outputTail: string;
  error?: string; // couldn't run, or ran nothing usable
}

const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", "vendor", "bin", "obj", ".venv", "venv", "target", "__pycache__"]);
const MAX_OUTPUT = 2 * 1024 * 1024;
const MAX_FAILURES = 25;

const exists = (p: string) => fs.access(p).then(() => true, () => false);
const readText = (p: string) => fs.readFile(p, "utf8").catch(() => "");

// The folder and the two levels under it: where projects usually keep their
// package.json / pyproject.toml / go.mod (a monorepo's server/, client/ …).
async function candidateDirs(root: string): Promise<string[]> {
  const out = [root];
  const walk = async (dir: string, depth: number) => {
    if (depth > 2 || out.length > 60) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory() || SKIP.has(e.name) || e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      out.push(full);
      await walk(full, depth + 1);
    }
  };
  await walk(root, 1);
  return out;
}

// node_modules/<rel>, looked for in `dir` and its parents up to the root (hoisting).
async function findInstalled(dir: string, root: string, rel: string): Promise<string | undefined> {
  for (let d = dir; ; d = path.dirname(d)) {
    const p = path.join(d, "node_modules", rel);
    if (await exists(p)) return p;
    if (d === root || path.dirname(d) === d) return undefined;
  }
}

// Node's own test runner, from a package.json script that is exactly one
// `node … --test …` command with no shell syntax, e.g.
//   node --experimental-strip-types --test "src/**/*.test.ts"
// Its node flags are kept only if they're on a short list (type stripping,
// loaders, warnings, test options); anything else and it isn't used.
const NODE_VALUE_FLAGS = new Set(["--import", "--require", "-r", "--loader", "--experimental-loader", "--conditions", "-C", "--disable-warning"]);
const NODE_FLAG =
  /^(?:--experimental-[\w-]+|--no-experimental-[\w-]+|--no-warnings|--disable-warning=[\w-]+|--enable-source-maps|--conditions=[\w-]+|--(?:import|require|loader|experimental-loader)=[@\w./:-]+|--test-(?:concurrency|timeout|isolation|force-exit|only|skip-pattern)(?:=[\w.-]+)?)$/;
const NODE_VALUE = /^[@\w./:-]+$/;
const NODE_TARGET = /^[\w./*{},@-]+$/;

export function parseNodeTestScript(script: string): { flags: string[]; targets: string[] } | null {
  if (/[&|;<>$`\r\n]/.test(script)) return null;
  const words = [...script.trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  if (words[0] !== "node") return null;
  const flags: string[] = [];
  const targets: string[] = [];
  let test = false;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === "--test") {
      test = true;
    } else if (w === "--test-reporter" || w === "--test-reporter-destination") {
      i++; // ours replace them
    } else if (/^--test-reporter(?:-destination)?=/.test(w) || /^--watch/.test(w)) {
      // dropped: ours replace them, and a run never watches
    } else if (NODE_VALUE_FLAGS.has(w)) {
      const v = words[++i];
      if (!v || !NODE_VALUE.test(v)) return null;
      flags.push(w, v);
    } else if (w.startsWith("-")) {
      if (!NODE_FLAG.test(w)) return null;
      flags.push(w);
    } else {
      // A script file before --test isn't the test runner; a pattern must stay in the folder.
      if (!test || !NODE_TARGET.test(w) || w.startsWith("/") || w.split("/").includes("..")) return null;
      targets.push(w);
    }
  }
  return test ? { flags, targets } : null;
}

// A folder to run with Node's test runner, as file patterns: the script's own
// file pattern (e.g. *.test.ts) under that folder.
function nodeFolderPatterns(dirRel: string, targets: string[]): string[] {
  const tails = [...new Set(targets.map((t) => t.slice(t.lastIndexOf("/") + 1)).filter((t) => t.includes("*")))];
  const dir = dirRel === "." || dirRel === "" ? "" : `${dirRel.replace(/\/$/, "")}/`;
  return (tails.length ? tails : ["*.test.{js,mjs,cjs,ts,mts,cts}"]).map((t) => `${dir}**/${t}`);
}

export async function detectRunners(root: string): Promise<TestRunner[]> {
  const runners: TestRunner[] = [];
  for (const dir of await candidateDirs(root)) {
    const rel = path.relative(root, dir).split(path.sep).join("/") || ".";
    const where = rel === "." ? "the repository root" : `${rel}/`;
    const id = (kind: string) => `${kind}:${rel === "." ? "root" : rel}`;

    const pkgText = await readText(path.join(dir, "package.json"));
    if (pkgText) {
      let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> } = {};
      try {
        pkg = JSON.parse(pkgText);
      } catch {
        /* not JSON: skip */
      }
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      const testScript = pkg.scripts?.test ?? "";
      if (deps.jest || /\bjest\b/.test(testScript)) {
        const bin = await findInstalled(dir, root, "jest/bin/jest.js");
        runners.push({ id: id("jest"), kind: "jest", cwd: dir, cwdRel: rel, bin, label: `Jest in ${where}${bin ? "" : " (not installed: run npm install)"}` });
      }
      if (deps.vitest || /\bvitest\b/.test(testScript)) {
        const bin = await findInstalled(dir, root, "vitest/vitest.mjs");
        runners.push({ id: id("vitest"), kind: "vitest", cwd: dir, cwdRel: rel, bin, label: `Vitest in ${where}${bin ? "" : " (not installed: run npm install)"}` });
      }
      // "test" first, then the other test* scripts (test:unit, test:node …).
      const scriptNames = Object.keys(pkg.scripts ?? {})
        .filter((k) => /^test\b/.test(k))
        .sort((x, y) => (x === "test" ? -1 : y === "test" ? 1 : x.localeCompare(y)));
      for (const name of scriptNames) {
        const spec = parseNodeTestScript(String(pkg.scripts?.[name] ?? ""));
        if (!spec) continue;
        runners.push({ id: id("node"), kind: "node", cwd: dir, cwdRel: rel, node: { script: name, ...spec }, label: `Node's test runner (the "${name}" script) in ${where}` });
        break;
      }
    }

    const pyproject = await readText(path.join(dir, "pyproject.toml"));
    const setupCfg = await readText(path.join(dir, "setup.cfg"));
    if ((await exists(path.join(dir, "pytest.ini"))) || (await exists(path.join(dir, "conftest.py"))) || /\[tool\.pytest/.test(pyproject) || /\[tool:pytest\]/.test(setupCfg)) {
      runners.push({ id: id("pytest"), kind: "pytest", cwd: dir, cwdRel: rel, label: `pytest in ${where}` });
    }
    if (await exists(path.join(dir, "go.mod"))) {
      runners.push({ id: id("go"), kind: "go", cwd: dir, cwdRel: rel, label: `go test in ${where}` });
    }
    if (await exists(path.join(dir, "Cargo.toml"))) {
      runners.push({ id: id("cargo"), kind: "cargo", cwd: dir, cwdRel: rel, label: `cargo test in ${where}` });
    }
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    if (names.some((n) => n.endsWith(".sln"))) {
      runners.push({ id: id("dotnet"), kind: "dotnet", cwd: dir, cwdRel: rel, label: `dotnet test in ${where}` });
    } else {
      for (const n of names.filter((n) => n.endsWith(".csproj"))) {
        if (/Microsoft\.NET\.Test\.Sdk|xunit|nunit|MSTest/i.test(await readText(path.join(dir, n)))) {
          runners.push({ id: id("dotnet"), kind: "dotnet", cwd: dir, cwdRel: rel, label: `dotnet test in ${where}` });
          break;
        }
      }
    }
  }
  return runners;
}

interface Command {
  cmd: string;
  args: string[];
  reportFile?: string;
}

// The command line for one run. `target` is relative to the runner's folder.
export function buildCommand(runner: TestRunner, target: { rel: string; isFile: boolean } | null, pattern: string, reportFile: string): Command {
  const python = process.platform === "win32" ? "python" : "python3";
  switch (runner.kind) {
    case "jest": {
      if (!runner.bin) throw new SafetyError("Jest isn't installed in this folder (run npm install).");
      const args = [runner.bin, "--ci", "--watchAll=false", "--json", `--outputFile=${reportFile}`, "--testLocationInResults"];
      if (target) args.push(...(target.isFile ? ["--runTestsByPath", target.rel] : [target.rel]));
      if (pattern) args.push("-t", pattern);
      return { cmd: "node", args, reportFile };
    }
    case "vitest": {
      if (!runner.bin) throw new SafetyError("Vitest isn't installed in this folder (run npm install).");
      const args = [runner.bin, "run"];
      if (target) args.push(target.rel);
      if (pattern) args.push("-t", pattern);
      args.push("--reporter=json", `--outputFile=${reportFile}`);
      return { cmd: "node", args, reportFile };
    }
    case "node": {
      const spec = runner.node ?? { script: "", flags: [], targets: [] };
      // Two reports: a readable one for the output, JUnit XML for the results.
      const args = [...spec.flags, "--test", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=junit", `--test-reporter-destination=${reportFile}`];
      if (pattern) args.push(`--test-name-pattern=${pattern}`);
      if (target) args.push(...(target.isFile ? [target.rel] : nodeFolderPatterns(target.rel, spec.targets)));
      else args.push(...spec.targets);
      return { cmd: "node", args, reportFile };
    }
    case "pytest": {
      const args = ["-m", "pytest", "-q", "-p", "no:cacheprovider", `--junitxml=${reportFile}`];
      if (target) args.push(target.rel);
      if (pattern) args.push("-k", pattern);
      return { cmd: python, args, reportFile };
    }
    case "go": {
      const dir = target ? (target.isFile ? path.posix.dirname(target.rel) : target.rel) : "";
      const args = ["test", "-json", dir && dir !== "." ? `./${dir}/...` : "./..."];
      if (pattern) args.push("-run", pattern);
      return { cmd: "go", args };
    }
    case "dotnet": {
      const args = ["test", "--nologo"];
      if (target) args.push(target.rel);
      if (pattern) args.push("--filter", /[=~!]/.test(pattern) ? pattern : `FullyQualifiedName~${pattern}`);
      return { cmd: "dotnet", args };
    }
    case "cargo": {
      const args = ["test"];
      if (pattern) args.push(pattern);
      return { cmd: "cargo", args };
    }
  }
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => undefined);
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
  }
}

export interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  onOutput?: (text: string) => void;
}

// Runs one runner on one path / test name. Never throws: a run that can't
// start or fails comes back as a result with `error` set.
export async function runTests(root: string, runner: TestRunner, rawPath: string, rawPattern: string, opts: RunOptions = {}): Promise<TestRunResult> {
  const started = Date.now();
  const base: TestRunResult = {
    runner: runner.id,
    command: "",
    path: "",
    pattern: "",
    started: false,
    exitCode: null,
    timedOut: false,
    cancelled: false,
    executed: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    durationMs: 0,
    failures: [],
    outputTail: "",
  };

  let command: Command;
  try {
    const pattern = checkTestFilter(rawPattern);
    let target: { rel: string; isFile: boolean } | null = null;
    let repoRel = "";
    if (rawPath.trim()) {
      const inside = insideRoot(root, rawPath);
      const stat = await fs.stat(inside.abs).catch(() => null);
      if (!stat) throw new SafetyError(`Not found: ${inside.rel}`);
      const fromRunner = path.relative(runner.cwd, inside.abs);
      if (fromRunner.startsWith("..") || path.isAbsolute(fromRunner)) {
        throw new SafetyError(`${inside.rel} isn't under ${runner.cwdRel}/. Use the runner for that folder.`);
      }
      repoRel = inside.rel;
      target = { rel: fromRunner.split(path.sep).join("/") || ".", isFile: stat.isFile() };
    }
    base.path = repoRel;
    base.pattern = pattern;
    const reportFile = path.join(os.tmpdir(), `servicedesk4u-${randomBytes(6).toString("hex")}.${runner.kind === "pytest" || runner.kind === "node" ? "xml" : "json"}`);
    command = buildCommand(runner, target, pattern, reportFile);
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e), durationMs: Date.now() - started };
  }

  const shown = [command.cmd, ...command.args.map((a) => (a === runner.bin ? path.relative(runner.cwd, a).split(path.sep).join("/") : a))]
    .map((a) => (/\s/.test(a) ? `"${a}"` : a))
    .join(" ");
  base.command = `${shown}  (in ${runner.cwdRel})`;

  // A clean environment for the tests: no colour codes, CI mode (no watch),
  // and nothing inherited that makes Electron apps run as plain Node.
  const env: NodeJS.ProcessEnv = { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" };
  delete env.ELECTRON_RUN_AS_NODE;

  const output = await new Promise<{ code: number | null; text: string; started: boolean; timedOut: boolean; cancelled: boolean; error?: string }>((resolve) => {
    let text = "";
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const child = spawn(command.cmd, command.args, {
      cwd: runner.cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32", // own process group, so the whole tree can be stopped
    });
    const take = (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      opts.onOutput?.(s);
      text += s;
      if (text.length > MAX_OUTPUT) text = text.slice(-MAX_OUTPUT);
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, opts.timeoutMs ?? 300_000);
    const onAbort = () => {
      cancelled = true;
      killTree(child.pid);
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const finish = (r: { code: number | null; started: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ ...r, text, timedOut, cancelled });
    };
    child.on("error", (err: NodeJS.ErrnoException) =>
      finish({
        code: null,
        started: false,
        error: err.code === "ENOENT" ? `Couldn't start "${command.cmd}": it isn't installed or isn't on PATH.` : err.message,
      })
    );
    child.on("close", (code) => finish({ code, started: true }));
  });

  const result: TestRunResult = {
    ...base,
    started: output.started,
    exitCode: output.code,
    timedOut: output.timedOut,
    cancelled: output.cancelled,
    durationMs: Date.now() - started,
    outputTail: output.text.slice(-6000),
    error: output.error,
  };

  if (output.started) {
    const report = command.reportFile ? await readText(command.reportFile) : "";
    const parsed = parseResults(runner.kind, report, output.text, root, runner.cwd);
    Object.assign(result, parsed);
    if (output.timedOut) result.error = `Stopped after ${Math.round((opts.timeoutMs ?? 300_000) / 1000)} seconds.`;
    else if (output.cancelled) result.error = "Cancelled.";
    else if (result.executed === 0 && output.code !== 0) result.error = `The tests didn't run (exit code ${output.code}). See the output.`;
  }
  if (command.reportFile) await fs.rm(command.reportFile, { force: true }).catch(() => undefined);
  return result;
}

// ── parsing ──────────────────────────────────────────────────────────────────

type Counts = Pick<TestRunResult, "executed" | "passed" | "failed" | "skipped" | "failures">;

function toRepoPath(file: string | null | undefined, root: string, cwd: string): string | null {
  if (!file) return null;
  const abs = path.isAbsolute(file) ? file : path.resolve(cwd, file);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join("/");
}

// The first stack frame that points into the given file (or any file in the repository).
function frameIn(message: string, file: string | null, root: string, cwd: string): { file: string | null; line: number | null } {
  const frames = [...message.matchAll(/\(?((?:[a-zA-Z]:)?[^\s():]+\.[a-zA-Z]+):(\d+)(?::\d+)?\)?/g)];
  const inFile = file ? frames.find((f) => toRepoPath(f[1], root, cwd) === file) : undefined;
  const any = inFile ?? frames.find((f) => toRepoPath(f[1], root, cwd) && !/node_modules/.test(f[1]));
  return any ? { file: toRepoPath(any[1], root, cwd), line: Number(any[2]) } : { file, line: null };
}

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …` : s);

export function parseResults(kind: RunnerKind, report: string, output: string, root: string, cwd: string): Counts {
  switch (kind) {
    case "jest":
    case "vitest":
      return parseJestJson(report, output, root, cwd);
    case "node":
      return parseNodeJunit(report, output, root, cwd);
    case "pytest":
      return parseJunit(report, output, root, cwd);
    case "go":
      return parseGoJson(output);
    case "dotnet":
      return parseDotnet(output, root, cwd);
    case "cargo":
      return parseCargo(output, root, cwd);
  }
}

interface JestReport {
  numPassedTests?: number;
  numFailedTests?: number;
  numPendingTests?: number;
  numTodoTests?: number;
  testResults?: {
    name: string;
    status?: string;
    message?: string;
    assertionResults?: { fullName?: string; title?: string; status: string; failureMessages?: string[]; location?: { line: number } | null }[];
  }[];
}

export function parseJestJson(report: string, output: string, root: string, cwd: string): Counts {
  let json: JestReport | null = null;
  try {
    json = report ? (JSON.parse(report) as JestReport) : null;
  } catch {
    json = null;
  }
  if (!json) return { executed: 0, passed: 0, failed: 0, skipped: 0, failures: summaryFailures(output) };
  const failures: TestFailure[] = [];
  let suiteFailures = 0;
  for (const suite of json.testResults ?? []) {
    const file = toRepoPath(suite.name, root, cwd);
    const assertions = suite.assertionResults ?? [];
    // A file that failed to run at all (syntax error, missing module).
    if (suite.status === "failed" && !assertions.some((a) => a.status === "failed") && suite.message) {
      suiteFailures++;
      const msg = stripAnsi(suite.message);
      failures.push({ name: `${file ?? suite.name} (couldn't run)`, message: cap(msg, 4000), ...frameIn(msg, file, root, cwd) });
    }
    for (const a of assertions) {
      if (a.status !== "failed") continue;
      const msg = stripAnsi((a.failureMessages ?? []).join("\n"));
      const where = a.location?.line ? { file, line: a.location.line } : frameIn(msg, file, root, cwd);
      failures.push({ name: a.fullName || a.title || "test", message: cap(msg, 4000), ...where });
    }
  }
  const passed = json.numPassedTests ?? 0;
  const failed = (json.numFailedTests ?? 0) + suiteFailures;
  return {
    executed: passed + failed,
    passed,
    failed,
    skipped: (json.numPendingTests ?? 0) + (json.numTodoTests ?? 0),
    failures: failures.slice(0, MAX_FAILURES),
  };
}

const xmlDecode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? xmlDecode(m[1]) : "";
};

export function parseJunit(report: string, output: string, root: string, cwd: string): Counts {
  if (!report) {
    const n = (re: RegExp) => Number(re.exec(output)?.[1] ?? 0);
    const passed = n(/(\d+) passed/);
    const failed = n(/(\d+) failed/) + n(/(\d+) errors?\b/);
    return { executed: passed + failed, passed, failed, skipped: n(/(\d+) skipped/), failures: summaryFailures(output) };
  }
  let total = 0;
  let failed = 0;
  let skipped = 0;
  const failures: TestFailure[] = [];
  for (const m of report.matchAll(/<testsuite\b([^>]*)>/g)) {
    total += Number(attr(m[1], "tests") || 0);
    failed += Number(attr(m[1], "failures") || 0) + Number(attr(m[1], "errors") || 0);
    skipped += Number(attr(m[1], "skipped") || 0);
  }
  for (const m of report.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[2] ?? "";
    const f = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
    if (!f) continue;
    const file = toRepoPath(attr(m[1], "file") || null, root, cwd);
    const line = Number(attr(m[1], "line")) || null;
    const message = cap(xmlDecode(`${attr(f[2], "message")}\n${f[3] ?? ""}`).trim(), 4000);
    failures.push({ name: [attr(m[1], "classname"), attr(m[1], "name")].filter(Boolean).join("::"), message, file, line: line ? line + 1 : null });
  }
  return { executed: total - skipped, passed: total - skipped - failed, failed, skipped, failures: failures.slice(0, MAX_FAILURES) };
}

// Node's test runner. Its JUnit report and its spec output both end with the
// totals ("<!-- pass 3 -->", "ℹ pass 3"); the failures come from the report.
export function parseNodeJunit(report: string, output: string, root: string, cwd: string): Counts {
  const text = stripAnsi(output);
  const total = (name: string): number | null => {
    const m = new RegExp(`<!--\\s*${name} (\\d+)\\s*-->`).exec(report) ?? new RegExp(`^\\s*(?:ℹ|#) ${name} (\\d+)`, "m").exec(text);
    return m ? Number(m[1]) : null;
  };
  const failures: TestFailure[] = [];
  for (const m of report.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const f = /<failure\b([^>]*?)(?:\/>|>([\s\S]*?)<\/failure>)/.exec(m[2] ?? "");
    if (!f) continue;
    const message = cap(xmlDecode(`${attr(f[1], "message")}\n${f[2] ?? ""}`).trim(), 4000);
    const file = toRepoPath(attr(m[1], "file") || null, root, cwd);
    const suite = attr(m[1], "classname");
    failures.push({ name: [suite === "test" ? "" : suite, attr(m[1], "name")].filter(Boolean).join(" › ") || "test", message, ...frameIn(message, file, root, cwd) });
  }
  const passed = total("pass") ?? 0;
  const failed = (total("fail") ?? failures.length) + (total("cancelled") ?? 0);
  const skipped = (total("skipped") ?? 0) + (total("todo") ?? 0);
  return {
    executed: passed + failed,
    passed,
    failed,
    skipped,
    failures: failures.length ? failures.slice(0, MAX_FAILURES) : failed ? summaryFailures(output) : [],
  };
}

export function parseGoJson(output: string): Counts {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const logs = new Map<string, string>();
  const failures: TestFailure[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let ev: { Action?: string; Test?: string; Package?: string; Output?: string };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!ev.Test) continue;
    const key = `${ev.Package}/${ev.Test}`;
    if (ev.Action === "output") logs.set(key, (logs.get(key) ?? "") + (ev.Output ?? ""));
    else if (ev.Action === "pass") passed++;
    else if (ev.Action === "skip") skipped++;
    else if (ev.Action === "fail") {
      failed++;
      const log = logs.get(key) ?? "";
      const at = /([\w./-]+_test\.go):(\d+)/.exec(log);
      failures.push({ name: `${ev.Package} ${ev.Test}`, message: cap(log.trim(), 4000), file: at ? at[1] : null, line: at ? Number(at[2]) : null });
    }
  }
  return { executed: passed + failed, passed, failed, skipped, failures: failures.slice(0, MAX_FAILURES) };
}

export function parseDotnet(output: string, root: string, cwd: string): Counts {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const m of output.matchAll(/(?:Passed|Failed)!\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+)/g)) {
    failed += Number(m[1]);
    passed += Number(m[2]);
    skipped += Number(m[3]);
  }
  const failures: TestFailure[] = [];
  for (const m of output.matchAll(/^\s*Failed (\S+) \[[^\]]*\]\s*\r?\n([\s\S]*?)(?=^\s*(?:Failed|Passed) \S+ \[|^\s*(?:Failed|Passed)!|$(?![\s\S]))/gm)) {
    const at = /in (.+):line (\d+)/.exec(m[2]);
    failures.push({ name: m[1], message: cap(m[2].trim(), 4000), file: at ? toRepoPath(at[1].trim(), root, cwd) : null, line: at ? Number(at[2]) : null });
  }
  return { executed: passed + failed, passed, failed, skipped, failures: failures.slice(0, MAX_FAILURES) };
}

export function parseCargo(output: string, root: string, cwd: string): Counts {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const m of output.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g)) {
    passed += Number(m[1]);
    failed += Number(m[2]);
    skipped += Number(m[3]);
  }
  const failures: TestFailure[] = [];
  for (const m of output.matchAll(/---- (\S+) stdout ----\r?\n([\s\S]*?)(?=\r?\n---- |\r?\nfailures:|$(?![\s\S]))/g)) {
    const at = /panicked at ([^:\s]+):(\d+)/.exec(m[2]);
    failures.push({ name: m[1], message: cap(m[2].trim(), 4000), file: at ? toRepoPath(at[1], root, cwd) : null, line: at ? Number(at[2]) : null });
  }
  return { executed: passed + failed, passed, failed, skipped, failures: failures.slice(0, MAX_FAILURES) };
}

// No report to read: the lines of the output that look like failures.
function summaryFailures(output: string): TestFailure[] {
  const lines = stripAnsi(output)
    .split(/\r?\n/)
    .filter((l) => /\b(FAIL|Error|error|failed)\b/.test(l))
    .slice(0, 5);
  return lines.length ? [{ name: "Output", message: cap(lines.join("\n"), 2000), file: null, line: null }] : [];
}

// What the agent is told about a run: the command, the counts, the failures
// with where they happened, and the end of the output.
export function describeRun(r: TestRunResult): string {
  const lines = [`Ran ${r.runner}${r.path ? ` on ${r.path}` : " (whole suite)"}${r.pattern ? ` -t "${r.pattern}"` : ""} in ${(r.durationMs / 1000).toFixed(1)}s`];
  if (r.command) lines.push(`Command: ${r.command}`);
  if (!r.started) {
    lines.push(`Didn't run: ${r.error ?? "unknown error"}`);
    return lines.join("\n");
  }
  lines.push(`Result: ${r.executed} tests ran: ${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped. Exit code ${r.exitCode ?? "none"}.`);
  if (r.error) lines.push(`Problem: ${r.error}`);
  if (r.failures.length) {
    lines.push("Failures:");
    r.failures.slice(0, 8).forEach((f, i) => {
      lines.push(`${i + 1}. ${f.name}${f.file ? ` — ${f.file}${f.line ? `:${f.line}` : ""}` : ""}`);
      lines.push(`   ${cap(f.message, 1500).replace(/\n/g, "\n   ")}`);
    });
  }
  if (r.outputTail && (r.error || r.failures.length === 0)) lines.push(`Output (end):\n${r.outputTail.slice(-3000)}`);
  return lines.join("\n");
}
