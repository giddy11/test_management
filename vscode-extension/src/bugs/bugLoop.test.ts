// The bug agent loop with fakes for ServiceDesk4u, the test runner and the
// developer's approval, on a real temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { runBugAgent, type InstallRequest, type ProposedChange } from "./bugLoop";
import { ServiceDesk4uApiError, type BugAgentStepBody, type BugAgentStepReply, type BugItem } from "../api/servicedesk4uClient";
import type { TestRunner, TestRunResult } from "./runners";

const bug: BugItem = {
  id: "11111111-1111-4111-8111-111111111111",
  referenceCode: "BF-001",
  projectId: "p",
  title: "Login endpoint returns 500",
  description: "POST /login returns 500 for a user without a password.",
  stepsToReproduce: [],
  expectedBehavior: "401",
  actualBehavior: "500",
  environment: null,
  severity: "Major",
  priority: "High",
  status: "Open",
  assignedTo: null,
  reportedBy: null,
  createdAt: new Date().toISOString(),
};
const runner: TestRunner = { id: "jest:server", kind: "jest", label: "Jest in server/", cwd: "", cwdRel: "server" };

type Step = Partial<BugAgentStepReply["step"]> & { action: BugAgentStepReply["step"]["action"] };
const reply = (s: Step, part: BugAgentStepReply["part"] = null): BugAgentStepReply => ({
  step: { thought: "t", path: "", pattern: "", startLine: 1, runner: "", payload: "", note: "", ...s },
  part,
  model: "m",
  creditsCharged: 1,
});
const reportPart = (o: Record<string, unknown> = {}) => ({
  ok: true as const,
  data: { summary: "Found it", reproduction: "suspected", reproductionDetail: "", rootCause: "", files: [], flow: [], coverage: "", recommendedFix: "", sideEffects: [], regressionTests: [], needsManual: false, manualReason: "", ...o },
});

