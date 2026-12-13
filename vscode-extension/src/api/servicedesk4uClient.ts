// src/api/servicedesk4uClient.ts
// The ServiceDesk4u API, as the extension uses it. Plain fetch (Node 20+), no
// dependencies. Tokens are handed in by the caller — the VS Code shell keeps
// them in SecretStorage, the CLI in environment variables.

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  statusCode: number;
  // On an AI failure: { reason: "unreachable" | "busy" | "bad_output" | ... }.
  data: (T & { reason?: string }) | null;
  errors: { field: string; message: string }[];
}

export class ServiceDesk4uApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errors: { field: string; message: string }[] = [],
    // Why an AI request failed (the server's reason), when it says.
    readonly reason?: string
  ) {
    super(message);
    this.name = "ServiceDesk4uApiError";
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
}

export interface ClientOptions {
  baseUrl: string; // e.g. https://api.example.com (no /api/v1)
  tokens: Tokens;
  clientVersion?: string;
  // Called after a refresh, so the caller can store the new tokens.
  onTokens?: (tokens: Tokens) => void | Promise<void>;
  timeoutMs?: number;
}

export interface AgentHistoryEntry {
  action: string;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

export interface AgentStepBody {
  projectId: string;
  request: string;
  repository: { name: string; tree: string };
  history: AgentHistoryEntry[];
  outline: { overviewWritten: boolean; sections: { id: string; title: string; checks: string[] }[] };
  maxSteps: number;
  // Refreshing an existing guide after the code changed.
  update?: { mode: "refresh" | "extend"; changedFiles: string[]; currentGuide: string };
}

export interface GuideDrift {
  checkedAt: string;
  baseCommit: string | null;
  headCommit: string;
  branch: string | null;
  changedFiles: string[];
  affectedChecks: string[];
}

export interface GuideListItem {
  id: string;
  projectId: string;
  title: string;
  status: "draft" | "published";
  checkCount: number;
  drift: GuideDrift | null;
  sourceCommit: string | null;
  sourceRepository: string | null;
}

export interface GuideDetail extends GuideListItem {
  feature: string | null;
  content: { sections: { id: string; title: string; checks: { id: string; title: string }[] }[]; [key: string]: unknown };
  source: Record<string, unknown> | null;
  permissions: { canEdit: boolean; canManage: boolean; canTick: boolean };
}

export interface AgentStepReply {
  step: {
    thought: string;
    action: "list_dir" | "read_file" | "grep" | "write_overview" | "write_section" | "finish";
    path: string;
    pattern: string;
    startLine: number;
    payload: string;
    note: string;
  };
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

// ── Bug reports ─────────────────────────────────────────────────────────────

export interface BugItem {
  id: string;
  referenceCode: string; // "BF-014"
  projectId: string;
  title: string;
  description: string;
  stepsToReproduce: string[];
  expectedBehavior: string | null;
  actualBehavior: string | null;
  environment: string | null;
  severity: string; // Trivial | Minor | Major | Critical
  priority: string; // Low | Medium | High | Urgent
  status: string; // Open | In Progress | Paused | Fixed | Verified | Closed | Reopened
  assignedTo: { id: string; name: string } | null;
  reportedBy: { id: string; name: string } | null;
  createdAt: string;
  testCaseId?: string | null; // the bug's related test case
}

// A manual test case for a bug, as the agent drafts it (its report's testCase).
export interface BugTestCaseDraft {
  title: string;
  steps: string[];
  expectedResult: string;
  priority: "Low" | "Medium" | "High" | "Critical";
}

export interface BugTestCaseInfo {
  linked: { id: string; title: string | null; suiteId: string | null; status: string | null } | null;
  canSave: boolean; // the project's leads (and administrators)
}

export interface SaveBugTestCaseBody extends BugTestCaseDraft {
  suiteId: string;
  automatedTest: { path: string; name: string; runner: string } | null;
  source: "vscode";
}

export interface SavedBugTestCase {
  id: string;
  title: string;
  suiteId: string;
  projectId: string;
  status: string;
  linked: boolean;
}

export type BugAgentMode = "investigate" | "test" | "regression" | "fix" | "verify" | "setup";
export type BugCheckKind = BugAgentMode;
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
  | "not_verified";

export interface BugAgentHistoryEntry {
  action: string;
  path: string;
  pattern: string;
  startLine: number;
  runner: string;
  thought: string;
  note: string;
  observation: string;
}

export interface BugAgentStepBody {
  bugId: string;
  mode: BugAgentMode;
  repository: { name: string; tree: string };
  testRunners: { id: string; label: string }[];
  history: BugAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
}

export interface BugAgentStepReply {
  step: {
    thought: string;
    action: "list_dir" | "read_file" | "grep" | "run_tests" | "write_file" | "edit_file" | "view_attachment" | "install_packages" | "report";
    path: string;
    pattern: string;
    startLine: number;
    runner: string;
    payload: string;
    note: string;
  };
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

// ── AI chat ──────────────────────────────────────────────────────────────────

export type ChatAgentAction = "list_dir" | "read_file" | "grep" | "write_file" | "edit_file" | "reply";

export interface ChatAgentHistoryEntry {
  action: ChatAgentAction;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

// An earlier turn of the chat, sent back with each step.
export interface ChatTurnSummary {
  message: string;
  reply: string;
  changed: string[]; // "path", or "path (undone by the developer)"
  notes: string;
}

export interface ChatAgentStepBody {
  projectId: string;
  repository: { name: string; tree: string };
  message: string;
  editor: string;
  conversation: ChatTurnSummary[];
  history: ChatAgentHistoryEntry[];
  autoApply: boolean;
  maxSteps: number;
}

export interface ChatAgentStepReply {
  step: { thought: string; action: ChatAgentAction; path: string; pattern: string; startLine: number; payload: string; note: string };
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  model: string;
  creditsCharged: number;
}

export interface RecordBugCheckBody {
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  report: Record<string, unknown>;
  repository?: string | null;
  branch?: string | null;
  commitHash?: string | null;
  toolVersion?: string | null;
  durationMs?: number | null;
}

export interface BugCheckRow {
  id: string;
  bugId: string;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface LatestBugCheck {
  bugId: string;
  kind: BugCheckKind;
  outcome: BugCheckOutcome;
  summary: string;
  createdAt: string;
  userName: string | null;
}

// ── Feature requests and Feature Fit ─────────────────────────────────────────

export interface FeatureItem {
  id: string;
  referenceCode: string; // "FR-20260714-009"
  projectId: string;
  title: string;
  description: string;
  status: string; // new | under_review | planned | in_progress | paused | ready_for_review | done | rejected
  category: string | null;
  module: string | null;
  referenceLinks: string[];
  submittedBy: { id: string; name: string } | null;
  assignedTo: { id: string; name: string } | null;
  upvoteCount: number;
  commentCount: number;
  adminResponse: string | null;
  createdAt: string;
}

export type FitDimension = "value" | "fit" | "ease" | "safety" | "reuse" | "clarity";
export type FitVerdict = "build_now" | "worth_it" | "maybe_later" | "not_now" | "needs_info";
export type FitQuadrant = "quick_win" | "big_bet" | "fill_in" | "money_pit";

// The agent's report (the server checks it against the same shape).
export interface FeatureReport {
  headline: string;
  summary: string;
  ratings: Record<FitDimension, { score: number; reason: string }>;
  size: "XS" | "S" | "M" | "L" | "XL";
  estimate: string;
  userStory: string;
  acceptanceCriteria: string[];
  existingSupport: { path: string; line: number | null; what: string }[];
  plan: { step: string; files: string[] }[];
  files: { path: string; change: "new" | "edit"; why: string }[];
  risks: string[];
  openQuestions: string[];
  related: { code: string; relation: "duplicate" | "builds_on" | "unlocks" | "conflicts"; why: string }[];
  alternatives: string[];
  wow: string;
}

export interface FeatureAgentHistoryEntry {
  action: "list_dir" | "read_file" | "grep" | "view_attachment" | "report";
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  observation: string;
}

export interface FeatureAgentStepBody {
  featureRequestId: string;
  repository: { name: string; tree: string };
  history: FeatureAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
}

export interface FeatureAgentStepReply {
  step: { thought: string; action: FeatureAgentHistoryEntry["action"]; path: string; pattern: string; startLine: number; payload: string; note: string };
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  otherRequests?: { id: string; referenceCode: string; title: string }[];
  model: string;
  creditsCharged: number;
}

export interface RecordFeatureAssessmentBody {
  agent: FeatureReport;
  duplicateIds: string[];
  warnings: string[];
  filesRead: string[];
  steps: number;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
}

export interface FitResult {
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  demand: number;
  impact: number;
  ease: number;
}

export interface FeatureAssessmentRow {
  id: string;
  featureRequestId: string;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  summary: string;
  report: {
    agent?: FeatureReport;
    fit?: FitResult;
    signals?: { votes: number; comments: number; duplicates: number };
    warnings?: string[];
    filesRead?: string[];
    steps?: number;
  };
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface LatestFeatureAssessment {
  featureRequestId: string;
  referenceCode?: string;
  title?: string;
  votes?: number;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  summary: string;
  impact: number | null;
  ease: number | null;
  size: string | null;
  createdAt: string;
  userName: string | null;
}

// ── Customer tickets and their code diagnosis ────────────────────────────────

export interface TicketItem {
  id: string;
  ticketCode: string; // "TKT-20260728-042"
  projectId: string;
  type: string; // bug | feature_request | complaint — what the customer picked
  channel: string; // web_form | whatsapp
  title: string;
  description: string;
  suiteName: string | null;
  submitterName: string;
  status: string; // logged | acknowledged | assigned | investigating | paused | resolved | closed
  severity: string | null;
  clientCompanyName: string | null;
  escalatedAt: string | null;
  assignees: { id: string; name: string }[];
  adminResponse: string | null;
  reopenReason: string | null;
  attachments: { id: string; url: string }[];
  commentCount: number;
  createdAt: string;
}

export type TicketDiagnosisKind = "bug" | "works_as_designed" | "configuration" | "feature_gap" | "needs_info";
export type TicketConfidence = "low" | "medium" | "high";
export type TicketNextStep = "create_bug" | "link_existing" | "create_feature_request" | "reply" | "ask_customer";

// The agent's report (the server checks it against the same shape).
export interface TicketReport {
  diagnosis: TicketDiagnosisKind;
  confidence: TicketConfidence;
  headline: string;
  summary: string;
  cause: string;
  evidence: { path: string; line: number | null; what: string }[];
  matches: { code: string; why: string }[];
  customerReply: string;
  workaround: string;
  missingInfo: string[];
  nextStep: TicketNextStep;
  bugDraft: {
    title: string;
    description: string;
    stepsToReproduce: string[];
    expectedBehavior: string;
    actualBehavior: string;
    severity: "Trivial" | "Minor" | "Major" | "Critical";
    priority: "Low" | "Medium" | "High" | "Urgent";
  } | null;
  featureDraft: { title: string; description: string } | null;
}

// A bug or feature request in the project.
export interface KnownTicket {
  type: "bug" | "feature_request";
  id: string;
  referenceCode: string;
  title: string;
  status: string;
}

export type TicketAgentHistoryEntry = FeatureAgentHistoryEntry;

export interface TicketAgentStepBody {
  feedbackId: string;
  repository: { name: string; tree: string };
  history: TicketAgentHistoryEntry[];
  previousReport: string;
  instructions: string;
  maxSteps: number;
}

export interface TicketAgentStepReply {
  step: FeatureAgentStepReply["step"];
  part: { ok: true; data: unknown } | { ok: false; problems: string[] } | null;
  knownTickets?: KnownTicket[];
  model: string;
  creditsCharged: number;
}

export interface RecordTicketDiagnosisBody {
  agent: TicketReport;
  warnings: string[];
  filesRead: string[];
  steps: number;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
}

export interface TicketDiagnosisRow {
  id: string;
  feedbackId: string;
  diagnosis: TicketDiagnosisKind;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
  summary: string;
  report: { agent?: TicketReport; matched?: KnownTicket[]; warnings?: string[]; filesRead?: string[]; steps?: number };
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface LatestTicketDiagnosis {
  feedbackId: string;
  diagnosis: TicketDiagnosisKind;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
  summary: string;
  match: { type: "bug" | "feature_request"; id: string; referenceCode: string } | null;
  createdAt: string;
  userName: string | null;
}

export type TicketLinkType = "bug" | "feature_request" | "feedback";

export interface LinkedTicket {
  type: TicketLinkType;
  id: string;
  referenceCode: string;
  title: string;
  status: string;
  // This ticket is recorded as a repeat of that one.
  repeatOf?: boolean;
}

export interface CreateBugBody {
  projectId: string;
  title: string;
  description: string;
  stepsToReproduce?: string[];
  expectedBehavior?: string;
  actualBehavior?: string;
  severity?: string;
  priority?: string;
}

export interface CreateGuideBody {
  projectId: string;
  title: string;
  feature?: string | null;
  content: unknown;
  source?: unknown;
}

export class ServiceDesk4uClient {
  private tokens: Tokens;

