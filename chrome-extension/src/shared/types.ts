// src/shared/types.ts
// The parts of the ServiceDesk4u API the Chrome extension uses, and the shapes
// passed between the extension's own pieces.
import type { ClickTrace, StepEffects } from "../../../client/src/lib/browserLog";

export type { ClickTrace, StepEffects };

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
  // Where the project lives (set on its page in the web app): websites like
  // "app.example.com" or "*.example.com". Empty or missing (an older server) =
  // not set, and nothing is checked. See projectPlaces.ts.
  sites?: string[];
  repositories?: string[];
}

// GET /projects/match: the project a site belongs to. "listed": it lists the
// site; "history": the site's recent bugs were filed there; null: no idea.
export interface ProjectMatch {
  projectId: string | null;
  source: "listed" | "history" | null;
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
  severity?: string;
  assignedTo?: { id: string; name: string } | null;
  createdAt?: string;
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
  // A visual bug: the page, the viewport and what was marked on the screenshot
  // (CSS pixels from its top-left corner).
  visual?: VisualBugContext;
}

export interface VisualBugContext {
  page: string;
  viewport: { width: number; height: number };
  devicePixelRatio?: number;
  fullPage?: boolean;
  marks?: { kind: "box" | "arrow" | "pen" | "text"; x: number; y: number; width?: number; height?: number; text?: string }[];
}

// The visual bug report in one piece, as the AI drafted it.
export interface VisualBugReport {
  issue: string;
  page: string;
  viewport: string;
  expected: string;
  actual: string;
  evidence: string[];
  suggestedInvestigation: string[];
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
  // Older servers don't send these.
  evidence?: string[];
  suggestedInvestigation?: string[];
  visualReport?: VisualBugReport | null;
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
  // Short copies of what the page sent and what came back, with secret-looking
  // values hidden, kept only when Settings → Request and response copies asks.
  request?: string;
  requestCut?: boolean; // there was more than is kept
  response?: string;
  responseCut?: boolean;
}

export interface StepEntry {
  t: number;
  text: string;
  url: string;
  trace?: ClickTrace; // a click: the handler and components behind the element (pageHook.ts)
  effects?: StepEffects; // a click: what it did in the page, added 1.5 s later (clickEffects.ts)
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
  | ({ kind: "step" } & StepEntry)
  // pageHook.ts, just before a click reaches the page: what's behind the element (recorder.ts adds it to the click step).
  | { kind: "trace"; t: number; trace?: ClickTrace }
  // A click's effects, 1.5 s after it: from pageHook.ts keyed by the trace event's t; from recorder.ts by the step's t.
  | { kind: "effects"; t: number; effects: StepEffects }
  | { kind: "flow"; action: FlowActionEvent };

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
  // Recording was off, so the failed requests were read from the page's own
  // timing records when the capture was taken (no console errors that way).
  logFoundLater?: boolean;
  guide: GuideContext | null;
  selectionText: string | null; // text the tester right-clicked to report
  run: RunContext | null;
  // Adding evidence to a bug that already exists (a fix that didn't work),
  // instead of filing a new one.
  evidenceFor: EvidenceTarget | null;
  fullPage: boolean; // the screenshot is the whole page, not just the visible part
  // rrweb events (JSON) since recording was turned on (the last 30 minutes at
  // most), when replay is on.
  replay: string | null;
  replayInfo: { events: number; seconds: number } | null;
  // v3: a bug noted during an exploratory session, reported afterwards.
  sessionNote?: { sessionId: string; charter: string; text: string; projectId: string | null } | null;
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
  status: string; // logged | acknowledged | assigned | investigating | paused | resolved | closed
  severity: string | null;
  clientCompanyName: string | null;
  escalatedAt: string | null;
  adminResponse: string | null;
  assignees: { id: string; name: string }[];
  canManage: boolean | null;
  createdAt: string;
}

export const TICKET_STATUSES = ["logged", "acknowledged", "assigned", "investigating", "paused", "resolved", "closed"] as const;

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

// ── v3: accessibility scans ──────────────────────────────────────────────────

export type A11yImpact = "critical" | "serious" | "moderate" | "minor";

export interface A11yNode {
  target: string; // CSS selector ("iframe → inner" when inside a frame)
  html: string;
  failureSummary: string;
  rect: { x: number; y: number; w: number; h: number } | null; // in the screenshot's viewport, when visible
}

export interface A11yViolation {
  id: string; // axe rule id, e.g. "color-contrast"
  impact: A11yImpact | null;
  help: string;
  description: string;
  helpUrl: string;
  tags: string[];
  nodeCount: number;
  nodes: A11yNode[];
}

