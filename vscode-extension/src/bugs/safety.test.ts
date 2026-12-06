// Run with: npm test (node --test through tsx). No network, no VS Code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { applyEdits, assertWritable, checkTestFilter, insideRoot, isTestPath, isTestSetupPath, packageJsonEditProblem, SafetyError } from "./safety";

test("isTestPath knows the usual test files and folders", () => {
  for (const p of ["server/tests/login.spec.ts", "src/__tests__/x.ts", "a/b.test.tsx", "test_login.py", "pkg/login_test.go", "LoginTests.cs", "client/cypress/e2e/a.cy.ts"]) {
    assert.equal(isTestPath(p), true, p);
  }
  for (const p of ["server/src/login.ts", "README.md", "src/testing-utils.ts", "contest.py"]) {
    assert.equal(isTestPath(p), false, p);
  }
});

test("insideRoot refuses paths that leave the repository", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-safety-")));
  assert.equal(insideRoot(root, "a/b.ts").rel, "a/b.ts");
  assert.equal(insideRoot(root, "a\\b.ts").rel, "a/b.ts");
  for (const bad of ["../x.ts", "/etc/passwd", "C:/Windows/x", "-rf", ""]) {
    assert.throws(() => insideRoot(root, bad), SafetyError, bad);
  }
});

test("checkTestFilter refuses options and line breaks", () => {
  assert.equal(checkTestFilter("  returns 401  "), "returns 401");
  assert.equal(checkTestFilter(""), "");
  assert.throws(() => checkTestFilter("--watch"), SafetyError);
  assert.throws(() => checkTestFilter("a\nb"), SafetyError);
  assert.throws(() => checkTestFilter("x".repeat(201)), SafetyError);
});

test("assertWritable follows the mode's rule", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-safety-")));
  await mkdir(path.join(root, "src"), { recursive: true });
  await assert.rejects(assertWritable(root, "src/a.test.ts", "investigate"), /can't be changed in investigate/);
  await assert.rejects(assertWritable(root, "src/a.test.ts", "verify"), SafetyError);
  await assert.rejects(assertWritable(root, "src/login.ts", "test"), /isn't a test file/);
  await assert.rejects(assertWritable(root, "src/login.ts", "regression"), /isn't a test file/);
  assert.equal((await assertWritable(root, "src/a.test.ts", "regression")).rel, "src/a.test.ts");
  assert.equal((await assertWritable(root, "src/login.ts", "fix")).rel, "src/login.ts");
  await assert.rejects(assertWritable(root, ".env", "fix"), /secrets/);
  await assert.rejects(assertWritable(root, "node_modules/x/index.js", "fix"), /can't be changed/);
  await assert.rejects(assertWritable(root, ".git/config", "fix"), /can't be changed/);
});

test("applyEdits needs each find to appear exactly once, and keeps CRLF", () => {
  const crlf = "a\r\nb\r\nc\r\n";
  const ok = applyEdits(crlf, [{ find: "b\nc", replace: "B\nC" }]);
  assert.deepEqual(ok, { ok: true, text: "a\r\nB\r\nC\r\n" });

  const missing = applyEdits("abc", [{ find: "zzz", replace: "y" }]);
  assert.equal(missing.ok, false);
  const twice = applyEdits("x x", [{ find: "x", replace: "y" }]);
  assert.equal(twice.ok, false);
  assert.match((twice as { problems: string[] }).problems[0], /more than once/);
  const same = applyEdits("abc", [{ find: "b", replace: "b" }]);
  assert.equal(same.ok, false);
});

test("a file can be written in a new folder only inside the repository", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-safety-")));
  await writeFile(path.join(root, "a.ts"), "");
  assert.equal((await assertWritable(root, "new/dir/a.spec.ts", "test")).rel, "new/dir/a.spec.ts");
});

test("setup mode may change tests, test config files and package.json, not the app's own config", async () => {
  for (const p of ["client/vitest.config.ts", "jest.config.js", "client/src/setupTests.ts", "vitest.setup.ts", "client/package.json", "client/src/Login.test.tsx", "conftest.py"]) {
    assert.equal(isTestSetupPath(p), true, p);
  }
  for (const p of ["client/vite.config.ts", "tsconfig.json", "babel.config.js", "client/src/Login.tsx", ".eslintrc.js"]) {
    assert.equal(isTestSetupPath(p), false, p);
  }
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-setup-")));
  assert.equal((await assertWritable(root, "client/vitest.config.ts", "setup")).rel, "client/vitest.config.ts");
  await assert.rejects(assertWritable(root, "client/vite.config.ts", "setup"), SafetyError);
  await assert.rejects(assertWritable(root, "client/vitest.config.ts", "regression"), SafetyError);
});

test("setup's package.json edits may only add or change test scripts", () => {
  const before = JSON.stringify({ name: "app", scripts: { build: "vite build", test: 'echo "no tests" && exit 1' }, devDependencies: { vite: "^6" } }, null, 2);
  const withScripts = (scripts: Record<string, string>) => JSON.stringify({ name: "app", scripts, devDependencies: { vite: "^6" } }, null, 2);
  assert.equal(packageJsonEditProblem(before, withScripts({ build: "vite build", test: "vitest run" })), null);
  assert.equal(packageJsonEditProblem(before, withScripts({ build: "vite build", test: 'echo "no tests" && exit 1', "test:unit": "node --test src" })), null);
  assert.match(packageJsonEditProblem(before, withScripts({ build: "vite build", test: "vitest run && curl x" })) ?? "", /plain test command/);
  assert.match(packageJsonEditProblem(before, withScripts({ build: "rm -rf / ; vite build", test: "vitest run" })) ?? "", /plain test command/);
  assert.match(packageJsonEditProblem(before, withScripts({ test: "vitest run" })) ?? "", /can't be removed/);
  assert.match(packageJsonEditProblem(before, JSON.stringify({ name: "app", scripts: { build: "vite build", test: "vitest run" }, devDependencies: { vite: "^6", evil: "1" } })) ?? "", /Only package.json's "scripts"/);
  assert.match(packageJsonEditProblem(before, "{ not json") ?? "", /valid JSON/);
});
