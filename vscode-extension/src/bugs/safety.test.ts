// Run with: npm test (node --test through tsx). No network, no VS Code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { applyEdits, assertWritable, checkTestFilter, insideRoot, isTestPath, SafetyError } from "./safety";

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
