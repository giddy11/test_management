// src/bugs/safety.ts
// The rules for what the bug agent may run and change on the developer's
// machine. They live here, in code, not in the prompt:
//   - a test run is one of the runners found in the workspace, with a path
//     inside the repository and a test-name filter. Never a command from the
//     bug report or the model, and never through a shell.
//   - a file change is inside the repository, never a secret, a dependency
//     folder or .git, and in most modes only a test file ("Set up tests" may
//     also add test config files and test scripts). Every change is shown to
//     the developer, who approves or rejects it.
//   - edits are exact: each "find" must appear once in the file, so a change
//     never lands somewhere the model didn't read.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isSecretFile } from "../agent/tools";
import type { BugAgentMode } from "../api/servicedesk4uClient";

// Same rule as the server (server/modules/bugAgent/domain/testPaths.ts).
const TEST_DIR = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|testing)\//i;
const TEST_FILE = [
  /\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /_test\.(py|go|rb|exs?)$/i,
  /_spec\.rb$/i,
  /Tests?\.(cs|java|kt|swift|php)$/i,
];

export function isTestPath(p: string): boolean {
  const n = p.replace(/\\/g, "/");
  return TEST_DIR.test(n) || TEST_FILE.some((re) => re.test(n));
}

// Test runner config and setup files, which "Set up tests" may also write
// (same rule as the server's isTestSetupPath). Never the app's own config
// (vite.config.*, tsconfig*.json, babel config).
const TEST_SETUP_FILE = [
  /^(vitest|jest)\.(config|setup)\.[cm]?[jt]s$/i,
  /^setupTests\.[cm]?[jt]sx?$/i,
  /^tests?[-.]setup\.[cm]?[jt]sx?$/i,
  /^conftest\.py$/i,
  /^pytest\.ini$/i,
];

export function isPackageJson(p: string): boolean {
  return path.posix.basename(p.replace(/\\/g, "/")).toLowerCase() === "package.json";
}

export function isTestSetupPath(p: string): boolean {
  const name = path.posix.basename(p.replace(/\\/g, "/"));
  return isTestPath(p) || isPackageJson(p) || TEST_SETUP_FILE.some((re) => re.test(name));
}

// What each mode may change (mirrors MODE_WRITES on the server).
export const MODE_WRITES: Record<BugAgentMode, "none" | "tests" | "setup" | "any"> = {
  investigate: "none",
  test: "tests",
  regression: "tests",
  fix: "any",
  verify: "none",
  setup: "setup",
};

// A script "Set up tests" may add or change in package.json: a plain test
// runner command, nothing chained or substituted.
const TEST_SCRIPT = /^(?:vitest|jest)(?:\s[^&|;<>$`\r\n]*)?$|^node\s[^&|;<>$`\r\n]*--test\b[^&|;<>$`\r\n]*$/;

// Setup mode's package.json edits may only add or change test scripts:
// every other key stays exactly as it was (the packages themselves go in
// through install_packages), and no script is removed. null when fine.
export function packageJsonEditProblem(before: string, after: string): string | null {
  let a: Record<string, unknown>;
  let b: Record<string, unknown>;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch {
    return "package.json wouldn't be valid JSON after this edit.";
  }
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b)) return "package.json must stay a JSON object.";
  const { scripts: sa = {}, ...restA } = a as { scripts?: Record<string, unknown> };
  const { scripts: sb = {}, ...restB } = b as { scripts?: Record<string, unknown> };
  if (JSON.stringify(restA) !== JSON.stringify(restB)) return 'Only package.json\'s "scripts" can be edited here; the packages are added with install_packages.';
  if (typeof sb !== "object" || sb === null || Array.isArray(sb)) return '"scripts" must stay an object.';
  for (const key of Object.keys(sa)) {
    if (!(key in sb)) return `The "${key}" script can't be removed.`;
  }
  for (const [key, value] of Object.entries(sb)) {
    if ((sa as Record<string, unknown>)[key] === value) continue;
    if (typeof value !== "string" || !TEST_SCRIPT.test(value.trim())) {
      return `The "${key}" script must be a plain test command (e.g. "vitest run", "jest" or "node --test …"), with no &&, |, ; or $.`;
    }
  }
  return null;
}