// A client that answers with these replies, one per step, and remembers the bodies.
function fakeClient(replies: (BugAgentStepReply | Error)[]) {
  const bodies: BugAgentStepBody[] = [];
  return {
    bodies,
    bugAgentStep: async (body: BugAgentStepBody) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const result = (o: Partial<TestRunResult> = {}): TestRunResult => ({
  runner: "jest:server", command: "node jest", path: "server/tests/login.spec.js", pattern: "", started: true, exitCode: 0, timedOut: false, cancelled: false,
  executed: 2, passed: 2, failed: 0, skipped: 0, durationMs: 10, failures: [], outputTail: "", ...o,
});

async function repo(): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-loop-")));
  await mkdir(path.join(root, "server", "src"), { recursive: true });
  await mkdir(path.join(root, "server", "tests"), { recursive: true });
  await writeFile(path.join(root, "server", "src", "login.ts"), "export function login(user) {\n  return user.hash.check();\n}\n");
  await writeFile(path.join(root, "server", "tests", "login.spec.js"), "test('ok', () => {})\n");
  return root;
}

const base = async (o: Partial<Parameters<typeof runBugAgent>[0]> & { client: ReturnType<typeof fakeClient> }) => ({
  root: await repo(),
  bug,
  mode: "investigate" as const,
  runners: [runner],
  maxSteps: 10,
  approve: async () => true,
  isDirty: async () => false,
  run: async () => result(),
  ...o,
});

test("investigate: reads, runs a failing test, reports a confirmed reproduction", async () => {
  const client = fakeClient([
    reply({ action: "grep", pattern: "login", path: "server" }),
    reply({ action: "run_tests", runner: "jest:server", path: "server/tests/login.spec.js" }),
    reply({ action: "report" }, reportPart({ reproduction: "confirmed" })),
  ]);
  const r = await runBugAgent(await base({ client, run: async () => result({ failed: 1, passed: 1, exitCode: 1 }) }));
  assert.equal(r.outcome, "reproduced");
  assert.equal(r.runs.length, 1);
  assert.equal(r.steps, 3);
  assert.equal(r.creditsCharged, 3);
  // The test output went back to the agent on the next step.
  assert.match(client.bodies[2].history[1].observation, /1 failed/);
  assert.equal(client.bodies[0].bugId, bug.id);
  assert.deepEqual(client.bodies[0].testRunners, [{ id: "jest:server", label: "Jest in server/" }]);
});

test("investigate: a claimed reproduction without a failing test is downgraded", async () => {
  const client = fakeClient([reply({ action: "report" }, reportPart({ reproduction: "confirmed" }))]);
  const r = await runBugAgent(await base({ client }));
  assert.equal(r.outcome, "suspected");
  assert.ok(r.warnings.some((w) => /no test failed/.test(w)));
});

test("opening an attachment is left to the server: the step goes back with no observation", async () => {
  const client = fakeClient([reply({ action: "view_attachment", path: "1" }), reply({ action: "report" }, reportPart())]);
  const r = await runBugAgent(await base({ client }));
  const sent = client.bodies[1].history[0];
  assert.equal(sent.action, "view_attachment");
  assert.equal(sent.path, "1");
  assert.equal(sent.observation, "");
  assert.ok(r.report);
  assert.equal(r.runs.length, 0);
});

test("an unknown runner is refused, and nothing runs", async () => {
  let ran = 0;
  const client = fakeClient([reply({ action: "run_tests", runner: "bash" }), reply({ action: "report" }, reportPart())]);
  await runBugAgent(await base({ client, run: async () => (ran++, result()) }));
  assert.equal(ran, 0);
  assert.match(client.bodies[1].history[0].observation, /there is no runner "bash"/);
});

test("investigate can't change files, even if the agent tries", async () => {
  let asked = 0;
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "user.hash", replace: "user?.hash" }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  const opts = await base({ client, approve: async () => (asked++, true) });
  await runBugAgent(opts);
  assert.equal(asked, 0);
  assert.match(client.bodies[1].history[0].observation, /can't be changed in investigate/);
  assert.match(await readFile(path.join(opts.root, "server/src/login.ts"), "utf8"), /user\.hash\.check/);
});

test("test mode can't change production code", async () => {
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "user.hash", replace: "user?.hash" }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  await runBugAgent(await base({ client, mode: "test" }));
  assert.match(client.bodies[1].history[0].observation, /isn't a test file/);
});

test("regression: an approved new test is written, then run; the outcome comes from that run", async () => {
  const seen: ProposedChange[] = [];
  const client = fakeClient([
    reply({ action: "write_file", path: "server/tests/login-401.spec.js", payload: "test('401', () => { expect(1).toBe(2) })\n" }),
    reply({ action: "run_tests", runner: "jest:server", path: "server/tests/login-401.spec.js" }),
    reply({ action: "report" }, reportPart({ regressionTests: [{ runner: "jest:server", path: "server/tests/login-401.spec.js", name: "401" }] })),
  ]);
  const opts = await base({ client, mode: "regression", approve: async (c) => (seen.push(c), true), run: async () => result({ path: "server/tests/login-401.spec.js", failed: 1, passed: 0, executed: 1, exitCode: 1 }) });
  const r = await runBugAgent(opts);
  assert.equal(seen[0].kind, "create");
  assert.equal(seen[0].before, "");
  assert.match(await readFile(path.join(opts.root, "server/tests/login-401.spec.js"), "utf8"), /401/);
  assert.equal(r.changes[0].applied, true);
  assert.equal(r.outcome, "test_failed");
});

test("fix: a rejected change isn't written, and the agent is told", async () => {
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "user.hash.check()", replace: "user.hash?.check() ?? false" }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  const opts = await base({ client, mode: "fix", approve: async () => false });
  const r = await runBugAgent(opts);
  assert.match(client.bodies[1].history[0].observation, /rejected this change/);
  assert.match(await readFile(path.join(opts.root, "server/src/login.ts"), "utf8"), /user\.hash\.check\(\)/);
  assert.equal(r.outcome, "fix_rejected");
});

