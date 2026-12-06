// modules/bugAgent/entities/bugCheck.entity.ts
// One run of the bug agent on a bug, recorded by the VS Code extension: an
// investigation, a test run, a regression test, a fix or a verification, with
// its outcome and the details (files, test results, changes made).
//
// The outcome is worked out by the extension from what actually ran (see
// vscode-extension/src/bugs/outcome.ts), never taken from the AI's own claim,
// and recording one never changes the bug's status.
import { EntitySchema } from "typeorm";

export const BUG_CHECK_KINDS = ["investigate", "test", "regression", "fix", "verify", "setup"] as const;
export type BugCheckKind = (typeof BUG_CHECK_KINDS)[number];

export const BUG_CHECK_OUTCOMES = [
  // investigate
  "reproduced", // a test run in that session failed the way the bug describes
  "suspected", // a likely cause found in the code, not shown by a test
  "not_reproduced",
  "inconclusive",
  // test, regression
  "test_passed",
  "test_failed",
  "no_tests", // nothing ran (no test checks it, or no runner) — also for verify
  "error", // the tests couldn't run
  // fix
  "fix_applied", // changes approved and made, not yet shown to work
  "fix_verified", // changes made and the bug's tests passed afterwards
  "fix_failed", // changes made, the tests still fail
  "fix_rejected", // the developer turned the proposed change down
  "no_change", // the run ended without proposing a change
  // verify
  "verified",
  "not_verified",
] as const;
export type BugCheckOutcome = (typeof BUG_CHECK_OUTCOMES)[number];

export const OUTCOMES_BY_KIND: Record<BugCheckKind, readonly BugCheckOutcome[]> = {
  investigate: ["reproduced", "suspected", "not_reproduced", "inconclusive", "error"],
  test: ["test_passed", "test_failed", "no_tests", "error"],
  regression: ["test_passed", "test_failed", "no_tests", "error"],
  fix: ["fix_applied", "fix_verified", "fix_failed", "fix_rejected", "no_change", "error"],
  verify: ["verified", "not_verified", "no_tests", "error"],
  // Set up tests: like regression, judged by the new test's run.
  setup: ["test_passed", "test_failed", "no_tests", "error"],
};

export interface BugCheck {
  id: string;
  bugId: string;
  projectId: string;
  userId: string | null;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: Date;
  bug?: object;
  project?: object;
  user?: object;
}

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export const BugCheckEntity = new EntitySchema<BugCheck>({
  name: "BugCheck",
  tableName: "bug_checks",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    bugId: { name: "bug_id", type: "uuid" },
    projectId: { name: "project_id", type: "uuid" },
    userId: { name: "user_id", type: "uuid", nullable: true },
    kind: { type: "varchar", length: 20 },
    outcome: { type: "varchar", length: 30 },
    summary: { type: "text", default: "" },
    report: { type: "jsonb", default: () => "'{}'::jsonb" },
    repository: { type: "varchar", length: 200, nullable: true },
    branch: { type: "varchar", length: 200, nullable: true },
    commitHash: { name: "commit_hash", type: "varchar", length: 40, nullable: true },
    toolVersion: { name: "tool_version", type: "varchar", length: 60, nullable: true },
    durationMs: { name: "duration_ms", type: "int", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
  },
  checks: [
    { name: "chk_bug_checks_kind", expression: `"kind" IN (${list(BUG_CHECK_KINDS)})` },
    { name: "chk_bug_checks_outcome", expression: `"outcome" IN (${list(BUG_CHECK_OUTCOMES)})` },
  ],
  relations: {
    bug: { type: "many-to-one", target: "Bug", joinColumn: { name: "bug_id" }, onDelete: "CASCADE" },
    project: { type: "many-to-one", target: "Project", joinColumn: { name: "project_id" }, onDelete: "CASCADE" },
    user: { type: "many-to-one", target: "User", joinColumn: { name: "user_id" }, nullable: true, onDelete: "SET NULL" },
  },
  indices: [
    { name: "idx_bug_checks_bug_created", columns: ["bugId", "createdAt"] },
    { name: "idx_bug_checks_project_created", columns: ["projectId", "createdAt"] },
  ],
});
