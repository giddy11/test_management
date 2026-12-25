// types/ai.types.ts — mirrors the server's AI DTOs (server/modules/ai/dto/ai.dto.ts).

export const AI_PROVIDERS = [
  { id: "anthropic", label: "Anthropic", pricingUrl: "https://www.anthropic.com/pricing#api" },
  { id: "openai", label: "OpenAI", pricingUrl: "https://openai.com/api/pricing/" },
  { id: "gemini", label: "Google Gemini", pricingUrl: "https://ai.google.dev/gemini-api/docs/pricing" },
  { id: "ollama", label: "Ollama", pricingUrl: "https://ollama.com/pricing" },
] as const

export type AiProviderId = (typeof AI_PROVIDERS)[number]["id"]

export const providerLabel = (id: AiProviderId) => AI_PROVIDERS.find((p) => p.id === id)?.label ?? id

// Mirrors AI_FEATURES in server/modules/ai/domain/features.ts — keep in step.
export const AI_FEATURES = [
  {
    id: "bug_report_draft",
    label: "Bug report drafts",
    description: "Turns a rough description into a structured bug report, and suggests bug descriptions.",
  },
  {
    id: "feature_request_draft",
    label: "Feature request drafts",
    description: "Turns a rough idea into a clear feature request with acceptance criteria.",
  },
  {
    id: "service_request_intake",
    label: "IT request suggestions",
    description: "On the IT request portal, suggests the catalog item and fills in its form from a description.",
  },
  {
    id: "service_request_triage",
    label: "IT request triage",
    description: "Gives approvers and IT an advisory summary, risks and missing information for a request.",
  },
  {
    id: "test_guide_agent",
    label: "Testing guide generator",
    description:
      "Reads a codebase from the ServiceDesk4u VS Code extension and writes a step-by-step testing guide. Priced per step — one guide takes many steps.",
  },
  {
    id: "test_guide_from_spec",
    label: "Testing guides from a spec",
    description: "Writes a testing guide from a written spec or PRD and design screenshots, in the web app.",
  },
  {
    id: "release_readiness",
    label: "Release readiness",
    description: "Reads the project's testing-guide results and says whether the release is ready to ship, with the risks.",
  },
  {
    id: "bug_agent",
    label: "Bug investigation (VS Code)",
    description:
      "From the ServiceDesk4u VS Code extension: investigates a reported bug in the code, runs its tests, writes regression tests and proposes fixes. Priced per step.",
  },
  {
    id: "feature_agent",
    label: "Feature analysis (VS Code)",
    description:
      "From the ServiceDesk4u VS Code extension: reads the code and rates how worth building a feature request is, with a plan. Read-only. Priced per step.",
  },
  {
    id: "ticket_agent",
    label: "Ticket diagnosis (VS Code)",
    description:
      "From the ServiceDesk4u VS Code extension: reads the code to work out what a customer ticket really is, and drafts the reply. Read-only; the customer's contact details are never sent. Priced per step.",
  },
  {
    id: "chat_agent",
    label: "AI chat (VS Code)",
    description:
      "From the ServiceDesk4u VS Code extension: a chat that reads the developer's code, answers questions about it and makes the changes they ask for. Every change is shown to them as a diff, and none is committed. Runs no commands or tests. Priced per step.",
  },
  {
    id: "test_case_draft",
    label: "Test cases from the browser (Chrome, Edge)",
    description:
      "From the ServiceDesk4u browser extension for Chrome and Edge: turns a recorded flow, or the notes from an exploratory testing session, into test cases to review and save.",
  },
  {
    id: "customer_report_draft",
    label: "Customer reports from the browser (Chrome, Edge)",
    description:
      "For your customers, without an account: in the ServiceDesk4u browser extension, writes up their bug, feature request or complaint about your product from their own words, screenshot and the page's errors. Runs on the organisation's key only, where the project lets customers report from the extension.",
  },
  {
    id: "failure_explain",
    label: "Explain a failed request or console error",
    description:
      "In the request inspector on a bug or ticket, and in the extension's developer inspector: reads a failed request (what was sent, the answer, the errors after it and the tester's steps) or a console error with its stack, and says the likely cause, which side to fix, where to look and how to confirm it, with a prompt for your coding agent.",
  },
  {
    id: "flow_video_guide",
    label: "User flows from flow videos",
    description:
      "On a flow video that has a transcript, writes the user flow: it cleans up what the presenter said (filler, misheard words) into short, ordered steps, and lists what it had to guess so you can check it. Saved on the video.",
  },
  {
    id: "flow_video_narration",
    label: "AI voices for flow videos",
    description: "Reads a flow video's transcript aloud, so the video can be played in another voice. Runs on a Google Gemini key, with a speech model the server chooses.",
    // Not a chat model, so it isn't among the models to choose from (AiFeatureModels leaves it out).
    speech: true,
  },
  {
    id: "browser_test_agent",
    label: "Run test cases with AI (Chrome, Edge)",
    description:
      "From the ServiceDesk4u browser extension: carries out a test case on the real app in the tester's own tab, one action at a time, and says whether it passed. Sees the page's text and, if the tester allows it, screenshots. Priced per step; works best with a capable model that can see images.",
  },
  {
    id: "announcement_draft",
    label: "Announcements",
    description: "On the Announcements page: finishes the site-wide banner from a few words, turns rough release notes into what's-new updates, and suggests updates from what changed in the last 24 hours.",
    // Only the platform owner can publish these, so nobody else is offered a model for it (AiFeatureModels).
    permission: "announcement.manage",
  },
] as const

