// types/testGuide.types.ts — mirrors server/modules/testGuide (content schema + DTOs).

export type TestGuideStatus = "draft" | "published"
export type TestGuideCheckStatus = "done" | "issue"
export type GuideItemKind = "pass" | "blocked" | "info"

export interface GuidePersona {
  key: string
  name: string
  login?: string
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

export interface TestGuideListItem {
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

export interface TestGuide extends TestGuideListItem {
  content: TestGuideContent
  source: TestGuideSource | null
  myChecks: GuideCheckMark[]
  permissions: { canEdit: boolean; canManage: boolean; canTick: boolean }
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
