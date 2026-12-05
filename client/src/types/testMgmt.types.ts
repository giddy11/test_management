// types/testMgmt.types.ts — suites, cases, runs, results, attachments + dashboard.
import type { TcPriority, TcStatus, RunStatus, ResultStatus } from "@/lib/enums"

// ── Test Suites ────────────────────────────────────────────────────────────────
export interface TestSuite {
  id: string
  name: string
  description: string | null
  projectId: string
  caseCount: number
  createdAt: string
}
export interface CreateSuitePayload {
  name: string
  description?: string
  projectId: string
}
export interface UpdateSuitePayload {
  name?: string
  description?: string | null
}

// ── Test Cases ─────────────────────────────────────────────────────────────────
export interface TestCase {
  id: string
  title: string
  description: string | null
  steps: string[]
  expectedResult: string
  priority: TcPriority
  status: TcStatus
  suiteId: string
  assignees: { id: string; name: string; email: string }[]
  tags: string[]
  deadline: string | null
  attachmentCount: number
  latestResultStatus: ResultStatus | "pending" | null
  createdAt: string
}
export interface CreateCasePayload {
  title: string
  description?: string
  steps: string[]
  expectedResult: string
  priority: TcPriority
  status?: TcStatus
  suite: string
  tags?: string[]
}
export interface UpdateCasePayload {
  title?: string
  description?: string | null
  steps?: string[]
  expectedResult?: string
  priority?: TcPriority
  status?: TcStatus
  tags?: string[]
}

// ── Test Runs ──────────────────────────────────────────────────────────────────
export interface RunSummary {
  total: number
  pass?: number
  fail?: number
  blocked?: number
  skipped?: number
  pending?: number
}
export interface TestRun {
  id: string
  name: string
  projectId: string
  suiteId: string
  status: RunStatus
  createdById: string
  createdByName: string | null
  testers: string[]
  createdAt: string
  summary?: RunSummary
}
export interface CreateRunPayload {
  name: string
  projectId: string
  suiteId: string
}

// ── Test Run Results ─────────────────────────────────────────────────────────────
export interface TestRunResult {
  id: string
  runId: string
  testCaseId: string
  caseTitle: string | null
  caseDescription: string | null
  casePriority: string | null
  caseSteps: string[] | null
  caseExpectedResult: string | null
  caseTags: string[] | null
  status: ResultStatus | null
  actualResult: string | null
  notes: string | null
  executedById: string | null
  executedAt: string | null
}
export interface RecordResultPayload {
  status?: ResultStatus | null // null clears the result
  actualResult?: string | null
  notes?: string | null
}

// ── Test Case Notes ────────────────────────────────────────────────────────────
// A running thread on the case itself. Distinct from TestRunResult.notes, which
// belong to one execution of the case.
export interface TestCaseNote {
  id: string
  testCaseId: string
  body: string
  authorId: string | null
  authorName: string | null
  createdAt: string
}

// A note recorded during a run, shown read-only on the case detail page.
export interface CaseRunNote {
  id: string
  runId: string
  runName: string
  status: ResultStatus | null
  notes: string
  executedById: string | null
  executedByName: string | null
  executedAt: string | null
}

// ── Attachments ────────────────────────────────────────────────────────────────
export interface Attachment {
  id: string
  testCaseId: string
  fileName: string
  fileUrl: string
  mimeType: string
  fileSizeBytes: number
  createdAt: string
}

// ── Import ─────────────────────────────────────────────────────────────────────
export interface ImportRow {
  title: string
  description?: string
  steps: string[]
  expectedResult: string
  priority: TcPriority
  status: TcStatus
  tags?: string[]
}
export interface ImportRowError {
  row: number
  title?: string
  issues: { field: string; message: string }[]
}
export interface ImportDuplicate {
  title: string
  id: string  // always a valid UUID — rows without IDs are rejected, not listed here
  reason: "duplicate in file" | "already exists in suite"
}
export interface ImportPreview {
  importId: string
  suiteId?: string
  totalRows: number
  skippedCount?: number
  duplicatesCount?: number
  rows: ImportRow[]
  skipped?: ImportRowError[]
  duplicates?: ImportDuplicate[]
}

// ── Dashboard ──────────────────────────────────────────────────────────────────
export interface Distribution {
  key: string
  count: number
}
export interface ProjectBreakdown {
  id: string
  name: string
  suiteCount: number
  caseCount: number
  guideCount?: number
}
export interface SuiteBreakdown {
  id: string
  name: string
  projectId: string
  caseCount: number
  pass: number
  fail: number
  blocked: number
  skipped: number
  pending: number
}
export interface TopPerformer {
  id: string
  name: string
  total: number
  // What the total is made of: run results recorded and guide steps ticked.
  runResults?: number
  guideSteps?: number
  passes: number
  failures: number
  passRate: number
}
export interface StatusBreakdown {
  total: number
  byStatus: Distribution[]
  byProject: { projectId: string; projectName: string; total: number; byStatus: Distribution[] }[]
}
// Where a guide's steps stand, by each step's latest mark from anyone:
// passed (Done), failing (an issue), retest (an issue whose bug is now fixed),
// untested (nobody has marked it).
export interface GuideStepCounts {
  checks: number
  passed: number
  failing: number
  retest: number
  untested: number
}
export interface DashboardGuide extends GuideStepCounts {
  id: string
  title: string
  feature: string | null
  projectId: string
  projectName: string
  testers: number // people who have ticked a step
  assignees: number // people asked to test it
  lastActivityAt: string | null
  needsUpdate: boolean // the code changed since it was written
}
export interface DashboardTestGuides {
  total: number
  published: number
  drafts: number
  needsUpdate: number
  testers: number
  steps: GuideStepCounts // across every published guide in scope
  passRate: number
  guides: DashboardGuide[] // the most recently tested few
}
export interface DashboardMyGuide {
  id: string
  title: string
  projectId: string
  projectName: string
  dueDate: string | null
  someSections: boolean // given some sections rather than the whole guide
  progress: { done: number; issues: number; total: number }
}
export interface DashboardOverview {
  totals: { projects: number; suites: number; cases: number; runs: number; guides?: number }
  caseStatus: Distribution[]
  casePriority: Distribution[]
  resultBreakdown: {
    pass: number
    fail: number
    blocked: number
    skipped: number
    pending: number
    total: number
  }
  passRate: number
  projectsBreakdown: ProjectBreakdown[]
  suitesBreakdown: SuiteBreakdown[]
  // Admin-only sections — omitted from the payload for regular users.
  topPerformers?: TopPerformer[]
  featureRequests?: StatusBreakdown
  bugs?: StatusBreakdown
  // Optional so an older server's payload still renders.
  testGuides?: DashboardTestGuides
  myGuides?: DashboardMyGuide[]
}

export interface RecentRun {
  id: string
  name: string
  status: RunStatus
  projectId: string
  projectName: string
  suiteId: string | null
  suiteName: string | null
  createdAt: string
  createdByName: string | null
  testers: string[]
  summary: RunSummary
}