export type AiFeature = (typeof AI_FEATURES)[number]["id"]

// "org" = the organisation's keys (ai.managekeys); "own" = the caller's (ai.ownkey).
export type AiKeyScope = "org" | "own"

export type AiModelTier = "capable" | "balanced" | "fast"

export interface AiModelInfo {
  id: string
  label: string
  tier?: AiModelTier | null
}

export interface AiCredential {
  id: string
  provider: AiProviderId
  providerLabel: string
  // The owner's own label, to tell several keys apart.
  name: string | null
  model: string
  chatModel: string | null
  featureModels: Partial<Record<AiFeature, string>>
  // Starred on this key: one-click switches, and listed first in model pickers.
  favoriteModels: string[]
  baseUrl: string | null
  keyLast4: string
  isActive: boolean
  updatedAt: string
}

// What one model did on one saved key today.
export interface AiKeyUsage {
  keyId: string
  model: string
  requests: number
  failed: number
  tokens: number
  lastUsedAt: string
  // When it hit its quota or rate limit, unless it has answered since.
  limitedAt: string | null
}

// Mirrors the limit in server/modules/ai/validators/ai.schema.ts.
export const MAX_FAVORITE_MODELS = 8

export interface AiCredentialList {
  // false when the server has no AI_KEYS_SECRET: keys can't be saved.
  storageReady: boolean
  keys: AiCredential[]
}

export interface SaveAiKeyPayload {
  apiKey?: string
  name?: string | null
  model: string
  chatModel?: string | null
  baseUrl?: string | null
  makeActive?: boolean
}

export interface ListAiModelsPayload {
  apiKey?: string
  baseUrl?: string | null
}

export interface AiStatus {
  available: boolean
  source: "user" | "organization" | null
  provider: AiProviderId | null
  providerLabel: string | null
  model: string | null
  storageReady: boolean
  // The person's token balance; null = the organisation doesn't meter AI use.
  credits: { balance: number } | null
}

// ── Drafts ────────────────────────────────────────────────────────────────────

// Common to every draft: which model wrote it and how many tokens it used
// (creditsCharged keeps its name so older VS Code extensions keep working).
export interface AiDraftMeta {
  provider: AiProviderId
  model: string
  creditsCharged: number
}

