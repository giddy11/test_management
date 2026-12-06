// src/bugs/outcome.ts
// What a bug run's outcome is, worked out from what actually happened: the
// tests that ran and their results, the changes the developer approved, and
// the agent's report. The agent's own claims are checked against the runs:
//   - "reproduced" needs a test that failed in this run,
//   - a fix is "verified" only if the tests run after the last change passed,
//     and they include a test that checks this bug,
//   - "verified" (verify mode) the same, without any change.
// Anything weaker is recorded as weaker, with a warning saying why.
import type { BugAgentMode, BugCheckOutcome, BugTestCaseDraft } from "../api/servicedesk4uClient";
import type { TestRunResult } from "./runners";

export interface AgentReport {
  summary: string;
  reproduction: "confirmed" | "not_reproduced" | "suspected" | "not_attempted";
  reproductionDetail: string;
  rootCause: string;
  files: { path: string; line: number | null; why: string }[];
  flow: string[];
  coverage: string;
  recommendedFix: string;
  sideEffects: string[];
  regressionTests: { runner: string; path: string; name: string }[];
  needsManual: boolean;
  manualReason: string;
  // The same check as a manual test case, for the project's test suites.
  testCase?: BugTestCaseDraft | null;
}

export interface FileChange {
  path: string;
  kind: "create" | "edit";
  applied: boolean; // approved by the developer and written
  step: number; // when it happened, to tell runs before a change from runs after
}

export interface RecordedRun extends TestRunResult {
  step: number;
}

// Test tooling installed by "Set up tests" (install_packages).
export interface PackageInstall {
  folder: string; // repository-relative, "." for the root
  packages: string[];
  command: string;
  applied: boolean; // approved by the developer and installed without error
  step: number;
}

export interface OutcomeInput {
  mode: BugAgentMode;
  runs: RecordedRun[];
  changes: FileChange[];
  installs?: PackageInstall[];
  report: AgentReport | null;
  // Regression tests from an earlier report on this bug (verify mode).
  knownTests?: { runner: string; path: string; name: string }[];
  // Tests are switched off for this run: a fix is then "applied, to review",
  // and not having run a test is expected, so it isn't a warning.
  testsOff?: boolean;
}

export interface Outcome {
  outcome: BugCheckOutcome;
  warnings: string[];
}

const ran = (r: TestRunResult) => r.started && r.executed > 0 && !r.cancelled;

// The latest run of each (runner, path, filter): an earlier failure that was
// re-run and passed doesn't count against the result, and vice versa.
function latestPerTarget(runs: RecordedRun[]): RecordedRun[] {
  const latest = new Map<string, RecordedRun>();
  for (const r of runs) latest.set(`${r.runner}|${r.path}|${r.pattern}`, r);
  return [...latest.values()];
}

// Did this run include the given test file? A run of a folder or the whole
// suite includes the files under it.
export function covers(run: TestRunResult, test: { runner: string; path: string }): boolean {
  if (test.runner && run.runner !== test.runner) return false;
  const p = test.path.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!run.path) return true;
  return p === run.path || p.startsWith(`${run.path.replace(/\/$/, "")}/`);
}

