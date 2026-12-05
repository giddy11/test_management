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
  testCaseId?: string;
  testRunId?: string;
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
  run: RunContext | null;
  // Adding evidence to a bug that already exists (a fix that didn't work),
  // instead of filing a new one.
  evidenceFor: EvidenceTarget | null;
  fullPage: boolean; // the screenshot is the whole page, not just the visible part
  // rrweb events (JSON) from the last 30–60 seconds, when replay is on.
  replay: string | null;
  replayInfo: { events: number; seconds: number } | null;
}

// A test-case run result a bug is being reported from.
export interface RunContext {
  runId: string;
  runName: string;
  projectId: string;
  resultId: string;
  testCaseId: string;
  caseTitle: string;
  actualResult: string;
  steps: string[];
  expected: string | null;
}

export interface EvidenceTarget {
  kind: "bug";
  id: string;
  projectId: string;
  referenceCode: string;
  title: string;
  note: string; // why it's still broken
}

// A starting point for create.html.
export interface Draft {
  id: string;
  kind: "feature" | "it";
  selection: string;
  url: string;
  title: string;
  createdAt: number;
}

// ── v2: notifications, reviews, tickets, IT requests, test runs ─────────────

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown> | null;
  read: boolean;
  createdAt: string;
}

export interface BugDetail {
  id: string;
  referenceCode: string;
  projectId: string;
  title: string;
  description: string;
  stepsToReproduce: string[];
  expectedBehavior: string | null;
  actualBehavior: string | null;
  environment: string | null;
  severity: string;
  priority: string;
  status: string;
  assignedTo: { id: string; name: string } | null;
  reportedBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface Attachment {
  id: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface FeatureRequestItem {
  id: string;
  referenceCode: string;
  projectId: string;
  title: string;
  description: string;
  status: string;
  adminResponse: string | null;
}

export interface FeatureDraft {
  title: string;
  category: string;
  description: string;
  evidenceSuggestion: string;
  followUpQuestions: string[];
  needsConfirmation: string[];
  creditsCharged?: number;
}

export interface TicketItem {
  id: string;
  ticketCode: string;
  projectId: string;
  type: string;
  channel: string;
  title: string;
  description: string;
  submitterName: string;
  status: string; // logged | acknowledged | assigned | investigating | resolved | closed
  severity: string | null;
  clientCompanyName: string | null;
  escalatedAt: string | null;
  adminResponse: string | null;
  assignees: { id: string; name: string }[];
  canManage: boolean | null;
  createdAt: string;
}

export const TICKET_STATUSES = ["logged", "acknowledged", "assigned", "investigating", "resolved", "closed"] as const;

export interface TicketDiagnosis {
  id: string;
  diagnosis: string;
  confidence: string;
  summary: string;
  createdAt: string;
  report: {
    agent?: {
      headline: string;
      summary: string;
      customerReply: string;
      workaround: string;
      nextStep: string;
      bugDraft: { title: string; description: string; stepsToReproduce: string[]; expectedBehavior: string; actualBehavior: string; severity: BugSeverity; priority: BugPriority } | null;
    };
  };
}

export type FormFieldType = "text" | "textarea" | "number" | "date" | "select" | "multiselect" | "checkbox";
export interface CatalogField {
  key: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  options?: string[];
  helpText?: string | null;
}
export interface CatalogItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  formSchema: CatalogField[];
  needsApproval: boolean;
}
export interface CatalogCategory {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  items: CatalogItem[];
}

export type RequestPriority = "low" | "medium" | "high" | "critical";
export interface ServiceRequest {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  priority: RequestPriority;
  status: string;
  item: { name: string; categoryName: string; needsApproval: boolean };
  requester: { id: string; name: string; email: string };
  requestedFor: { name: string } | null;
  formValues: Record<string, unknown>;
  businessJustification: string | null;
  overdue: string | null;
  approvalDueAt: string | null;
  infoRequestedAt: string | null;
  createdAt: string;
  submittedAt: string | null;
}
export interface IntakeSuggestion {
  itemId: string | null;
  title: string;
  description: string;
  formValues: Record<string, string | number | boolean | string[]>;
  priority: RequestPriority;
  missingInfo: string[];
  reason: string;
}

export interface TestRun {
  id: string;
  name: string;
  projectId: string;
  status: string;
  createdByName: string | null;
  testers: unknown[];
  createdAt: string;
}

export type ResultStatus = "pass" | "fail" | "blocked" | "skipped";
export interface RunResult {
  id: string;
  runId: string;
  testCaseId: string;
  caseTitle: string | null;
  caseDescription: string | null;
  casePriority: string | null;
  caseSteps: string[] | null;
  caseExpectedResult: string | null;
  status: ResultStatus | null;
  actualResult: string | null;
  notes: string | null;
}