// ── The assistant (whole-form drafts) ─────────────────────────────────────────

export interface FollowUpAnswer {
  question: string
  answer: string
}

// What every assistant draft carries besides the form's own fields.
export interface AssistantDraftExtras extends AiDraftMeta {
  evidenceSuggestion: string
  followUpQuestions: string[]
  // Fields that are the AI's suggestion rather than what the user said.
  needsConfirmation: string[]
}

export const BUG_SEVERITY_VALUES = ["Trivial", "Minor", "Major", "Critical"] as const
export const BUG_PRIORITY_VALUES = ["Low", "Medium", "High", "Urgent"] as const

export interface BugReportDraft extends AssistantDraftExtras {
  // The model couldn't read the screenshots and answered without them.
  imagesIgnored?: boolean
  title: string
  description: string
  stepsToReproduce: string[]
  expectedBehavior: string
  actualBehavior: string
  environment: string
  severity: (typeof BUG_SEVERITY_VALUES)[number] | null
  priority: (typeof BUG_PRIORITY_VALUES)[number] | null
  severityReason: string
}

export interface BugReportDraftPayload {
  projectId: string
  roughDescription?: string
  answers?: FollowUpAnswer[]
  form: {
    title?: string
    description?: string
    stepsToReproduce?: string[]
    expectedBehavior?: string
    actualBehavior?: string
    environment?: string
  }
  testCaseId?: string
  suiteId?: string
  bugId?: string
  // Up to 2 screenshots for the AI to read (lib/screenshots.ts).
  images?: { mimeType: "image/jpeg"; data: string }[]
}

export interface FeatureRequestDraft extends AssistantDraftExtras {
  title: string
  category: string
  sections: {
    problemStatement: string
    proposedSolution: string
    businessJustification: string
    expectedOutcome: string
    acceptanceCriteria: string[]
  }
  // The sections as headed Markdown, ready for the Description box.
  description: string
}

export interface FeatureRequestDraftPayload {
  projectId: string
  roughDescription?: string
  answers?: FollowUpAnswer[]
  form: { title?: string; description?: string; category?: string }
  suiteId?: string
  requestId?: string
}

// ── Announcements (the platform owner's page) ─────────────────────────────────

export interface BannerDraftPayload {
  // What's in the Message box so far.
  message: string
  // What the AI already wrote for these words, when asked for another version.
  passedOver?: string[]
  // The admin's own date and time, as text.
  localTime?: string
}

export interface BannerDraft extends AiDraftMeta {
  message: string
  durationMinutes: number
  audience: "all" | "admins"
  // What to add or check, e.g. a start time that wasn't given. "" when nothing.
  note: string
}

export interface AnnouncementDraftPayload {
  roughDescription?: string
  answers?: FollowUpAnswer[]
  // The updates already in the form, in order. audience: only when the admin chose it.
  updates?: { title?: string; body?: string; audience?: "all" | "admins" | "custom" }[]
}

export interface DraftedUpdate {
  // Which update of the payload this rewrites (1, 2, 3…); 0 = a new one.
  from: number
  title: string
  body: string
  audience: "all" | "admins"
}

export interface AnnouncementDraft extends AiDraftMeta {
  updates: DraftedUpdate[]
  // Notes that didn't become an update: nobody using the app would notice them.
  leftOut: string[]
  followUpQuestions: string[]
}

// An update the AI suggests from what changed in the app in the last 24 hours.
export interface SuggestedUpdate {
  title: string
  body: string
  audience: "all" | "admins"
  // The changes it is about, as they're called on GitHub.
  from: { title: string; url: string }[]
}

export interface UpdateSuggestions extends AiDraftMeta {
  updates: SuggestedUpdate[]
  // What it didn't suggest anything for, with the reason.
  leftOut: string[]
  // The newest change it read (its sha).
  upTo: string
}