export interface A11yScan {
  id: string;
  createdAt: number;
  tabId: number | null;
  url: string;
  title: string;
  browser: string;
  screenshot: string | null;
  viewport: { width: number; height: number; dpr: number };
  violations: A11yViolation[];
  passes: number;
  incomplete: number;
  engine: string;
}

// ── Responsive layout check: the page at several widths ─────────────────────

export type LayoutProblemKind = "hscroll" | "overflow" | "clipped-text" | "wrap" | "unreachable" | "overlap" | "nav" | "missing" | "viewport";

export interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutNode {
  selector: string; // CSS selector (from the page's own document; shadow DOM and frames aren't checked)
  label: string; // what a person would call it: button “Sign in”
  html: string;
  note: string; // what's wrong with this one
  rect: LayoutRect | null; // in page coordinates (CSS px from the top-left of the page), at the problem's shotOf width
}

export interface LayoutProblem {
  id: string; // unique within the check: width, kind and the elements
  kind: LayoutProblemKind;
  width: number; // the width it happens at
  impact: A11yImpact;
  title: string;
  detail: string;
  nodes: LayoutNode[];
  nodeCount: number; // all of them; only the first few are kept in nodes
  shotOf?: number; // outline on this width's screenshot instead (something that's gone at `width`)
  compared?: boolean; // found by comparing widths (worked out again when a width is checked again)
}

// What one width's scan keeps to compare with the other widths.
export interface LayoutTracked {
  key: string; // CSS path: the same element (or the same one re-rendered) at every width
  selector: string;
  label: string;
  html: string;
  rect: LayoutRect;
}

export interface LayoutRaw {
  labels: (LayoutTracked & { lines: number })[]; // short labels, and how many lines each takes
  components: (LayoutTracked & { shown: boolean; parent: string | null })[];
  componentsCut: boolean; // more components than were listed
  navs: (LayoutTracked & { shown: boolean })[];
  hasMenuButton: boolean;
}

export interface LayoutWidth {
  width: number;
  height: number; // the viewport height used
  phone: boolean; // checked as a phone or tablet (touch, <meta name="viewport">)
  viewportWidth: number; // how wide the page is laid out (CSS px): `width`, or more on a phone page with no viewport tag
  pageWidth: number; // how wide the page's content is (more than viewportWidth: it scrolls sideways)
  pageHeight: number;
  screenshot: Blob | null; // the page from the top, stitched, 1 px per CSS px
  shotWidth: number;
  shotHeight: number;
  problems: LayoutProblem[];
  checkedAt: number;
  raw?: LayoutRaw;
  error?: string; // this width couldn't be checked
}

export interface LayoutScan {
  id: string;
  createdAt: number;
  tabId: number | null;
  url: string;
  title: string;
  browser: string;
  phone: boolean; // widths under PHONE_BELOW checked as phones and tablets
  widths: LayoutWidth[];
}

// ── v3: recorded flows (a test case from what you did) ──────────────────────

export type FlowActionKind = "navigate" | "click" | "fill" | "select" | "check" | "uncheck" | "press" | "expectText" | "expectUrl";

// How to find the element again. `css` always works; the rest give the
// exported tests locators that survive layout changes.
export interface FlowTarget {
  css: string;
  stable: boolean; // css comes from a test id, an id, a name or an aria-label, not from position
  testIdAttr?: string; // data-testid, data-cy, …
  testId?: string;
  role?: string; // button, link, textbox, checkbox, combobox, …
  name?: string; // accessible name
  label?: string; // a form field's label
  tag: string;
}

export interface FlowAction {
  id: string;
  t: number;
  kind: FlowActionKind;
  text: string; // the step as a person would write it
  target: FlowTarget | null;
  value?: string; // typed text, chosen option, key, expected text or path
  secret?: boolean; // a password: the value is never recorded
  url: string; // the page it happened on (no query string)
}

// What the recorder sends while a flow is being recorded.
export type FlowActionEvent = Omit<FlowAction, "id"> | { kind: "load"; t: number; url: string; title: string };

export interface Flow {
  id: string;
  createdAt: number;
  endedAt: number | null;
  tabId: number | null;
  startUrl: string;
  title: string;
  actions: FlowAction[];
}

// ── v3: exploratory testing sessions ────────────────────────────────────────

export type SessionNoteKind = "note" | "bug" | "question" | "idea";
export type SessionEventKind = SessionNoteKind | "start" | "step" | "page" | "error" | "request" | "shot" | "end";