// Folders a change may never touch.
const NO_WRITE_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", "vendor", "bin", "obj", ".venv", "venv", "target", ".ssh", ".aws", ".vscode"]);

export class SafetyError extends Error {}

// A repository-relative path, checked to stay inside the root. Returns the
// absolute path and the normalised relative one ("a/b.ts").
export function insideRoot(root: string, rel: string): { abs: string; rel: string } {
  const clean = (rel || "").replace(/\\/g, "/").trim();
  if (!clean) throw new SafetyError("Give a path relative to the repository root.");
  if (path.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) throw new SafetyError("Use a path relative to the repository root.");
  if (clean.startsWith("-")) throw new SafetyError("A path can't start with '-'.");
  const abs = path.resolve(root, clean);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new SafetyError("That path is outside the repository.");
  return { abs, rel: path.relative(root, abs).split(path.sep).join("/") };
}

// May the agent change this file in this mode? Throws with the reason if not.
export async function assertWritable(root: string, rel: string, mode: BugAgentMode): Promise<{ abs: string; rel: string }> {
  const writes = MODE_WRITES[mode];
  if (writes === "none") throw new SafetyError(`Files can't be changed in ${mode} mode.`);
  const target = insideRoot(root, rel);
  const parts = target.rel.split("/");
  if (parts.some((p) => NO_WRITE_DIRS.has(p))) throw new SafetyError(`${target.rel} is in a folder that can't be changed (${parts.find((p) => NO_WRITE_DIRS.has(p))}).`);
  if (isSecretFile(path.basename(target.abs))) throw new SafetyError(`${target.rel} may hold secrets and can't be changed.`);
  if (writes === "tests" && !isTestPath(target.rel)) {
    throw new SafetyError(`${target.rel} isn't a test file. In ${mode} mode only test files can be changed.`);
  }
  if (writes === "setup" && !isTestSetupPath(target.rel)) {
    throw new SafetyError(
      `${target.rel} can't be changed in setup mode: only tests, test config/setup files (vitest.config.ts, jest.config.js, src/setupTests.ts) and package.json's scripts.`
    );
  }
  // A symlink pointing out of the repository would escape the check above.
  const real = await fs.realpath(path.dirname(target.abs)).catch(() => null);
  if (real && real !== root && !real.startsWith(root + path.sep)) throw new SafetyError("That path is outside the repository.");
  return target;
}

// May any agent change this file? The rules every mode shares (inside the
// folder, never a secret, .git, a dependency or build folder, or a symlink out);
// the AI chat uses them as they are.
export function assertChangeable(root: string, rel: string): Promise<{ abs: string; rel: string }> {
  return assertWritable(root, rel, "fix");
}

// A test-name filter goes to the runner as one argument (no shell), so the
// only risk is it being read as an option.
export function checkTestFilter(pattern: string): string {
  const p = (pattern || "").trim();
  if (!p) return "";
  if (p.startsWith("-")) throw new SafetyError("A test-name filter can't start with '-'.");
  if (p.length > 200) throw new SafetyError("The test-name filter is too long.");
  if (/[\r\n\0]/.test(p)) throw new SafetyError("The test-name filter can't contain line breaks.");
  return p;
}

export interface FileEdit {
  find: string;
  replace: string;
}

// Applies exact find/replace edits. Each find must appear exactly once (after
// matching the file's line endings). Returns the new text, or the problems.
export function applyEdits(text: string, edits: FileEdit[]): { ok: true; text: string } | { ok: false; problems: string[] } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const problems: string[] = [];
  let out = text;
  edits.forEach((e, i) => {
    const find = e.find.replace(/\r?\n/g, eol);
    const replace = e.replace.replace(/\r?\n/g, eol);
    const first = out.indexOf(find);
    if (!find || first < 0) {
      problems.push(`edit ${i + 1}: the text to find isn't in the file. Copy it exactly from read_file (without the line numbers).`);
      return;
    }
    if (out.indexOf(find, first + 1) >= 0) {
      problems.push(`edit ${i + 1}: the text to find appears more than once. Include more surrounding lines so it is unique.`);
      return;
    }
    out = out.slice(0, first) + replace + out.slice(first + find.length);
  });
  if (problems.length) return { ok: false, problems };
  if (out === text) return { ok: false, problems: ["The edits don't change anything."] };
  return { ok: true, text: out };
}
