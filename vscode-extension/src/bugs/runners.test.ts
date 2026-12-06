// Runs a fake Jest (a small script in a temp folder) through the real
// spawn path: no shell, the report file, timeouts and cancellation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { buildCommand, describeRun, detectRunners, parseCargo, parseDotnet, parseGoJson, parseJestJson, parseJunit, parseNodeJunit, parseNodeTestScript, runTests } from "./runners";

// A Jest stand-in: writes a Jest-style JSON report and exits like Jest would.
// -t "fail" fails one test, -t "slow" hangs, anything else passes.
const FAKE_JEST = `
const fs = require("fs");
const args = process.argv.slice(2);
const out = (args.find((a) => a.startsWith("--outputFile=")) || "").slice("--outputFile=".length);
const t = args[args.indexOf("-t") + 1] || "";
const file = require("path").resolve(process.cwd(), args[args.indexOf("--runTestsByPath") + 1] || "tests/a.spec.js");
if (t === "slow") setTimeout(() => {}, 60000);
else {
  const failed = t === "fail";
  fs.writeFileSync(out, JSON.stringify({
    numPassedTests: 1, numFailedTests: failed ? 1 : 0, numPendingTests: 0, numTodoTests: 0,
    testResults: [{ name: file, status: failed ? "failed" : "passed", assertionResults: [
      { fullName: "login works", status: "passed", failureMessages: [] },
      ...(failed ? [{ fullName: "login returns 401", status: "failed", failureMessages: ["Expected 401, received 500\\n    at Object.<anonymous> (" + file + ":12:5)"], location: { line: 10 } }] : []),
    ] }],
  }));
  console.log(JSON.stringify({ args }));
  process.exit(failed ? 1 : 0);
}
`;

async function repoWithFakeJest(): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-runners-")));
  await mkdir(path.join(root, "server", "tests"), { recursive: true });
  await mkdir(path.join(root, "server", "node_modules", "jest", "bin"), { recursive: true });
  await writeFile(path.join(root, "server", "package.json"), JSON.stringify({ devDependencies: { jest: "^29" }, scripts: { test: "jest" } }));
  await writeFile(path.join(root, "server", "node_modules", "jest", "bin", "jest.js"), FAKE_JEST);
  await writeFile(path.join(root, "server", "tests", "login.spec.js"), "test('x', () => {})\n");
  await mkdir(path.join(root, "api"), { recursive: true });
  await writeFile(path.join(root, "api", "go.mod"), "module x\n");
  await writeFile(path.join(root, "pytest.ini"), "[pytest]\n");
  return root;
}

test("detectRunners finds Jest in a sub-folder, Go and pytest", async () => {
  const root = await repoWithFakeJest();
  const runners = await detectRunners(root);
  const ids = runners.map((r) => r.id).sort();
  assert.deepEqual(ids, ["go:api", "jest:server", "pytest:root"]);
  assert.ok(runners.find((r) => r.id === "jest:server")!.bin!.endsWith(path.join("jest", "bin", "jest.js")));
});

test("detectRunners on an empty folder finds nothing", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-empty-")));
  assert.deepEqual(await detectRunners(root), []);
});

test("buildCommand passes the filter as its own argument (no shell)", () => {
  const cmd = buildCommand({ id: "jest:server", kind: "jest", label: "", cwd: "/r/server", cwdRel: "server", bin: "/r/server/node_modules/jest/bin/jest.js" }, { rel: "tests/a.spec.ts", isFile: true }, "a; rm -rf /", "/tmp/out.json");
  assert.equal(cmd.cmd, "node");
  assert.deepEqual(cmd.args.slice(-4), ["--runTestsByPath", "tests/a.spec.ts", "-t", "a; rm -rf /"]);
  const go = buildCommand({ id: "go:api", kind: "go", label: "", cwd: "/r/api", cwdRel: "api" }, { rel: "auth/login_test.go", isFile: true }, "TestLogin", "");
  assert.deepEqual(go.args, ["test", "-json", "./auth/...", "-run", "TestLogin"]);
});

test("runTests runs the fake Jest and reads its report: passing", async () => {
  const root = await repoWithFakeJest();
  const [jest] = (await detectRunners(root)).filter((r) => r.kind === "jest");
  const r = await runTests(root, jest, "server/tests/login.spec.js", "ok");
  assert.equal(r.started, true, r.error);
  assert.equal(r.exitCode, 0);
  assert.equal(r.passed, 1);
  assert.equal(r.failed, 0);
  assert.equal(r.path, "server/tests/login.spec.js");
  assert.match(r.command, /--runTestsByPath tests\/login\.spec\.js -t ok/);
});