export interface SessionEvent {
  id: string;
  t: number;
  kind: SessionEventKind;
  text: string;
  url?: string;
  shotId?: string;
  at?: number; // a step: the recorder's time for it, to add its effects to
  // A click: what it did (FR-20261208-417), its badge and the answers behind it.
  effect?: { verdict: "no-effect" | "failed" | "error" | "worked"; badge: string; facts: string[] };
}

export interface ExploreSession {
  id: string;
  createdAt: number;
  endedAt: number | null;
  charter: string;
  timeboxMin: number;
  projectId: string | null;
  windowId: number | null;
  autoShots: boolean;
  events: SessionEvent[];
  shotCount: number;
  dropped: number; // events not kept once the timeline was full
  browser: string;
}

export interface SessionShot {
  id: string;
  createdAt: number;
  sessionId: string;
  url: string;
  dataUrl: string; // JPEG
}

// ── v3: test cases ──────────────────────────────────────────────────────────

export const TEST_CASE_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
export type TestCasePriority = (typeof TEST_CASE_PRIORITIES)[number];

export interface TestSuite {
  id: string;
  name: string;
  caseCount: number;
}

export interface CreateTestCaseBody {
  suite: string;
  title: string;
  description?: string;
  steps: string[];
  expectedResult: string;
  priority: TestCasePriority;
  tags?: string[];
}

export interface DraftedTestCase {
  title: string;
  description: string;
  steps: string[];
  expectedResult: string;
  priority: TestCasePriority;
  tags: string[];
  basedOn: string;
}

export interface TestCaseDraft {
  cases: DraftedTestCase[];
  followUpQuestions: string[];
  creditsCharged: number;
}

export interface TestCaseDraftBody {
  projectId: string;
  suiteId?: string;
  source: "flow" | "session";
  steps?: string[];
  notes?: string;
  intent?: string;
  pageTitle?: string;
  pageAddress?: string;
}

// ── v4: running a test case with AI ──────────────────────────────────────────

export type BrowserActionKind = "click" | "type" | "select" | "press" | "scroll" | "navigate" | "wait" | "finish";
export type BrowserVerdict = "pass" | "fail" | "blocked";

// One action the agent asked for (server: modules/ai/domain/browserTestAgent.ts).
export interface BrowserStep {
  thought: string;
  caseStep: number;
  action: BrowserActionKind;
  ref: number;
  text: string;
  key: "" | "Enter" | "Tab" | "Escape";
  direction: "down" | "up";
  url: string;
  irreversible: boolean;
  verdict: BrowserVerdict | null;
  actual: string;
  summary: string;
}

// What was done, sent back with every request so the agent knows where it is.
export interface BrowserHistoryEntry {
  action: BrowserActionKind;
  caseStep: number;
  ref: number;
  label: string;
  text: string;
  key: string;
  url: string;
  thought: string;
  outcome: string;
}

export interface BrowserTestStepBody {
  projectId: string;
  testCaseId: string;
  notes?: string;
  page: { url: string; title: string; outline: string };
  images?: { mimeType: "image/jpeg"; data: string }[];
  history: BrowserHistoryEntry[];
  maxSteps: number;
}

export interface BrowserTestStepReply {
  step: BrowserStep;
  model: string;
  creditsCharged: number;
  imagesIgnored: boolean;
}

// "Explain this failure" in the developer inspector (POST /ai/explain-failure).
export interface FailureExplainBody {
  projectId: string;
  request: { method: string; url: string; status: number; ms: number; error?: string; sent?: string; sentCut?: boolean; answer?: string; answerCut?: boolean };
  consoleErrors?: string[];
  otherRequests?: string[];
  steps?: string[];
  page?: string;
}

// "Explain" on a console error in the developer inspector (POST /ai/explain-error).
export interface ErrorExplainBody {
  projectId: string;
  error: { level: "error" | "warn" | "exception" | "rejection"; message: string; count: number; cut?: boolean };
  likelyRequest?: string;
  otherErrors?: string[];
  otherRequests?: string[];
  steps?: string[];
  page?: string;
  browser?: string;
}

export interface FailureExplanation {
  summary: string;
  likelyCause: string;
  side: "frontend" | "backend" | "both" | "network" | "unclear";
  confidence: "high" | "medium" | "low";
  evidence: string[];
  whereToLook: string[];
  suggestedFix: string;
  howToConfirm: string[];
  regressionTest: string;
  model: string;
}