// ── Explain a failed request (request inspector) ─────────────────────────────

export interface FailureExplainPayload {
  projectId: string
  request: {
    method: string
    url: string
    status: number
    ms: number
    error?: string
    sent?: string
    sentCut?: boolean
    answer?: string
    answerCut?: boolean
  }
  consoleErrors?: string[]
  otherRequests?: string[]
  steps?: string[]
  ticket?: { title?: string; description?: string }
  page?: string
  browser?: string
}

// ── Explain a console error (the AI error detective) ─────────────────────────

export interface ErrorExplainPayload {
  projectId: string
  error: { level: "error" | "warn" | "exception" | "rejection"; message: string; count: number; cut?: boolean }
  likelyRequest?: string
  otherErrors?: string[]
  otherRequests?: string[]
  steps?: string[]
  ticket?: { title?: string; description?: string }
  page?: string
  browser?: string
}

export type FailureSide = "frontend" | "backend" | "both" | "network" | "unclear"

export interface FailureExplanation extends AiDraftMeta {
  summary: string
  likelyCause: string
  side: FailureSide
  confidence: "high" | "medium" | "low"
  evidence: string[]
  whereToLook: string[]
  suggestedFix: string
  howToConfirm: string[]
  regressionTest: string
}

// ── Usage report ──────────────────────────────────────────────────────────────

export type AiUsagePeriod = 7 | 30 | 90

export interface AiUsageReport {
  days: AiUsagePeriod
  since: string
  totals: {
    requests: number
    failed: number
    people: number
    ownKeyRequests: number
    teamSize: number
    failureRate: number // percent
    adoptionRate: number // percent of the team
  }
  byFeature: {
    feature: string
    requests: number
    succeeded: number
    failed: number
    avgMs: number | null
    p95Ms: number | null
    inputTokens: number
    outputTokens: number
    people: number
  }[]
  byDay: { day: string; requests: number; failed: number }[]
  errors: { errorKind: string; count: number }[]
}

// ── Tokens ───────────────────────────────────────────────────────────────────

export type AiCreditTransactionType = "grant" | "adjustment" | "usage" | "refund" | "purchase"

export interface AiCreditHistoryEntry {
  id: string
  type: AiCreditTransactionType
  amount: number
  balanceAfter: number
  feature: string | null
  note: string | null
  projectName: string | null
  usedByName: string | null
  createdAt: string
}

export interface AiCreditsSummary {
  // false = the organisation doesn't meter AI use; AI on its key is free.
  metered: boolean
  balance: number
  history: AiCreditHistoryEntry[]
}

export interface AiCreditAccount {
  userId: string
  name: string
  email: string
  balance: number
}

// The organisation at a glance (ai.managecredits).
export interface AiCreditsOrgSummary {
  metered: boolean
  // Tokens still held by everyone on the team, added up.
  totalBalance: number
  // This calendar month.
  usedThisMonth: number
  givenThisMonth: number
}

export interface GrantAiCreditsPayload {
  userId: string
  amount: number
  note?: string | null
}

export const formatTokens = (n: number) => `${n.toLocaleString("en-US")} token${Math.abs(n) === 1 ? "" : "s"}`

export const featureLabel = (id: string | null) =>
  AI_FEATURES.find((f) => f.id === id)?.label ?? id ?? ""

// How a saved key reads in lists and pickers. An unnamed key is just its
// provider, unless there is another of that provider to tell it apart from.
export function aiKeyLabel(key: AiCredential, all: AiCredential[]): string {
  if (key.name) return `${key.providerLabel} · ${key.name}`
  if (!all.some((k) => k.id !== key.id && k.provider === key.provider)) return key.providerLabel
  return `${key.providerLabel} · ${key.keyLast4 ? `…${key.keyLast4}` : key.baseUrl}`
}

// Ollama Cloud — the default server when no address is given.
export const OLLAMA_CLOUD = "https://ollama.com"
