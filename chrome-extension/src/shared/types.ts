// src/shared/types.ts
// The parts of the ServiceDesk4u API the Chrome extension uses, and the shapes
// passed between the extension's own pieces.

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
}

export interface Me {
  id: string;
  name: string;
  email: string;
}

export interface Project {
  id: string;
  name: string;
}

// ── My work ──────────────────────────────────────────────────────────────────

export type WorkKind = "ticket" | "bug" | "feature_request" | "it_request" | "guide";
export type WorkState = "open" | "waiting" | "done";

export interface WorkKindCounts {
  kind: WorkKind;
  open: number;
  waiting: number;
  done: number;
}

export interface WorkSummary {
  assigned: WorkKindCounts[];
  reported: WorkKindCounts[];
}

export interface WorkItem {
  kind: WorkKind;
  state: WorkState;
  id: string;
  code: string | null;
  title: string;
  status: string;
  projectId: string | null;
  projectName: string | null;
  createdAt: string;
  updatedAt: string;
  steps: { done: number; total: number } | null;
  testers: { done: number; total: number } | null;
  dueDate: string | null;
}

// ── Testing guides ───────────────────────────────────────────────────────────

export type GuideItemKind = "pass" | "blocked" | "info";

export interface GuideItem {
  action: string;
  expected?: string;
  kind: GuideItemKind;
  sourceRef?: string;
}

export interface GuideCheck {
  id: string;
  title: string;
  persona?: string;
  context?: string;
  items: GuideItem[];
}

export interface GuideSection {
  id: string;
  title: string;
  estimatedMinutes?: number;
  intro?: string;
  checks: GuideCheck[];
}

export interface GuidePersona {
  key: string;
  name: string;
  login?: string;
  password?: string;
  role?: string;
  purpose?: string;
}

export interface GuideContent {
  intro?: string;
  personas: GuidePersona[];
  setup: { links: { label: string; url: string }[]; preconditions: string[]; warnings: string[]; resetInstructions?: string };
  knownBehaviours: string[];
  suspectedIssues: { title: string; detail: string }[];
  reportChecklist: string[];
  sections: GuideSection[];
}

export interface GuideDrift {
  checkedAt: string;
  changedFiles: string[];
  affectedChecks: string[];
}

export interface GuideProgress {
  done: number;
  issues: number;
  total: number;
}

export interface GuideListItem {
  id: string;
  projectId: string;
  title: string;
  status: "draft" | "published";
  checkCount: number;
  drift: GuideDrift | null;
  myProgress: GuideProgress | null;
  canEdit: boolean;
}

export type CheckStatus = "done" | "issue";

export interface CheckRow {
  checkId: string;
  status: CheckStatus;
  note: string | null;
  bugId: string | null;
  featureRequestId: string | null;
  updatedAt: string;
}

export interface GuideDetail {
  id: string;
  projectId: string;
  title: string;
  feature: string | null;
  status: "draft" | "published";
  content: GuideContent;
  drift: GuideDrift | null;
  myChecks: CheckRow[];
  permissions: { canEdit: boolean; canManage: boolean; canAssign: boolean; canTick: boolean };
}

// ── Bugs ─────────────────────────────────────────────────────────────────────

export const BUG_SEVERITIES = ["Trivial", "Minor", "Major", "Critical"] as const;
export const BUG_PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;
export type BugSeverity = (typeof BUG_SEVERITIES)[number];
export type BugPriority = (typeof BUG_PRIORITIES)[number];

export interface BugItem {
  id: string;
  referenceCode: string;
  projectId: string;
  title: string;
  status: string;
}

export interface CreateBugBody {
  projectId: string;
  title: string;
  description: string;
  stepsToReproduce?: string[];
  expectedBehavior?: string;
  actualBehavior?: string;
  environment?: string;
  severity?: BugSeverity;
  priority?: BugPriority;
}

export type BugDraftField = "title" | "description" | "stepsToReproduce" | "expectedBehavior" | "actualBehavior" | "environment" | "severity" | "priority";

export interface BugDraftBody {
  projectId: string;
  roughDescription?: string;
  answers?: { question: string; answer: string }[];
  form: {
    title?: string;
    description?: string;
    stepsToReproduce?: string[];
    expectedBehavior?: string;
    actualBehavior?: string;
    environment?: string;
  };
  images?: { mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string }[];
}

export interface BugDraft {
  title: string;
  description: string;
  stepsToReproduce: string[];
  expectedBehavior: string;
  actualBehavior: string;
  environment: string;
  severity: BugSeverity | null;
  priority: BugPriority | null;
  severityReason: string;
  evidenceSuggestion: string;
  followUpQuestions: string[];
  needsConfirmation: BugDraftField[];
  imagesIgnored: boolean;
  creditsCharged: number;
}

export interface SimilarTicket {
  type: "bug" | "feature_request" | "feedback";
  id: string;
  projectId: string;
  referenceCode: string;
  title: string;
  status: string;
  score: number;
  occurrenceCount: number;
}

// ── What the extension records on a page ─────────────────────────────────────

export interface ConsoleEntry {
  t: number;
  level: "error" | "warn" | "exception" | "rejection";
  message: string;
  url: string;
}

export interface NetworkEntry {
  t: number;
  method: string;
  url: string; // query string and fragment removed
  status: number; // 0: no response (network error, blocked, cancelled)
  ms: number;
  error?: string;
}

export interface StepEntry {
  t: number;
  text: string;
  url: string;
}

export interface PageLog {
  console: ConsoleEntry[];
  network: NetworkEntry[];
  steps: StepEntry[];
}

// The raw events the content scripts send to the background.
export type RecorderEvent =
  | ({ kind: "console" } & ConsoleEntry)
  | ({ kind: "network" } & NetworkEntry)
  | ({ kind: "step" } & StepEntry);

// A testing-guide step a bug is being reported from.
export interface GuideContext {
  guideId: string;
  guideTitle: string;
  projectId: string;
  checkId: string;
  checkTitle: string;
  note: string;
  items: { action: string; expected?: string; kind: GuideItemKind }[];
}

export interface PageInfo {
  viewport: { width: number; height: number };
  screen: { width: number; height: number };
  devicePixelRatio: number;
  language: string;
}

// Everything the report page starts from: saved by the background when a
// capture is taken, read by report.html#<id>.
export interface Capture {
  id: string;
  createdAt: number;
  tabId: number | null;
  url: string;
  title: string;
  screenshot: string | null; // data: URL (PNG)
  screenshotError: string | null;
  browser: string; // "Chrome 131 · Windows 11"
  page: PageInfo | null;
  log: PageLog;
  recording: boolean; // the site had recording turned on
  guide: GuideContext | null;
  selectionText: string | null; // text the tester right-clicked to report

}
