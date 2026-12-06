import { test } from "node:test";
import assert from "node:assert/strict";
import { computeOutcome, covers, type AgentReport, type RecordedRun } from "./outcome";

const run = (o: Partial<RecordedRun> = {}): RecordedRun => ({
  runner: "jest:server",
  command: "node jest",
  path: "server/tests/login.spec.ts",
  pattern: "",
  started: true,
  exitCode: 0,
  timedOut: false,
  cancelled: false,
  executed: 3,
  passed: 3,
  failed: 0,
  skipped: 0,
  durationMs: 1000,
  failures: [],
  outputTail: "",
  step: 1,
  ...o,
});
const failing = (o: Partial<RecordedRun> = {}) => run({ exitCode: 1, passed: 2, failed: 1, ...o });

const report = (o: Partial<AgentReport> = {}): AgentReport => ({
  summary: "s",
  reproduction: "suspected",
  reproductionDetail: "",
  rootCause: "",
  files: [],
  flow: [],
  coverage: "",
  recommendedFix: "",
  sideEffects: [],
  regressionTests: [],
  needsManual: false,
  manualReason: "",
  ...o,
});
const regression = [{ runner: "jest:server", path: "server/tests/login.spec.ts", name: "401" }];

test("investigate: 'confirmed' needs a failing test, or it is recorded as suspected", () => {
  assert.equal(computeOutcome({ mode: "investigate", runs: [failing()], changes: [], report: report({ reproduction: "confirmed" }) }).outcome, "reproduced");
  const claimed = computeOutcome({ mode: "investigate", runs: [run()], changes: [], report: report({ reproduction: "confirmed" }) });
  assert.equal(claimed.outcome, "suspected");
  assert.match(claimed.warnings[0], /no test failed/);
  assert.equal(computeOutcome({ mode: "investigate", runs: [], changes: [], report: report({ reproduction: "confirmed" }) }).outcome, "suspected");
});

test("investigate: 'not reproduced' needs tests that ran and passed", () => {
  assert.equal(computeOutcome({ mode: "investigate", runs: [run()], changes: [], report: report({ reproduction: "not_reproduced" }) }).outcome, "not_reproduced");
  assert.equal(computeOutcome({ mode: "investigate", runs: [], changes: [], report: report({ reproduction: "not_reproduced" }) }).outcome, "inconclusive");
  assert.equal(computeOutcome({ mode: "investigate", runs: [run({ started: false, executed: 0, passed: 0, error: "ENOENT" })], changes: [], report: null }).outcome, "error");
});

test("test: the latest run of each target decides; a re-run that passed wins", () => {
  assert.equal(computeOutcome({ mode: "test", runs: [failing({ step: 1 }), run({ step: 2 })], changes: [], report: report() }).outcome, "test_passed");
  assert.equal(computeOutcome({ mode: "test", runs: [run({ step: 1 }), failing({ step: 2 })], changes: [], report: report() }).outcome, "test_failed");
  assert.equal(computeOutcome({ mode: "test", runs: [], changes: [], report: report() }).outcome, "no_tests");
  assert.equal(computeOutcome({ mode: "test", runs: [run({ started: false, executed: 0, passed: 0 })], changes: [], report: report() }).outcome, "error");
  // A cancelled run doesn't count.
  assert.equal(computeOutcome({ mode: "test", runs: [run({ cancelled: true })], changes: [], report: report() }).outcome, "no_tests");
});

test("regression: only runs after the test was written count", () => {
  const changes = [{ path: "server/tests/login.spec.ts", kind: "create" as const, applied: true, step: 3 }];
  assert.equal(computeOutcome({ mode: "regression", runs: [run({ step: 2 })], changes, report: report() }).outcome, "no_tests");
  assert.equal(computeOutcome({ mode: "regression", runs: [failing({ step: 4 })], changes, report: report() }).outcome, "test_failed");
});