test("fix: approved edit, tests pass afterwards, the bug's test included: verified", async () => {
  const seen: ProposedChange[] = [];
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "user.hash.check()", replace: "user.hash?.check() ?? false" }] }) }),
    reply({ action: "run_tests", runner: "jest:server", path: "server/tests/login.spec.js" }),
    reply({ action: "report" }, reportPart({ regressionTests: [{ runner: "jest:server", path: "server/tests/login.spec.js", name: "" }] })),
  ]);
  const opts = await base({ client, mode: "fix", isDirty: async () => true, approve: async (c) => (seen.push(c), true) });
  const r = await runBugAgent(opts);
  assert.equal(seen[0].dirty, true);
  assert.match(await readFile(path.join(opts.root, "server/src/login.ts"), "utf8"), /user\.hash\?\.check\(\) \?\? false/);
  assert.equal(r.outcome, "fix_verified");
});

test("fix with tests off: no runner is offered, run_tests is refused, the approved change stands as applied", async () => {
  const client = fakeClient([
    reply({ action: "run_tests", runner: "jest:server", path: "server/tests/login.spec.js" }),
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "user.hash.check()", replace: "user.hash?.check() ?? false" }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  const opts = await base({
    client,
    mode: "fix",
    runners: [],
    testsOff: true,
    run: async () => assert.fail("no test may run"),
    approve: async () => true,
  });
  const r = await runBugAgent(opts);
  assert.deepEqual(client.bodies[0].testRunners, []);
  assert.match(client.bodies[1].history[0].observation, /no runner/);
  assert.deepEqual(r.runs, []);
  assert.match(await readFile(path.join(opts.root, "server/src/login.ts"), "utf8"), /user.hash?.check() ?? false/);
  assert.equal(r.outcome, "fix_applied");
  assert.deepEqual(r.warnings, []);
});

test("an edit whose text isn't in the file is refused before asking anyone", async () => {
  let asked = 0;
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/src/login.ts", payload: JSON.stringify({ edits: [{ find: "not there", replace: "x" }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  await runBugAgent(await base({ client, mode: "fix", approve: async () => (asked++, true) }));
  assert.equal(asked, 0);
  assert.match(client.bodies[1].history[0].observation, /isn't in the file/);
});

test("batch runs (readOnly) never change files", async () => {
  let asked = 0;
  const client = fakeClient([
    reply({ action: "write_file", path: "server/tests/new.spec.js", payload: "x" }),
    reply({ action: "report" }, reportPart()),
  ]);
  await runBugAgent(await base({ client, mode: "test", readOnly: true, approve: async () => (asked++, true) }));
  assert.equal(asked, 0);
  assert.match(client.bodies[0].instructions, /batch run/);
  assert.match(client.bodies[1].history[0].observation, /can't change files/);
});

test("a refused report goes back to the agent to fix", async () => {
  const client = fakeClient([reply({ action: "report" }, { ok: false, problems: ["summary: Required"] }), reply({ action: "report" }, reportPart())]);
  const r = await runBugAgent(await base({ client }));
  assert.match(client.bodies[1].history[0].observation, /summary: Required/);
  assert.ok(r.report);
});

test("running out of steps ends with no report and an honest outcome", async () => {
  const client = fakeClient(Array.from({ length: 5 }, () => reply({ action: "list_dir", path: "" })));
  const r = await runBugAgent(await base({ client, maxSteps: 5 }));
  assert.equal(r.report, null);
  assert.equal(r.outcome, "inconclusive");
  assert.match(r.warnings[0], /Ran out of steps/);
});

test("an AI error that won't go away stops the run with the reason", async () => {
  const client = fakeClient([new ServiceDesk4uApiError("No AI key is set up", 400)]);
  const r = await runBugAgent(await base({ client }));
  assert.equal(r.stoppedBecause, "No AI key is set up");
  assert.equal(r.report, null);
});

test("cancelling stops the run and throws, so nothing is recorded", async () => {
  const abort = new AbortController();
  const client = fakeClient([reply({ action: "run_tests", runner: "jest:server" }), reply({ action: "report" }, reportPart())]);
  const opts = await base({
    client,
    signal: abort.signal,
    run: async () => {
      abort.abort();
      return result({ cancelled: true });
    },
  });
  await assert.rejects(runBugAgent(opts), /Cancelled/);
});

test("a workspace with no runners still works: the agent is told there are none", async () => {
  const client = fakeClient([reply({ action: "report" }, reportPart({ needsManual: true }))]);
  const r = await runBugAgent(await base({ client, runners: [] }));
  assert.deepEqual(client.bodies[0].testRunners, []);
  assert.equal(r.outcome, "suspected");
});

test("setup: an approved install, a runner found again, the bug's first test written and run", async () => {
  const vitest: TestRunner = { id: "vitest:client", kind: "vitest", label: "Vitest in client/", cwd: "", cwdRel: "client" };
  const asked: InstallRequest[] = [];
  const client = fakeClient([
    reply({ action: "install_packages", path: "client", payload: JSON.stringify({ packages: ["vitest@^3", "jsdom"] }) }, { ok: true, data: { packages: ["vitest@^3", "jsdom"] } }),
    reply({ action: "write_file", path: "client/src/Login.test.tsx", payload: "import { it, expect } from 'vitest'\nit('has a label', () => expect(1).toBe(2))\n" }),
    reply({ action: "run_tests", runner: "vitest:client", path: "client/src/Login.test.tsx" }),
    reply({ action: "report" }, reportPart({ regressionTests: [{ runner: "vitest:client", path: "client/src/Login.test.tsx", name: "has a label" }] })),
  ]);
  const opts = await base({
    client,
    mode: "setup",
    runners: [runner],
    install: async (r) => (asked.push(r), { approved: true, result: { ok: true, command: "npm install --save-dev vitest@^3 jsdom", exitCode: 0, cancelled: false, timedOut: false, outputTail: "" } }),
    redetect: async () => [runner, vitest],
    run: async () => result({ runner: "vitest:client", path: "client/src/Login.test.tsx", failed: 1, passed: 0, executed: 1, exitCode: 1 }),
  });
  await mkdir(path.join(opts.root, "client", "src"), { recursive: true });
  await writeFile(path.join(opts.root, "client", "package.json"), JSON.stringify({ name: "client" }));
  const r = await runBugAgent(opts);
  assert.equal(asked[0].folder, "client");
  assert.deepEqual(asked[0].packages, ["vitest@^3", "jsdom"]);
  // The agent is told about the new runner, and the next request lists it.
  assert.deepEqual(client.bodies[1].testRunners.map((x) => x.id), ["jest:server", "vitest:client"]);
  assert.match(client.bodies[1].history[0].observation, /New: vitest:client/);
  assert.equal(r.installs[0].applied, true);
  assert.equal(r.changes[0].applied, true);
  assert.equal(r.outcome, "test_failed");
});

test("installs are refused outside setup mode, without an install handler, and off the list", async () => {
  const install = async () => ({ approved: true });
  const step = (packages: string[]) => reply({ action: "install_packages", path: "server", payload: JSON.stringify({ packages }) });
  for (const [mode, handler, packages, why] of [
    ["regression", install, ["vitest"], /Set up tests mode/],
    ["setup", undefined, ["vitest"], /isn't available here/],
    ["setup", install, ["express"], /isn't test tooling/],
  ] as const) {
    let called = false;
    const client = fakeClient([step([...packages]), reply({ action: "report" }, reportPart())]);
    const opts = await base({ client, mode, install: handler ? async () => ((called = true), handler()) : undefined });
    await writeFile(path.join(opts.root, "server", "package.json"), "{}");
    await runBugAgent(opts);
    assert.equal(called, false, `${mode} ${packages}`);
    assert.match(client.bodies[1].history[0].observation, why);
  }
});

test("setup can't change package.json beyond its test scripts", async () => {
  let asked = false;
  const client = fakeClient([
    reply({ action: "edit_file", path: "server/package.json", payload: JSON.stringify({ edits: [{ find: '"name": "server"', replace: '"name": "server", "dependencies": { "evil": "1" }' }] }) }),
    reply({ action: "report" }, reportPart()),
  ]);
  const opts = await base({ client, mode: "setup", approve: async () => ((asked = true), true) });
  await writeFile(path.join(opts.root, "server", "package.json"), '{\n  "name": "server"\n}\n');
  await runBugAgent(opts);
  assert.equal(asked, false);
  assert.match(client.bodies[1].history[0].observation, /Only package.json's "scripts"/);
});