test("runTests reports failures with the test file and line", async () => {
  const root = await repoWithFakeJest();
  const [jest] = (await detectRunners(root)).filter((r) => r.kind === "jest");
  const r = await runTests(root, jest, "server/tests/login.spec.js", "fail");
  assert.equal(r.failed, 1);
  assert.equal(r.failures[0].name, "login returns 401");
  assert.equal(r.failures[0].file, "server/tests/login.spec.js");
  assert.equal(r.failures[0].line, 10);
  assert.match(describeRun(r), /1 failed/);
});

test("runTests refuses a path outside the runner's folder, an option as filter, and a missing file", async () => {
  const root = await repoWithFakeJest();
  const [jest] = (await detectRunners(root)).filter((r) => r.kind === "jest");
  assert.match((await runTests(root, jest, "pytest.ini", "")).error!, /isn't under server/);
  assert.match((await runTests(root, jest, "", "--watchAll")).error!, /can't start with/);
  assert.match((await runTests(root, jest, "server/tests/nope.spec.js", "")).error!, /Not found/);
  assert.match((await runTests(root, jest, "../outside", "")).error!, /outside the repository/);
});

test("runTests stops a run that takes too long", async () => {
  const root = await repoWithFakeJest();
  const [jest] = (await detectRunners(root)).filter((r) => r.kind === "jest");
  const r = await runTests(root, jest, "", "slow", { timeoutMs: 1500 });
  assert.equal(r.timedOut, true);
  assert.match(r.error!, /Stopped after/);
});

test("runTests can be cancelled", async () => {
  const root = await repoWithFakeJest();
  const [jest] = (await detectRunners(root)).filter((r) => r.kind === "jest");
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 500);
  const r = await runTests(root, jest, "", "slow", { signal: abort.signal, timeoutMs: 30_000 });
  assert.equal(r.cancelled, true);
  assert.equal(r.error, "Cancelled.");
});

test("runTests says so when the program isn't installed", async () => {
  const root = await repoWithFakeJest();
  const r = await runTests(root, { id: "cargo:root", kind: "cargo", label: "", cwd: root, cwdRel: "." }, "", "", { timeoutMs: 20_000 });
  // Either cargo isn't installed (the usual case here) or it ran and found no Cargo.toml.
  assert.ok(!r.started ? /isn't installed/.test(r.error!) : r.executed === 0);
});

test("parsers read each runner's results", () => {
  const junit = `<testsuites><testsuite tests="3" failures="1" errors="0" skipped="1">
    <testcase classname="tests.test_login" name="test_ok" file="tests/test_login.py" line="3"/>
    <testcase classname="tests.test_login" name="test_401" file="tests/test_login.py" line="9"><failure message="assert 500 == 401">trace &lt;here&gt;</failure></testcase>
  </testsuite></testsuites>`;
  const j = parseJunit(junit, "", "/r", "/r");
  assert.deepEqual([j.executed, j.passed, j.failed, j.skipped], [2, 1, 1, 1]);
  assert.equal(j.failures[0].file, "tests/test_login.py");
  assert.match(j.failures[0].message, /assert 500 == 401\ntrace <here>/);

  const go = parseGoJson(
    [
      `{"Action":"output","Package":"x/auth","Test":"TestLogin","Output":"    login_test.go:14: got 500\\n"}`,
      `{"Action":"fail","Package":"x/auth","Test":"TestLogin"}`,
      `{"Action":"pass","Package":"x/auth","Test":"TestOther"}`,
    ].join("\n")
  );
  assert.deepEqual([go.passed, go.failed], [1, 1]);
  assert.equal(go.failures[0].line, 14);

  const dn = parseDotnet("  Failed LoginTests.Returns401 [12 ms]\n  Error Message:\n   Assert.Equal() Failure\n  Stack Trace:\n   at X in /r/tests/LoginTests.cs:line 20\nFailed!  - Failed:     1, Passed:     4, Skipped:     0, Total:     5", "/r", "/r");
  assert.deepEqual([dn.passed, dn.failed], [4, 1]);
  assert.equal(dn.failures[0].name, "LoginTests.Returns401");

  const cargo = parseCargo("---- tests::login stdout ----\nthread 'x' panicked at src/lib.rs:7:5:\nassert failed\n\nfailures:\n\ntest result: FAILED. 2 passed; 1 failed; 0 ignored", "/r", "/r");
  assert.deepEqual([cargo.passed, cargo.failed], [2, 1]);
  assert.equal(cargo.failures[0].file, "src/lib.rs");

  const jestNoReport = parseJestJson("", "FAIL tests/a.spec.ts\n  Error: boom", "/r", "/r");
  assert.equal(jestNoReport.executed, 0);
  assert.equal(jestNoReport.failures.length, 1);
});

test("Node's test runner is found from a plain `node --test` script, with its flags and patterns", async () => {
  assert.deepEqual(parseNodeTestScript('node --experimental-strip-types --disable-warning=ExperimentalWarning --test "src/**/*.test.ts"'), {
    flags: ["--experimental-strip-types", "--disable-warning=ExperimentalWarning"],
    targets: ["src/**/*.test.ts"],
  });
  assert.deepEqual(parseNodeTestScript("node --import tsx --test"), { flags: ["--import", "tsx"], targets: [] });
  for (const s of ['node -e "x" --test', "node script.js --test", "node --test ../other/*.js", "node --test && rm -rf x", "node --inspect --test", "vitest run"]) {
    assert.equal(parseNodeTestScript(s), null, s);
  }
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-node-")));
  await mkdir(path.join(root, "client"), { recursive: true });
  await writeFile(path.join(root, "client", "package.json"), JSON.stringify({ scripts: { dev: "vite", "test:unit": 'node --experimental-strip-types --test "src/**/*.test.ts"' } }));
  const [node] = await detectRunners(root);
  assert.equal(node.id, "node:client");
  assert.equal(node.node?.script, "test:unit");
});

test("buildCommand for Node's test runner: JUnit report, name filter, a folder as the script's pattern", () => {
  const runner = { id: "node:client", kind: "node" as const, label: "", cwd: "/repo/client", cwdRel: "client", node: { script: "test:unit", flags: ["--experimental-strip-types"], targets: ["src/**/*.test.ts"] } };
  const all = buildCommand(runner, null, "", "/tmp/r.xml");
  assert.equal(all.cmd, "node");
  assert.deepEqual(all.args.slice(0, 2), ["--experimental-strip-types", "--test"]);
  assert.ok(all.args.includes("--test-reporter=junit") && all.args.includes("--test-reporter-destination=/tmp/r.xml"));
  assert.equal(all.args[all.args.length - 1], "src/**/*.test.ts");
  const folder = buildCommand(runner, { rel: "src/lib", isFile: false }, "parses dates", "/tmp/r.xml");
  assert.ok(folder.args.includes("--test-name-pattern=parses dates"));
  assert.equal(folder.args[folder.args.length - 1], "src/lib/**/*.test.ts");
  assert.equal(buildCommand(runner, { rel: "src/lib/a.test.ts", isFile: true }, "", "/tmp/r.xml").args.slice(-1)[0], "src/lib/a.test.ts");
});

test("parseNodeJunit reads Node's totals and failures", () => {
  const report = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<testsuites>",
    '\t<testcase name="top passes" time="0.001" classname="test"/>',
    '\t<testsuite name="login" time="0.003" tests="2" failures="1" skipped="1">',
    '\t\t<testcase name="returns 401" time="0.003" classname="test" failure="Expected 401">',
    '\t\t\t<failure type="testCodeFailure" message="Expected 401">',
    "AssertionError: Expected 401\n    at TestContext.&lt;anonymous> (file:///repo/client/src/login.test.ts:5:41)",
    "\t\t\t</failure>",
    "\t\t</testcase>",
    '\t\t<testcase name="later" time="0" classname="test"><skipped type="skipped" message="true"/></testcase>',
    "\t</testsuite>",
    "\t<!-- tests 3 -->",
    "\t<!-- pass 1 -->",
    "\t<!-- fail 1 -->",
    "\t<!-- cancelled 0 -->",
    "\t<!-- skipped 1 -->",
    "\t<!-- todo 0 -->",
    "</testsuites>",
  ].join("\n");
  const c = parseNodeJunit(report, "", "/repo", "/repo/client");
  assert.deepEqual([c.executed, c.passed, c.failed, c.skipped], [2, 1, 1, 1]);
  assert.equal(c.failures[0].name, "returns 401");
  // No report (an old Node): the spec reporter's totals.
  const spec = parseNodeJunit("", "ℹ tests 2\nℹ pass 2\nℹ fail 0\n", "/repo", "/repo");
  assert.deepEqual([spec.executed, spec.passed, spec.failed], [2, 2, 0]);
});
