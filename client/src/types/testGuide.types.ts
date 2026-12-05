// types/testGuide.types.ts — mirrors server/modules/testGuide (content schema + DTOs).

export type TestGuideStatus = "draft" | "published"
export type TestGuideCheckStatus = "done" | "issue"
export type GuideItemKind = "pass" | "blocked" | "info"

export interface GuidePersona {
  key: string
  name: string
  login?: string
  // Filled in by the developer on the web, never by the AI.
  password?: string
  role?: string
  purpose?: string
}

export interface GuideItem {
  action: string
  expected?: string
  kind: GuideItemKind
  sourceRef?: string
}

export interface GuideCheck {
  id: string
  title: string
  persona?: string
  context?: string
  items: GuideItem[]
  sourceRefs?: string[]
}

export interface GuideSection {
  id: string
  title: string
  estimatedMinutes?: number
  intro?: string
  checks: GuideCheck[]
}

export interface TestGuideContent {
  intro?: string
  personas: GuidePersona[]
  setup: {
    links: { label: string; url: string }[]
    preconditions: string[]
    warnings: string[]
    resetInstructions?: string
  }
  sections: GuideSection[]
  knownBehaviours: string[]
  suspectedIssues: { title: string; detail: string; sourceRef?: string }[]
  reportChecklist: string[]
}

export interface TestGuideSource {
  tool: string
  toolVersion?: string
  model?: string
  repository?: string
  branch?: string
  commitHash?: string
  prompt?: string
  files: string[]
}

// How far a tester is through the steps they were given.
export interface AssigneeProgress {
  done: number
  issues: number
  total: number
}

// Someone asked to test the guide: all of it (sectionIds null) or some sections.
export interface GuideAssignee {
  userId: string
  name: string
  sectionIds: string[] | null
  dueDate: string | null // YYYY-MM-DD
  progress: AssigneeProgress
}

export interface TestGuideSummary {
  id: string
  projectId: string
  title: string
  feature: string | null
  status: TestGuideStatus
  checkCount: number
  createdById: string
  createdByName: string | null
  publishedAt: string | null
  createdAt: string
  updatedAt: string
  // The last check for code changes (from the VS Code extension), if any.
  drift: GuideDrift | null
  sourceCommit: string | null
  sourceRepository: string | null
}

export interface TestGuideListItem extends TestGuideSummary {
  assigneeCount: number
  // Set when the signed-in user was asked to test this guide.
  myAssignment: { sectionIds: string[] | null; dueDate: string | null } | null
  myProgress: AssigneeProgress | null
  // Whether the signed-in user may edit or delete this guide.
  canEdit: boolean
  // Whether they may publish it or move it back to draft (missing from older servers).
  canPublish?: boolean
}

export interface GuideDrift {
  checkedAt: string
  baseCommit: string | null
  headCommit: string
  branch: string | null
  changedFiles: string[]
  affectedChecks: string[]
}

export interface GuideCheckMark {
  checkId: string
  status: TestGuideCheckStatus
  note: string | null
  // The bug / feature request filed from this step.
  bugId: string | null
  featureRequestId: string | null
  updatedAt: string
}

export interface TestGuide extends TestGuideSummary {
  content: TestGuideContent
  source: TestGuideSource | null
  myChecks: GuideCheckMark[]
  assignees: GuideAssignee[]
  permissions: { canEdit: boolean; canManage: boolean; canAssign: boolean; canTick: boolean }
}

// One person in an "assign testers" request. sectionIds null: the whole guide.
export interface GuideAssigneeInput {
  userId: string
  sectionIds: string[] | null
  dueDate: string | null
}

export interface GuideProgressRow extends GuideCheckMark {
  userId: string
  userName: string
}

export interface CreateTestGuidePayload {
  projectId: string
  title: string
  feature?: string | null
  // Raw JSON from a file — validated by the server.
  content: unknown
  source?: unknown
}

// A guide with a step a bug was filed from.
export interface GuideForBug {
  guideId: string
  title: string
  status: TestGuideStatus
  checkId: string
}

// Release readiness across the project's published guides.
export type ReadinessVerdict = "ready" | "at_risk" | "not_ready" | "no_data"

export interface Readiness {
  verdict: ReadinessVerdict
  reasons: string[]
  totals: { checks: number; passed: number; failing: number; retest: number; untested: number }
  guides: { id: string; title: string; checks: number; passed: number; failing: number; retest: number; untested: number }[]
  problems: {
    guideId: string
    guideTitle: string
    checkId: string
    checkTitle: string
    state: "failing" | "retest"
    note: string | null
    bug: { id: string; referenceCode: string; title: string; status: string; severity: string } | null
  }[]
  testers: {
    userId: string
    name: string
    marks: number
    issues: number
    lastAt: string | null
    assignedGuides: number
  }[]
}

export interface ReadinessSummary {
  readiness: Readiness
  summary: {
    verdict: "ready" | "at_risk" | "not_ready"
    headline: string
    summary: string
    risks: { title: string; detail: string }[]
    nextSteps: string[]
  } | null
  model: string
  creditsCharged: number
}

export interface GuideFromSpecPayload {
  projectId: string
  request?: string
  spec: string
  specName?: string
  images?: { mimeType: "image/jpeg"; data: string }[]
}