  constructor(private readonly opts: ClientOptions) {
    this.tokens = opts.tokens;
  }

  static async login(baseUrl: string, email: string, password: string): Promise<Tokens> {
    const res = await fetch(`${trim(baseUrl)}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
    if (!res.ok || !body?.data?.tokens) throw new ServiceDesk4uApiError(body?.message ?? `Sign-in failed (${res.status})`, res.status);
    return body.data.tokens;
  }

  agentStep(body: AgentStepBody, signal?: AbortSignal): Promise<AgentStepReply> {
    return this.call<AgentStepReply>("POST", "/api/v1/test-guides/agent/step", body, { signal, timeoutMs: 240_000 });
  }

  createGuide(body: CreateGuideBody): Promise<{ id: string; projectId: string; title: string }> {
    return this.call("POST", "/api/v1/test-guides", body);
  }

  updateGuide(id: string, body: { content: unknown; source?: unknown }): Promise<{ id: string; title: string }> {
    return this.call("PATCH", `/api/v1/test-guides/${id}`, body);
  }

  listGuides(projectId: string): Promise<GuideListItem[]> {
    return this.call("GET", `/api/v1/test-guides?projectId=${encodeURIComponent(projectId)}&limit=100`);
  }

  getGuide(id: string): Promise<GuideDetail> {
    return this.call("GET", `/api/v1/test-guides/${id}`);
  }

  reportDrift(id: string, body: { headCommit: string; branch?: string; changedFiles: string[] }): Promise<GuideDetail> {
    return this.call("PUT", `/api/v1/test-guides/${id}/drift`, body);
  }

  // repositories: where the project's code lives ("github.com/acme/portal"), used to pick it.
  listProjects(): Promise<{ id: string; name: string; repositories?: string[] }[]> {
    return this.call("GET", "/api/v1/projects?limit=100");
  }

  // Every bug in the project (newest first), a page of 100 at a time, up to `max`.
  async listBugs(projectId: string, max = 500): Promise<BugItem[]> {
    const all: BugItem[] = [];
    for (let page = 1; all.length < max; page++) {
      const rows = await this.call<BugItem[]>(
        "GET",
        `/api/v1/bugs?projectId=${encodeURIComponent(projectId)}&limit=100&page=${page}`
      );
      all.push(...rows);
      if (rows.length < 100) break;
    }
    return all.slice(0, max);
  }

  // Who is signed in (for "is this bug assigned to me?").
  me(): Promise<{ id: string; name: string; email: string }> {
    return this.call("GET", "/api/v1/auth/me");
  }

  // The assignee saying their work is done: moves the bug to Fixed, for the
  // reporter to confirm. Only the assignee may; the server checks.
  submitBugForReview(bugId: string): Promise<BugItem> {
    return this.call("POST", `/api/v1/bugs/${bugId}/submit-for-review`, {});
  }

  // Anyone else (the project's team lead, or the reporter where the
  // organisation allows it) sets the status directly; the server checks.
  setBugStatus(bugId: string, status: string): Promise<BugItem> {
    return this.call("PATCH", `/api/v1/bugs/${bugId}`, { status });
  }

  addBugComment(bugId: string, body: string): Promise<unknown> {
    return this.call("POST", `/api/v1/bugs/${bugId}/comments`, { body });
  }

  // Every feature request in the project (most voted first), up to `max`.
  async listFeatureRequests(projectId: string, max = 500): Promise<FeatureItem[]> {
    const all: FeatureItem[] = [];
    for (let page = 1; all.length < max; page++) {
      const rows = await this.call<FeatureItem[]>(
        "GET",
        `/api/v1/feature-requests?projectId=${encodeURIComponent(projectId)}&limit=100&page=${page}&sort=top`
      );
      all.push(...rows);
      if (rows.length < 100) break;
    }
    return all.slice(0, max);
  }

  featureAgentStep(body: FeatureAgentStepBody, signal?: AbortSignal): Promise<FeatureAgentStepReply> {
    return this.call<FeatureAgentStepReply>("POST", "/api/v1/feature-agent/step", body, { signal, timeoutMs: 240_000 });
  }

  recordFeatureAssessment(featureRequestId: string, body: RecordFeatureAssessmentBody): Promise<FeatureAssessmentRow> {
    return this.call("POST", `/api/v1/feature-agent/feature-requests/${featureRequestId}/assessments`, body);
  }

  featureAssessmentHistory(featureRequestId: string, limit = 20): Promise<FeatureAssessmentRow[]> {
    return this.call("GET", `/api/v1/feature-agent/feature-requests/${featureRequestId}/assessments?limit=${limit}`);
  }

  latestFeatureAssessments(projectId: string): Promise<LatestFeatureAssessment[]> {
    return this.call("GET", `/api/v1/feature-agent/assessments?projectId=${encodeURIComponent(projectId)}`);
  }

  // The project's team lead (or the submitter, where allowed) moves a request
  // along; the server checks who may.
  setFeatureStatus(id: string, status: string): Promise<FeatureItem> {
    return this.call("PATCH", `/api/v1/feature-requests/${id}`, { status });
  }

  addFeatureComment(id: string, body: string): Promise<unknown> {
    return this.call("POST", `/api/v1/feature-requests/${id}/comments`, { body });
  }

  // Every open-to-the-product-team ticket in the project (newest first), up to `max`.
  async listTickets(projectId: string, max = 500): Promise<TicketItem[]> {
    const all: TicketItem[] = [];
    for (let page = 1; all.length < max; page++) {
      const rows = await this.call<TicketItem[]>("GET", `/api/v1/feedback?projectId=${encodeURIComponent(projectId)}&limit=100&page=${page}`);
      all.push(...rows);
      if (rows.length < 100) break;
    }
    return all.slice(0, max);
  }

  ticketAgentStep(body: TicketAgentStepBody, signal?: AbortSignal): Promise<TicketAgentStepReply> {
    return this.call<TicketAgentStepReply>("POST", "/api/v1/ticket-agent/step", body, { signal, timeoutMs: 240_000 });
  }

  recordTicketDiagnosis(feedbackId: string, body: RecordTicketDiagnosisBody): Promise<TicketDiagnosisRow> {
    return this.call("POST", `/api/v1/ticket-agent/tickets/${feedbackId}/diagnoses`, body);
  }

  ticketDiagnosisHistory(feedbackId: string, limit = 20): Promise<TicketDiagnosisRow[]> {
    return this.call("GET", `/api/v1/ticket-agent/tickets/${feedbackId}/diagnoses?limit=${limit}`);
  }

  latestTicketDiagnoses(projectId: string): Promise<LatestTicketDiagnosis[]> {
    return this.call("GET", `/api/v1/ticket-agent/diagnoses?projectId=${encodeURIComponent(projectId)}`);
  }

  // The team's response and/or the next stage. A stage change emails the
  // customer (or, once escalated, their IT supporter); the server decides who
  // may (the project's team lead, or the ticket's assignee).
  updateTicket(id: string, patch: { status?: string; adminResponse?: string | null }): Promise<TicketItem> {
    return this.call("PATCH", `/api/v1/feedback/${id}`, patch);
  }

  createBug(body: CreateBugBody): Promise<BugItem> {
    return this.call("POST", "/api/v1/bugs", body);
  }

  createFeatureRequest(body: { projectId: string; title: string; description: string; module?: string }): Promise<FeatureItem> {
    return this.call("POST", "/api/v1/feature-requests", body);
  }

  // "duplicate": the source is a repeat of the target (it counts towards the
  // target's "reported N×"). "related": no direction.
  linkTickets(body: { sourceType: TicketLinkType; sourceId: string; targetType: TicketLinkType; targetId: string; linkType: "duplicate" | "related" }): Promise<unknown> {
    return this.call("POST", "/api/v1/ticket-links", body);
  }

  // The tickets linked to this one (the one it repeats, and related ones),
  // with their current status.
  async ticketLinks(type: TicketLinkType, id: string): Promise<LinkedTicket[]> {
    const r = await this.call<{
      duplicateOf: { ticket: LinkedTicket } | null;
      related: { ticket: LinkedTicket }[];
    }>("GET", `/api/v1/ticket-links?type=${type}&id=${encodeURIComponent(id)}`);
    const seen = new Set<string>();
    return [...(r.duplicateOf ? [{ ...r.duplicateOf.ticket, repeatOf: true }] : []), ...(r.related ?? []).map((l) => l.ticket)].filter(
      (t) => !seen.has(t.id) && Boolean(seen.add(t.id))
    );
  }

  async bugAgentStep(body: BugAgentStepBody, signal?: AbortSignal): Promise<BugAgentStepReply> {
    try {
      return await this.call<BugAgentStepReply>("POST", "/api/v1/bug-agent/step", body, { signal, timeoutMs: 240_000 });
    } catch (e) {
      throw olderServer(e, "body.mode", `doesn't support ${modeName(body.mode)} yet`);
    }
  }