test("fix: verified only when the bug's test ran after the change and passed", () => {
  const changes = [{ path: "server/src/login.ts", kind: "edit" as const, applied: true, step: 5 }];
  assert.equal(computeOutcome({ mode: "fix", runs: [run({ step: 6 })], changes, report: report({ regressionTests: regression }) }).outcome, "fix_verified");
  assert.equal(computeOutcome({ mode: "fix", runs: [run({ step: 4 })], changes, report: report({ regressionTests: regression }) }).outcome, "fix_applied");
  assert.equal(computeOutcome({ mode: "fix", runs: [failing({ step: 6 })], changes, report: report({ regressionTests: regression }) }).outcome, "fix_failed");
  // Nearby tests passed, but none checks this bug.
  assert.equal(computeOutcome({ mode: "fix", runs: [run({ step: 6, path: "server/tests/other.spec.ts" })], changes, report: report({ regressionTests: regression }) }).outcome, "fix_applied");
  assert.equal(computeOutcome({ mode: "fix", runs: [run({ step: 6 })], changes, report: report() }).outcome, "fix_applied");
  assert.equal(computeOutcome({ mode: "fix", runs: [], changes: [{ ...changes[0], applied: false }], report: report() }).outcome, "fix_rejected");
  assert.equal(computeOutcome({ mode: "fix", runs: [], changes: [], report: report() }).outcome, "no_change");
});

test("fix with tests off: applied for the developer to review, and no warning that no test ran", () => {
  const changes = [{ path: "server/src/login.ts", kind: "edit" as const, applied: true, step: 5 }];
  const off = computeOutcome({ mode: "fix", runs: [], changes, report: report(), testsOff: true });
  assert.equal(off.outcome, "fix_applied");
  assert.deepEqual(off.warnings, []);
  // With tests on, the same run still says the fix wasn't checked.
  const on = computeOutcome({ mode: "fix", runs: [], changes, report: report() });
  assert.equal(on.outcome, "fix_applied");
  assert.match(on.warnings[0], /no tests ran afterwards/);
  // Rejected and no-change outcomes are unaffected.
  assert.equal(computeOutcome({ mode: "fix", runs: [], changes: [{ ...changes[0], applied: false }], report: report(), testsOff: true }).outcome, "fix_rejected");
  assert.equal(computeOutcome({ mode: "fix", runs: [], changes: [], report: report(), testsOff: true }).outcome, "no_change");
});

test("verify: needs the bug's regression test among passing runs", () => {
  assert.equal(computeOutcome({ mode: "verify", runs: [run()], changes: [], report: report(), knownTests: regression }).outcome, "verified");
  assert.equal(computeOutcome({ mode: "verify", runs: [run({ path: "" })], changes: [], report: report(), knownTests: regression }).outcome, "verified");
  assert.equal(computeOutcome({ mode: "verify", runs: [failing()], changes: [], report: report(), knownTests: regression }).outcome, "not_verified");
  assert.equal(computeOutcome({ mode: "verify", runs: [run()], changes: [], report: report() }).outcome, "no_tests");
  assert.equal(computeOutcome({ mode: "verify", runs: [run({ path: "server/tests/x.spec.ts" })], changes: [], report: report(), knownTests: regression }).outcome, "not_verified");
});

test("covers: a folder or the whole suite includes the file", () => {
  const t = { runner: "jest:server", path: "server/tests/a.spec.ts" };
  assert.equal(covers(run({ path: "server/tests" }), t), true);
  assert.equal(covers(run({ path: "" }), t), true);
  assert.equal(covers(run({ path: "server/test" }), t), false);
  assert.equal(covers(run({ runner: "vitest:client" }), t), false);
});

test("setup: only runs after the last install or change count", () => {
  const installs = [{ folder: "client", packages: ["vitest"], command: "npm install --save-dev vitest", applied: true, step: 3 }];
  const changes = [{ path: "client/src/a.test.ts", kind: "create" as const, applied: true, step: 2 }];
  // A run before the install doesn't count.
  assert.equal(computeOutcome({ mode: "setup", runs: [failing({ step: 1 })], changes, installs, report: report() }).outcome, "no_tests");
  assert.equal(computeOutcome({ mode: "setup", runs: [failing({ step: 4 })], changes, installs, report: report() }).outcome, "test_failed");
  assert.equal(computeOutcome({ mode: "setup", runs: [run({ step: 4 })], changes, installs, report: report() }).outcome, "test_passed");
  assert.equal(computeOutcome({ mode: "setup", runs: [run({ step: 4, started: false, executed: 0, error: "no vitest" })], changes, installs, report: report() }).outcome, "error");
});
