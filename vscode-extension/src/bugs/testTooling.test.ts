// What "Set up tests" may install, and with which package manager.
// No network: nothing is installed here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { installArgs, packageManagerFor, runInstall, testPackageProblem } from "./testTooling";

test("only test tooling, from the registry, with a plain version", () => {
  for (const ok of ["vitest", "vitest@^3", "jsdom@26.1.0", "@testing-library/react", "@testing-library/jest-dom@6", "@vitest/coverage-v8@3.2.0", "jest@latest", "ts-jest@29.2.0-beta.1"]) {
    assert.equal(testPackageProblem(ok), null, ok);
  }
  for (const bad of ["left-pad", "express", "@testing-library/", "vitest@git+https://example.com/x.git", "jest@file:../x", "--save", "vitest@^3 && rm -rf /", "vitest@>=1", "@evil/vitest", "VITEST"]) {
    assert.notEqual(testPackageProblem(bad), null, bad);
  }
});

test("the package manager comes from the nearest lockfile, npm when there is none", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-pm-")));
  await mkdir(path.join(root, "client"), { recursive: true });
  assert.equal(await packageManagerFor(path.join(root, "client"), root), "npm");
  await writeFile(path.join(root, "pnpm-lock.yaml"), "");
  assert.equal(await packageManagerFor(path.join(root, "client"), root), "pnpm");
  await writeFile(path.join(root, "client", "yarn.lock"), "");
  assert.equal(await packageManagerFor(path.join(root, "client"), root), "yarn");
});

test("installs are dev dependencies with install scripts off where possible", () => {
  assert.deepEqual(installArgs("npm", ["vitest"]), { cmd: "npm", args: ["install", "--save-dev", "--ignore-scripts", "--no-audit", "--no-fund", "vitest"] });
  assert.deepEqual(installArgs("pnpm", ["vitest"]).args.slice(0, 3), ["add", "--save-dev", "--ignore-scripts"]);
  assert.deepEqual(installArgs("yarn-berry", ["vitest"]).args, ["add", "--dev", "vitest"]);
});

test("runInstall refuses anything off the list before starting a process", async () => {
  const r = await runInstall(os.tmpdir(), "npm", ["vitest", "express"]);
  assert.equal(r.ok, false);
  assert.match(r.error ?? "", /express/);
  assert.equal(r.exitCode, null);
});