  async chatAgentStep(body: ChatAgentStepBody, signal?: AbortSignal): Promise<ChatAgentStepReply> {
    try {
      return await this.call<ChatAgentStepReply>("POST", "/api/v1/chat-agent/step", body, { signal, timeoutMs: 240_000 });
    } catch (e) {
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 404 && !e.reason) {
        throw new ServiceDesk4uApiError(
          "This ServiceDesk4u server doesn't have AI chat yet: it runs an older version than this extension. Update the server, or switch to an environment that has it.",
          404,
          e.errors,
          "older_server"
        );
      }
      throw e;
    }
  }

  async recordBugCheck(bugId: string, body: RecordBugCheckBody): Promise<BugCheckRow> {
    try {
      return await this.call<BugCheckRow>("POST", `/api/v1/bug-agent/bugs/${bugId}/checks`, body);
    } catch (e) {
      throw olderServer(e, "body.kind", `can't record ${modeName(body.kind)} checks yet`);
    }
  }

  bugCheckHistory(bugId: string, limit = 30): Promise<BugCheckRow[]> {
    return this.call("GET", `/api/v1/bug-agent/bugs/${bugId}/checks?limit=${limit}`);
  }

  // The bug's related test case, and whether this user may add one.
  bugTestCase(bugId: string): Promise<BugTestCaseInfo> {
    return this.call("GET", `/api/v1/bug-agent/bugs/${bugId}/test-case`);
  }