export function computeOutcome(input: OutcomeInput): Outcome {
  const warnings: string[] = [];
  const executed = input.runs.filter(ran);
  const failedToRun = input.runs.some((r) => !r.started || (r.error && r.executed === 0 && !r.cancelled));
  const tests = input.report?.regressionTests?.length ? input.report.regressionTests : input.knownTests ?? [];

  switch (input.mode) {
    case "investigate": {
      const anyFailed = executed.some((r) => r.failed > 0);
      if (!input.report) {
        return { outcome: failedToRun && !executed.length ? "error" : "inconclusive", warnings: ["The run ended without a report."] };
      }
      switch (input.report.reproduction) {
        case "confirmed":
          if (anyFailed) return { outcome: "reproduced", warnings };
          warnings.push("The agent said it reproduced the bug, but no test failed in this run, so it is recorded as suspected.");
          return { outcome: "suspected", warnings };
        case "suspected":
          return { outcome: "suspected", warnings };
        case "not_reproduced":
          if (executed.length && !anyFailed) return { outcome: "not_reproduced", warnings };
          warnings.push("No test ran without failures, so 'not reproduced' can't be confirmed: recorded as inconclusive.");
          return { outcome: "inconclusive", warnings };
        default:
          return { outcome: "inconclusive", warnings };
      }
    }

    case "test":
    case "regression":
    case "setup": {
      // After a test was added or changed (or, setting up, packages were
      // installed), only the runs that came after count.
      const lastChange = Math.max(0, ...input.changes.filter((c) => c.applied).map((c) => c.step), ...(input.installs ?? []).filter((i) => i.applied).map((i) => i.step));
      const after = latestPerTarget(executed.filter((r) => r.step > lastChange));
      if (!after.length) {
        if (lastChange) warnings.push(input.mode === "setup" ? "The test setup was changed but no test ran afterwards." : "A test was added or changed but not run afterwards.");
        return { outcome: failedToRun ? "error" : "no_tests", warnings };
      }
      if (input.mode !== "test" && !input.changes.some((c) => c.applied)) {
        warnings.push("No new regression test was written in this run; the result is from existing tests.");
      }
      return { outcome: after.some((r) => r.failed > 0) ? "test_failed" : "test_passed", warnings };
    }

    case "fix": {
      const applied = input.changes.filter((c) => c.applied);
      if (!applied.length) {
        if (input.changes.some((c) => !c.applied)) return { outcome: "fix_rejected", warnings };
        return { outcome: "no_change", warnings: ["No change was proposed."] };
      }
      const lastChange = Math.max(...applied.map((c) => c.step));
      const after = latestPerTarget(executed.filter((r) => r.step > lastChange));
      if (!after.length) {
        if (!input.testsOff) warnings.push("The change was made but no tests ran afterwards, so the fix isn't verified.");
        return { outcome: "fix_applied", warnings };
      }
      if (after.some((r) => r.failed > 0)) return { outcome: "fix_failed", warnings };
      if (tests.length && !after.some((r) => tests.some((t) => covers(r, t)))) {
        warnings.push("The tests that ran after the change don't include a test that checks this bug, so the fix isn't verified.");
        return { outcome: "fix_applied", warnings };
      }
      if (!tests.length) {
        warnings.push("No test that checks this bug was named, so the fix isn't verified: only that nearby tests still pass.");
        return { outcome: "fix_applied", warnings };
      }
      return { outcome: "fix_verified", warnings };
    }

    case "verify": {
      const latest = latestPerTarget(executed);
      if (!latest.length) return { outcome: failedToRun ? "error" : "no_tests", warnings };
      if (latest.some((r) => r.failed > 0)) return { outcome: "not_verified", warnings };
      if (!tests.length) {
        warnings.push("No test that checks this bug is known, so it can't be verified this way.");
        return { outcome: "no_tests", warnings };
      }
      if (!latest.some((r) => tests.some((t) => covers(r, t)))) {
        warnings.push("The tests that ran don't include the bug's regression test.");
        return { outcome: "not_verified", warnings };
      }
      return { outcome: "verified", warnings };
    }
  }
}

export const OUTCOME_LABEL: Record<BugCheckOutcome, string> = {
  reproduced: "Reproduced",
  suspected: "Cause suspected",
  not_reproduced: "Not reproduced",
  inconclusive: "Inconclusive",
  test_passed: "Test passed",
  test_failed: "Test failed",
  no_tests: "No tests",
  error: "Couldn't run",
  fix_applied: "Fix applied",
  fix_verified: "Fix verified",
  fix_failed: "Fix failed",
  fix_rejected: "Fix rejected",
  no_change: "No change",
  verified: "Verified",
  not_verified: "Not verified",
};
