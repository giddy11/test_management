// src/bugs/testTooling.ts
// "Set up tests": what the bug agent may install (test runners and the
// libraries tests use, as dev dependencies) and how. Same list as the server
// (server/modules/bugAgent/domain/testTooling.ts); both check, and the
// developer approves the exact command before anything runs.
//
// The install runs the package manager the folder already uses (from its
// lockfile), with lifecycle scripts off where the manager allows it, so
// neither the new packages nor the project's own install hooks run anything.
import { spawn, execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";

export const MAX_TEST_PACKAGES = 12;

const ALLOWED_NAMES = new Set([
  "vitest",
  "jsdom",
  "happy-dom",
  "jest",
  "ts-jest",
  "babel-jest",
  "jest-environment-jsdom",
  "@jest/globals",
  "@types/jest",
  "jest-axe",
  "@types/jest-axe",
  "vitest-axe",
  "axe-core",
  "supertest",
  "@types/supertest",
  "msw",
  "identity-obj-proxy",
  "@vitejs/plugin-react",
  "@babel/preset-env",
  "@babel/preset-react",
  "@babel/preset-typescript",
]);
const ALLOWED_SCOPES = ["@vitest/", "@testing-library/"];

const SPEC = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/;
const VERSION = /^(?:[\^~]?\d+(?:\.\d+){0,2}(?:-[\w.]+)?|latest)$/;

export function isTestPackageName(name: string): boolean {
  return ALLOWED_NAMES.has(name) || ALLOWED_SCOPES.some((scope) => name.startsWith(scope) && name.length > scope.length);
}

// Why a package spec can't be installed, or null when it can.
export function testPackageProblem(spec: string): string | null {
  const m = SPEC.exec(spec);
  if (!m) return `${spec}: give a package name, optionally with @version (e.g. vitest@^3)`;
  const [, name, version] = m;
  if (!isTestPackageName(name)) return `${name} isn't test tooling this agent may install.`;
  if (version !== undefined && !VERSION.test(version)) return `${spec}: the version must be a plain version or range like 3, ^3.2 or 29.7.0`;
  return null;
}

export type PackageManager = "npm" | "pnpm" | "yarn" | "yarn-berry" | "bun";

const exists = (p: string) => fs.access(p).then(() => true, () => false);

// The package manager from the nearest lockfile, from `dir` up to the root
// (a workspace keeps one lockfile at the top). npm when there is none.
export async function packageManagerFor(dir: string, root: string): Promise<PackageManager> {
  for (let d = dir; ; d = path.dirname(d)) {
    if (await exists(path.join(d, "pnpm-lock.yaml"))) return "pnpm";
    if (await exists(path.join(d, "yarn.lock"))) return (await exists(path.join(d, ".yarnrc.yml"))) ? "yarn-berry" : "yarn";
    if ((await exists(path.join(d, "bun.lockb"))) || (await exists(path.join(d, "bun.lock")))) return "bun";
    if (await exists(path.join(d, "package-lock.json"))) return "npm";
    if (d === root || path.dirname(d) === d) return "npm";
  }
}

export function installArgs(pm: PackageManager, packages: string[]): { cmd: string; args: string[] } {
  switch (pm) {
    case "pnpm":
      return { cmd: "pnpm", args: ["add", "--save-dev", "--ignore-scripts", ...packages] };
    case "yarn":
      return { cmd: "yarn", args: ["add", "--dev", "--ignore-scripts", ...packages] };
    case "yarn-berry":
      // Yarn 2+ has no --ignore-scripts on add; it only runs scripts of
      // packages that declare them, which none on the list need.
      return { cmd: "yarn", args: ["add", "--dev", ...packages] };
    case "bun":
      // Bun doesn't run dependencies' scripts unless they're trusted.
      return { cmd: "bun", args: ["add", "--dev", ...packages] };
    default:
      return { cmd: "npm", args: ["install", "--save-dev", "--ignore-scripts", "--no-audit", "--no-fund", ...packages] };
  }
}

export interface InstallResult {
  ok: boolean;
  command: string;
  exitCode: number | null;
  cancelled: boolean;
  timedOut: boolean;
  outputTail: string;
  error?: string;
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => undefined);
  else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

// Runs the install in `dir`. The package managers are .cmd scripts on
// Windows, which Node only starts through a shell, so this goes through one;
// every package was checked against the list above (letters, digits, @ / . -
// _ ^ ~ only) and is quoted as well, so nothing in it reaches the shell as
// syntax. Never throws.
export async function runInstall(
  dir: string,
  pm: PackageManager,
  packages: string[],
  opts: { signal?: AbortSignal; timeoutMs?: number; onOutput?: (text: string) => void } = {}
): Promise<InstallResult> {
  const problems = packages.map(testPackageProblem).filter((p): p is string => Boolean(p));
  const { cmd, args } = installArgs(pm, packages);
  const command = [cmd, ...args].join(" ");
  if (!packages.length || problems.length) {
    return { ok: false, command, exitCode: null, cancelled: false, timedOut: false, outputTail: "", error: problems.join("\n") || "No packages given." };
  }
  const line = [cmd, ...args.map((a) => `"${a}"`)].join(" ");
  const env: NodeJS.ProcessEnv = { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" };
  delete env.ELECTRON_RUN_AS_NODE;

  return new Promise<InstallResult>((resolve) => {
    let text = "";
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const child = spawn(line, { cwd: dir, env, shell: true, windowsHide: true, detached: process.platform !== "win32" });
    const take = (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      opts.onOutput?.(s);
      text = (text + s).slice(-200_000);
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, opts.timeoutMs ?? 600_000);
    const onAbort = () => {
      cancelled = true;
      killTree(child.pid);
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const finish = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      const ok = exitCode === 0 && !timedOut && !cancelled;
      resolve({
        ok,
        command,
        exitCode,
        cancelled,
        timedOut,
        outputTail: text.slice(-4000),
        error: error ?? (timedOut ? "Stopped: the install took too long." : cancelled ? "Cancelled." : ok ? undefined : `${cmd} exited with code ${exitCode}.`),
      });
    };
    child.on("error", (err) => finish(null, err.message));
    child.on("close", (code) => finish(code));
  });
}