  // Saves the bug's check as a (draft) test case in a suite and links it to the bug.
  saveBugTestCase(bugId: string, body: SaveBugTestCaseBody): Promise<SavedBugTestCase> {
    return this.call("POST", `/api/v1/bug-agent/bugs/${bugId}/test-case`, body);
  }

  listSuites(projectId: string): Promise<{ id: string; name: string }[]> {
    return this.call("GET", `/api/v1/test-suites?projectId=${encodeURIComponent(projectId)}&limit=100`);
  }

  latestBugChecks(projectId: string): Promise<LatestBugCheck[]> {
    return this.call("GET", `/api/v1/bug-agent/checks?projectId=${encodeURIComponent(projectId)}`);
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { signal?: AbortSignal; timeoutMs?: number } = {},
    retried = false
  ): Promise<T> {
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.opts.timeoutMs ?? 60_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetch(`${trim(this.opts.baseUrl)}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.tokens.accessToken}`,
          ...(this.opts.clientVersion ? { "X-ServiceDesk4u-Client": this.opts.clientVersion } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (opts.signal?.aborted) throw new ServiceDesk4uApiError("Cancelled", 0);
      throw new ServiceDesk4uApiError(`Could not reach ServiceDesk4u: ${e instanceof Error ? e.message : String(e)}`, 0);
    }

    if (res.status === 401 && !retried && (await this.refresh())) {
      return this.call<T>(method, path, body, opts, true);
    }
    const envelope = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
    if (!res.ok || !envelope?.success) {
      const reason = typeof envelope?.data?.reason === "string" ? envelope.data.reason : undefined;
      const errors = envelope?.errors ?? [];
      const message = envelope?.message ?? `Request failed (${res.status})`;
      // "Validation failed" alone doesn't say what to fix: name the first field.
      const first = res.status === 422 ? errors[0] : undefined;
      const detail = first ? ` (${first.field.replace(/^(body|query|params)\./, "")}: ${first.message})` : "";
      throw new ServiceDesk4uApiError(`${message}${detail}`, res.status, errors, reason);
    }
    return envelope.data as T;
  }

  private async refresh(): Promise<boolean> {
    if (!this.tokens.refreshToken) return false;
    const res = await fetch(`${trim(this.opts.baseUrl)}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: this.tokens.refreshToken }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
    if (!res?.ok || !body?.data?.tokens) return false;
    this.tokens = body.data.tokens;
    await this.opts.onTokens?.(this.tokens);
    return true;
  }
}

const trim = (url: string) => url.replace(/\/+$/, "");

const MODE_NAMES: Record<BugAgentMode, string> = {
  investigate: "Investigate",
  test: "Run bug test",
  regression: "Generate regression test",
  fix: "Apply fix",
  verify: "Verify fix",
  setup: "Set up tests",
};
const modeName = (mode: BugAgentMode) => `“${MODE_NAMES[mode] ?? mode}”`;

// A server older than this extension rejects a mode or check kind it doesn't
// know with a bare "Validation failed" on that field: say what that means.
export function olderServer(e: unknown, field: string, what: string): unknown {
  if (e instanceof ServiceDesk4uApiError && e.statusCode === 422 && e.errors.some((x) => x.field === field)) {
    return new ServiceDesk4uApiError(
      `This ServiceDesk4u server ${what}: it runs an older version than this extension. Update the server (and run its database migrations), or switch to an environment that has it.`,
      422,
      e.errors,
      "older_server"
    );
  }
  return e;
}
