// types/bugCheck.types.ts — results the VS Code extension's bug runner records
// on a bug (server/modules/bugAgent).

export type BugCheckKind = "investigate" | "test" | "regression" | "fix" | "verify" | "setup"

export type BugCheckOutcome =
  | "reproduced"
  | "suspected"
  | "not_reproduced"
  | "inconclusive"
  | "test_passed"
  | "test_failed"
  | "no_tests"
  | "error"
  | "fix_applied"
  | "fix_verified"
  | "fix_failed"
  | "fix_rejected"
  | "no_change"
  | "verified"
  | "not_verified"

export interface BugCheckRun {
  runner: string
  command: string
  path: string
  pattern: string
  started: boolean
  exitCode: number | null
  executed: number
  passed: number
  failed: number
  skipped: number
  durationMs: number
  error?: string
  failures: { name: string; message: string; file: string | null; line: number | null }[]
}

// What the extension sends as a check's report. Every part is optional: it
// comes from a client, so the UI reads it defensively.
export interface BugCheckReport {
  agent?: {
    summary?: string
    reproduction?: "confirmed" | "not_reproduced" | "suspected" | "not_attempted"
    reproductionDetail?: string
    rootCause?: string
    files?: { path: string; line: number | null; why: string }[]
    flow?: string[]
    coverage?: string
    recommendedFix?: string
    sideEffects?: string[]
    regressionTests?: { runner: string; path: string; name: string }[]
    needsManual?: boolean
    manualReason?: string
    // The same check written as a manual test case, for the project's suites.
    testCase?: BugTestCaseDraft | null
  } | null
  warnings?: string[]
  runs?: BugCheckRun[]
  changes?: { path: string; kind: "create" | "edit"; applied: boolean }[]
  filesRead?: string[]
  steps?: number
  stoppedBecause?: string
}

export interface BugCheck {
  id: string
  bugId: string
  kind: BugCheckKind
  outcome: BugCheckOutcome
  summary: string
  report: BugCheckReport
  repository: string | null
  branch: string | null
  commitHash: string | null
  toolVersion: string | null
  durationMs: number | null
  createdAt: string
  user: { id: string; name: string } | null
}

// The latest check of one kind on one bug, for the bug list.
export interface LatestBugCheck {
  bugId: string
  kind: BugCheckKind
  outcome: BugCheckOutcome
  summary: string
  createdAt: string
  userName: string | null
}

export interface BugTestCaseDraft {
  title: string
  steps: string[]
  expectedResult: string
  priority: "Low" | "Medium" | "High" | "Critical"
}

// A test case saved from a bug's check (POST /bug-agent/bugs/:bugId/test-case).
export interface SavedBugTestCase {
  id: string
  title: string
  suiteId: string
  projectId: string
  status: string
  linked: boolean
}
