// src/shared/api.ts
// The ServiceDesk4u API as the Chrome extension uses it. Plain fetch: extension
// pages and the service worker reach any host in host_permissions without
// CORS, so the server needs no change for this.
//
// Tokens live in chrome.storage.local, one set per API address. The server
// rotates refresh tokens (each one works once), and the popup, the side panel,
// the report page and the service worker can all hit a 401 at the same
// moment, so refreshing is serialised with a Web Lock shared by every
// extension context: whoever gets the lock second finds the new tokens
// already stored and uses them.
import { endpoints } from "./settings";
import type {
  AppNotification,
  Attachment,
  BugDetail,
  BugDraft,
  BugDraftBody,
  BugItem,
  CheckRow,
  CheckStatus,
  CatalogCategory,
  CreateBugBody,
  CreateTestCaseBody,
  ErrorExplainBody,
  FailureExplainBody,
  FailureExplanation,
  FeatureDraft,
  FeatureRequestItem,
  GuideDetail,
  GuideListItem,
  IntakeSuggestion,
  Me,
  Project,
  ProjectMatch,
  RequestPriority,
  ResultStatus,
  RunResult,
  ServiceRequest,
  SimilarTicket,
  TestRun,
  TicketDiagnosis,
  TicketItem,
  TestCaseDraft,
  TestCaseDraftBody,
  BrowserTestStepBody,
  BrowserTestStepReply,
  TestSuite,
  Tokens,
  WorkItem,
  WorkKind,
  WorkState,
  WorkSummary,
} from "./types";

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: (T & { reason?: string }) | null;
  errors?: { field: string; message: string }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: { field: string; message: string }[] = []
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const VERSION = chrome.runtime.getManifest().version;
const TOO_LONG = "ServiceDesk4u took too long to answer.";
// How long "Run with AI" waits for one action. The server gives the AI model
// 75 s per attempt and its SDK retries once (STEP_TIMEOUT_MS in
// server/modules/ai/services/browserTestAgent.service.ts), so this must be
// longer than two attempts, or the run gives up while the server still works.
const BROWSER_STEP_TIMEOUT_MS = 180_000;
// The largest flow video the server takes (MAX_VIDEO_MB in
// server/modules/flowVideo/routes/flowVideo.routes.js).
export const MAX_FLOW_VIDEO_MB = 100;

// The most pictures one upload carries (MAX_SHOTS_PER_REQUEST in
// server/modules/flowVideo/routes/flowVideo.routes.js).
export const MAX_SHOTS_PER_UPLOAD = 8;

export interface FlowVideoShotUpload {
  blob: Blob; // a JPEG
  atMs: number; // from the start of the video
  x: number | null; // where the pointer was, as a fraction of the picture
  y: number | null;
  label: string;
  pageUrl?: string;
}

// "Clean up with AI" on a transcript: the same words tidied (filler out, punctuation in),
// each line keeping its time. Nothing is saved by asking.
export interface CleanedTranscript {
  transcript: string;
  // Where the AI corrected a word or couldn't tell what was meant, for the person to check.
  notes: string[];
  changed: number; // lines whose words were changed
  dropped: number; // lines taken out because they were only filler
  kept: number; // lines left as they were said
}

export interface ShareFlowVideoFields {
  projectId: string;
  title: string;
  description?: string;
  pageUrl?: string;
  durationSeconds?: number;
  // What was said, "[m:ss] words" a line (shared/speechTranscript.ts).
  transcript?: string;
}
const tokenKey = (apiUrl: string) => `tokens:${apiUrl}`;
const emailKey = (apiUrl: string) => `email:${apiUrl}`;
// Set when the person signs the extension out: the website mustn't sign it back in.
const signedOutKey = (apiUrl: string) => `signedOut:${apiUrl}`;
// Set while the session is one the website handed over by itself.
const fromWebsiteKey = (apiUrl: string) => `fromWebsite:${apiUrl}`;

const flag = async (key: string) => Boolean((await chrome.storage.local.get(key))[key]);
export const signedOutByPerson = (apiUrl: string) => flag(signedOutKey(apiUrl));
export const websiteSession = (apiUrl: string) => flag(fromWebsiteKey(apiUrl));

// Ends a session on the server, once the extension has forgotten it. The refresh
// token is enough; the access token goes too for a server not yet updated to
// accept it alone. keepalive: the popup may close before the answer comes.
// Best effort: offline, the session lapses by itself.
async function endSession(apiUrl: string, tokens: Tokens | null): Promise<void> {
  if (!tokens?.refreshToken) return;
  await fetch(`${apiUrl}/api/v1/auth/logout`, {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.accessToken}` },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  }).catch(() => undefined);
}

export async function storeSession(apiUrl: string, tokens: Tokens, email: string, fromWebsite = false): Promise<void> {
  const replaced = await storedTokens(apiUrl);
  // Desktop notifications start from now, not from the last time (notify.ts).
  await chrome.storage.local.remove([`notifySeen:${apiUrl}`, signedOutKey(apiUrl), fromWebsiteKey(apiUrl)]);
  await chrome.storage.local.set({ [tokenKey(apiUrl)]: tokens, [emailKey(apiUrl)]: email, ...(fromWebsite ? { [fromWebsiteKey(apiUrl)]: true } : {}) });
  // Another account took over (the website's): the old session doesn't linger.
  if (replaced && replaced.refreshToken !== tokens.refreshToken) void endSession(apiUrl, replaced);
}

export async function storedTokens(apiUrl: string): Promise<Tokens | null> {
  const t = (await chrome.storage.local.get(tokenKey(apiUrl)))[tokenKey(apiUrl)] as Tokens | undefined;
  return t?.accessToken ? t : null;
}

export async function storedEmail(apiUrl: string): Promise<string | null> {
  return ((await chrome.storage.local.get(emailKey(apiUrl)))[emailKey(apiUrl)] as string | undefined) ?? null;
}

export async function signIn(email: string, password: string): Promise<void> {
  const { apiUrl } = await endpoints();
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ServiceDesk4u-Client": `chrome-extension ${VERSION}` },
      body: JSON.stringify({ email, password }),
    });
  } catch (e) {
    throw new ApiError(`Could not reach ServiceDesk4u at ${apiUrl}. ${e instanceof Error ? e.message : ""}`.trim(), 0);
  }
  const body = (await res.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
  if (!res.ok || !body?.data?.tokens) throw new ApiError(body?.message ?? `Sign-in failed (${res.status})`, res.status);
  await storeSession(apiUrl, body.data.tokens, email);
}

// The person's own "Sign out". Forgotten here first, so the screen changes at
// once, then ended on the server.
export async function signOut(): Promise<void> {
  const { apiUrl } = await endpoints();
  const tokens = await storedTokens(apiUrl);
  await chrome.storage.local.set({ [signedOutKey(apiUrl)]: true });
  await chrome.storage.local.remove([tokenKey(apiUrl), fromWebsiteKey(apiUrl)]);
  await endSession(apiUrl, tokens);
}

// The website was signed out, so is a session it handed over by itself (not one
// the person signed in to here).
export async function signOutWebsiteSession(apiUrl: string): Promise<void> {
  if (!(await websiteSession(apiUrl))) return;
  const tokens = await storedTokens(apiUrl);
  await chrome.storage.local.remove([tokenKey(apiUrl), fromWebsiteKey(apiUrl)]);
  await endSession(apiUrl, tokens);
}

export async function isSignedIn(): Promise<boolean> {
  const { apiUrl } = await endpoints();
  return Boolean(await storedTokens(apiUrl));
}

// Calls run on every change to the stored tokens of any environment, so pages
// can switch between signed-in and signed-out views.
export function onAuthChanged(fn: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.keys(changes).some((k) => k.startsWith("tokens:") || k === "settings")) fn();
  });
}

// A client for the current environment, or null when signed out.
export async function getClient(): Promise<Client | null> {
  const { apiUrl } = await endpoints();
  return (await storedTokens(apiUrl)) ? new Client(apiUrl) : null;
}

export class Client {
  constructor(readonly apiUrl: string) {}

  me(): Promise<Me> {
    return this.call("GET", "/api/v1/auth/me");
  }

  listProjects(): Promise<Project[]> {
    return this.call("GET", "/api/v1/projects?limit=100");
  }

  // Which project a site belongs to. Only the host[:port] is sent, never the path.
  matchProject(host: string): Promise<ProjectMatch> {
    return this.call("GET", `/api/v1/projects/match?site=${encodeURIComponent(host)}`, undefined, 15_000);
  }

  myWorkSummary(): Promise<WorkSummary> {
    return this.call("GET", "/api/v1/my-work/summary");
  }

  myWork(state: WorkState = "open", limit = 20, side: "assigned" | "reported" = "assigned", kind?: WorkKind): Promise<WorkItem[]> {
    return this.call("GET", `/api/v1/my-work?side=${side}&state=${state}&limit=${limit}${kind ? `&kind=${kind}` : ""}`);
  }

  listGuides(projectId: string): Promise<GuideListItem[]> {
    return this.call("GET", `/api/v1/test-guides?projectId=${encodeURIComponent(projectId)}&limit=100`);
  }

  getGuide(id: string): Promise<GuideDetail> {
    return this.call("GET", `/api/v1/test-guides/${id}`);
  }

  // status null clears the tick; an issue needs a note (the server checks).
  setCheck(guideId: string, checkId: string, status: CheckStatus | null, note?: string | null): Promise<CheckRow | null> {
    return this.call("PUT", `/api/v1/test-guides/${guideId}/checks/${encodeURIComponent(checkId)}`, {
      status,
      ...(note !== undefined ? { note } : {}),
    });
  }

  // After filing a bug from a step's issue.
  linkCheck(guideId: string, checkId: string, bugId: string): Promise<unknown> {
    return this.call("PUT", `/api/v1/test-guides/${guideId}/checks/${encodeURIComponent(checkId)}/links`, { bugId });
  }

  similarTickets(projectId: string, title: string): Promise<SimilarTicket[]> {
    return this.call("GET", `/api/v1/ticket-links/similar?projectId=${encodeURIComponent(projectId)}&title=${encodeURIComponent(title.slice(0, 200))}`);
  }

  draftBug(body: BugDraftBody): Promise<BugDraft> {
    return this.call("POST", "/api/v1/ai/bug-report-draft", body, 120_000);
  }

  createBug(body: CreateBugBody): Promise<BugItem> {
    return this.call("POST", "/api/v1/bugs", body);
  }

  // Up to 10 files, 25 MB each: images, text/log files, zips and a screen
  // recording (capped at 24 MB by the recorder). A failed recording doesn't
  // throw: see uploadAttachments.
  uploadBugAttachments(bugId: string, files: { name: string; blob: Blob }[]): Promise<{ videoError?: string }> {
    return this.uploadAttachments(`/api/v1/bugs/${bugId}/attachments`, files);
  }

  // Screenshots and a screen recording for a feature request: up to 10 files,
  // 25 MB each (the recording is capped at 24 MB).
  uploadFeatureRequestAttachments(id: string, files: { name: string; blob: Blob }[]): Promise<{ videoError?: string }> {
    return this.uploadAttachments(`/api/v1/feature-requests/${id}/attachments`, files);
  }

  // The screen recording goes in a request of its own: a server that doesn't
  // take videos yet refuses only the recording, and the screenshot, log and
  // replay still arrive. The other files throw when they fail; the recording
  // gives videoError, for the caller to show as a warning.
  private async uploadAttachments(path: string, files: { name: string; blob: Blob }[]): Promise<{ videoError?: string }> {
    const isVideo = (f: { blob: Blob }) => f.blob.type.startsWith("video/");
    const post = (list: { name: string; blob: Blob }[]) => {
      const form = new FormData();
      for (const f of list) form.append("images", new Blob([f.blob], { type: f.blob.type.split(";")[0]?.trim() || "application/octet-stream" }), f.name);
      return this.call("POST", path, form, 300_000);
    };
    const others = files.filter((f) => !isVideo(f));
    const videos = files.filter(isVideo);
    if (others.length) await post(others);
    if (!videos.length) return {};
    try {
      await post(videos);
      return {};
    } catch (e) {
      return { videoError: e instanceof ApiError && e.status === 422 ? "ServiceDesk4u's server doesn't take screen recordings yet." : errorText(e) };
    }
  }

  // A screen recording of a flow, shared to a project: it shows on the
  // project's "Flow videos" tab in ServiceDesk4u.
  async shareFlowVideo(fields: ShareFlowVideoFields, video: Blob, fileName: string): Promise<{ id: string }> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== "") form.append(key, String(value));
    // Only the type, without the codecs. A recording with sound is labelled
    // "video/webm;codecs=vp9,opus", and the comma makes the server's upload
    // reader take the file for plain text, so it would be refused. (A Blob of a
    // Blob points at the same bytes; nothing is copied.)
    form.append("video", new Blob([video], { type: video.type.split(";")[0]?.trim() || "video/webm" }), fileName);
    try {
      return await this.call<{ id: string }>("POST", "/api/v1/flow-videos", form, 15 * 60_000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && e.message.startsWith("Route not found")) {
        throw new ApiError("This ServiceDesk4u server doesn't take flow videos yet: it runs an older version than this extension. Update the server and run its database migrations.", 404);
      }
      if (e instanceof ApiError && e.status === 413) throw new ApiError(`The video is larger than the ${MAX_FLOW_VIDEO_MB} MB ServiceDesk4u takes. Download it instead, or record a shorter one.`, 413);
      if (e instanceof ApiError && e.status === 0 && e.message === TOO_LONG) throw new ApiError("Sending the video took too long. Check your connection and try again.", 0);
      throw e;
    }
  }

  // The transcript tidied by the AI (the web app's "Clean up with AI"). Nothing is saved: the
  // person reads the result in the review step and keeps it by pressing Save to project.
  async cleanFlowVideoTranscript(body: { projectId: string; transcript: string; title?: string; description?: string }): Promise<CleanedTranscript> {
    try {
      return await this.call<CleanedTranscript>("POST", "/api/v1/flow-videos/clean-transcript", body, 3 * 60_000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && e.message.startsWith("Route not found")) {
        throw new ApiError("This ServiceDesk4u server can't clean up transcripts yet: it runs an older version than this extension. Update the server.", 404);
      }
      if (e instanceof ApiError && e.status === 0 && e.message === TOO_LONG) throw new ApiError("The AI took too long. Try again.", 0);
      throw e;
    }
  }

  // The screenshots taken at each click of a flow video, added to it once it is
  // saved. One request takes at most MAX_SHOTS_PER_UPLOAD (the server's limit);
  // their details travel as one JSON list in the same order as the pictures.
  async uploadFlowVideoShots(videoId: string, shots: FlowVideoShotUpload[]): Promise<void> {
    if (!shots.length) return;
    const form = new FormData();
    form.append(
      "meta",
      JSON.stringify(shots.map((s) => ({ atMs: s.atMs, x: s.x ?? undefined, y: s.y ?? undefined, label: s.label, pageUrl: s.pageUrl })))
    );
    shots.forEach((s, i) => form.append("shots", new Blob([s.blob], { type: "image/jpeg" }), `step-${i + 1}.jpg`));
    try {
      await this.call("POST", `/api/v1/flow-videos/${videoId}/shots`, form, 5 * 60_000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && e.message.startsWith("Route not found")) {
        throw new ApiError("This ServiceDesk4u server doesn't take click screenshots yet: update it and run its database migrations.", 404);
      }
      if (e instanceof ApiError && e.status === 0 && e.message === TOO_LONG) throw new ApiError("Sending the screenshots took too long. Check your connection and try again.", 0);
      throw e;
    }
  }

  // Open (not yet fixed) bugs whose page address contains `page`.
  bugsOnPage(projectId: string, page: string): Promise<BugItem[]> {
    return this.call("GET", `/api/v1/bugs?projectId=${encodeURIComponent(projectId)}&pending=true&searchBy=page&search=${encodeURIComponent(page.slice(0, 300))}&limit=20`);
  }

  // ── Test cases (v3: recorded flows and testing sessions) ─────────────────

  listSuites(projectId: string): Promise<TestSuite[]> {
    return this.call("GET", `/api/v1/test-suites?projectId=${encodeURIComponent(projectId)}&limit=100`);
  }

  createTestCase(body: CreateTestCaseBody): Promise<{ id: string; title: string }> {
    return this.call("POST", "/api/v1/test-cases", body);
  }

  draftTestCases(body: TestCaseDraftBody): Promise<TestCaseDraft> {
    return this.call("POST", "/api/v1/ai/test-case-draft", body, 120_000);
  }

  // "Explain this failure" in the developer inspector.
  async explainFailure(body: FailureExplainBody): Promise<FailureExplanation> {
    return this.call("POST", "/api/v1/ai/explain-failure", body, 120_000);
  }

  // "Explain" on a console error in the developer inspector (the AI error detective).
  async explainError(body: ErrorExplainBody): Promise<FailureExplanation> {
    return this.call("POST", "/api/v1/ai/explain-error", body, 120_000);
  }

  // "Run with AI": the agent's next action on the page (or its verdict).
  async browserTestStep(body: BrowserTestStepBody): Promise<BrowserTestStepReply> {
    try {
      return await this.call<BrowserTestStepReply>("POST", "/api/v1/ai/browser-test-step", body, BROWSER_STEP_TIMEOUT_MS);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && e.message === TOO_LONG) {
        throw new ApiError(
          "The AI model took over 3 minutes to pick the next action. Run the case again. If it keeps happening, pick a faster model for “Run test cases with AI” in ServiceDesk4u under Settings → AI → Model for each feature.",
          0
        );
      }
      throw e;
    }
  }

  // ── Bugs and feature requests: retesting a fix ───────────────────────────

  getBug(id: string): Promise<BugDetail> {
    return this.call("GET", `/api/v1/bugs/${id}`);
  }

  bugAttachments(id: string): Promise<Attachment[]> {
    return this.call("GET", `/api/v1/bugs/${id}/attachments`);
  }

  addBugComment(id: string, body: string): Promise<unknown> {
    return this.call("POST", `/api/v1/bugs/${id}/comments`, { body: body.slice(0, 5000) });
  }

  // Reporter only, from Fixed. Not approved reopens it with "Not fixed: reason".
  reviewBug(id: string, approved: boolean, reason?: string): Promise<BugDetail> {
    return this.call("POST", `/api/v1/bugs/${id}/review`, approved ? { approved } : { approved, reason });
  }

  getFeatureRequest(id: string): Promise<FeatureRequestItem> {
    return this.call("GET", `/api/v1/feature-requests/${id}`);
  }

  reviewFeatureRequest(id: string, approved: boolean, reason?: string): Promise<FeatureRequestItem> {
    return this.call("POST", `/api/v1/feature-requests/${id}/review`, approved ? { approved } : { approved, reason });
  }

  draftFeature(body: { projectId: string; roughDescription: string; answers?: { question: string; answer: string }[]; form: { title?: string; description?: string; category?: string } }): Promise<FeatureDraft> {
    return this.call("POST", "/api/v1/ai/feature-request-draft", body, 120_000);
  }

  createFeatureRequest(body: { projectId: string; title: string; description: string; category?: string; referenceLinks?: string[] }): Promise<FeatureRequestItem> {
    return this.call("POST", "/api/v1/feature-requests", body);
  }

  // ── Notifications ─────────────────────────────────────────────────────────

  notifications(limit = 20): Promise<AppNotification[]> {
    return this.call("GET", `/api/v1/notifications?page=1&limit=${Math.min(limit, 50)}`);
  }

  markNotificationRead(id: string): Promise<unknown> {
    return this.call("PATCH", `/api/v1/notifications/${id}/read`);
  }

  // ── Customer tickets ──────────────────────────────────────────────────────

  getTicket(id: string): Promise<TicketItem> {
    return this.call("GET", `/api/v1/feedback/${id}`);
  }

  // A status change or a response emails the customer.
  updateTicket(id: string, body: { status?: string; adminResponse?: string | null }): Promise<TicketItem> {
    return this.call("PATCH", `/api/v1/feedback/${id}`, body);
  }

  async latestDiagnosis(ticketId: string): Promise<TicketDiagnosis | null> {
    const rows = await this.call<TicketDiagnosis[]>("GET", `/api/v1/ticket-agent/tickets/${ticketId}/diagnoses?limit=1`);
    return rows?.[0] ?? null;
  }

  linkTickets(body: { sourceType: "feedback" | "bug" | "feature_request"; sourceId: string; targetType: "feedback" | "bug" | "feature_request"; targetId: string; linkType: string }): Promise<unknown> {
    return this.call("POST", "/api/v1/ticket-links", body);
  }

  // ── IT service desk ───────────────────────────────────────────────────────

  serviceDeskCounts(): Promise<{ pendingApprovals: number; queue: number }> {
    return this.call("GET", "/api/v1/service-desk/counts");
  }

  catalog(): Promise<CatalogCategory[]> {
    return this.call("GET", "/api/v1/service-desk/catalog");
  }

  intake(description: string): Promise<IntakeSuggestion> {
    return this.call("POST", "/api/v1/service-desk/ai/intake", { description: description.slice(0, 3000) }, 120_000);
  }

  createRequest(body: { catalogItemId: string; title: string; description?: string; businessJustification?: string; priority: RequestPriority; formValues: Record<string, unknown> }): Promise<ServiceRequest> {
    return this.call("POST", "/api/v1/service-desk/requests", { ...body, submit: true });
  }

  pendingApprovals(): Promise<ServiceRequest[]> {
    return this.call("GET", "/api/v1/service-desk/approvals?state=pending&limit=50");
  }

  approveRequest(id: string, comment?: string): Promise<ServiceRequest> {
    return this.call("POST", `/api/v1/requests/${id}/approve`, comment ? { comment } : {});
  }

  rejectRequest(id: string, comment: string): Promise<ServiceRequest> {
    return this.call("POST", `/api/v1/requests/${id}/reject`, { comment });
  }

  myRequests(): Promise<ServiceRequest[]> {
    return this.call("GET", "/api/v1/service-desk/requests?scope=mine&view=open&limit=20");
  }

  // ── Test runs ─────────────────────────────────────────────────────────────

  pendingRuns(projectId: string): Promise<TestRun[]> {
    return this.call("GET", `/api/v1/test-runs?projectId=${encodeURIComponent(projectId)}&pending=true&limit=50`);
  }

  runResults(runId: string): Promise<RunResult[]> {
    return this.call("GET", `/api/v1/test-run-results?runId=${encodeURIComponent(runId)}&limit=100`);
  }

  updateResult(id: string, body: { status: ResultStatus | null; actualResult?: string; notes?: string }): Promise<RunResult> {
    return this.call("PATCH", `/api/v1/test-run-results/${id}`, body);
  }

  private async call<T>(method: string, path: string, body?: unknown, timeoutMs = 60_000, retried = false): Promise<T> {
    const tokens = await storedTokens(this.apiUrl);
    if (!tokens) throw new ApiError("You're signed out of ServiceDesk4u.", 401);

    const isForm = body instanceof FormData;
    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}${path}`, {
        method,
        headers: {
          ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${tokens.accessToken}`,
          "X-ServiceDesk4u-Client": `chrome-extension ${VERSION}`,
        },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      throw new ApiError(timedOut ? TOO_LONG : `Could not reach ServiceDesk4u. ${e instanceof Error ? e.message : ""}`.trim(), 0);
    }

    if (res.status === 401 && !retried && (await this.refresh(tokens.accessToken))) {
      return this.call<T>(method, path, body, timeoutMs, true);
    }
    const envelope = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
    if (!res.ok || !envelope?.success) {
      const firstField = envelope?.errors?.[0]?.message;
      throw new ApiError(firstField ? `${envelope?.message ?? "Request failed"}: ${firstField}` : envelope?.message ?? `Request failed (${res.status})`, res.status, envelope?.errors ?? []);
    }
    return envelope.data as T;
  }

  // True when there are working tokens to retry with.
  private async refresh(failedAccessToken: string): Promise<boolean> {
    return await navigator.locks.request(`servicedesk4u-refresh:${this.apiUrl}`, async (): Promise<boolean> => {
      const current = await storedTokens(this.apiUrl);
      if (!current) return false;
      // Another page refreshed while this one waited for the lock.
      if (current.accessToken !== failedAccessToken) return true;
      if (!current.refreshToken) return false;

      const res = await fetch(`${this.apiUrl}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      }).catch(() => null);
      if (!res) return false; // offline: keep the tokens, the next try may work
      const body = (await res.json().catch(() => null)) as ApiEnvelope<{ tokens: Tokens }> | null;
      if (!res.ok || !body?.data?.tokens) {
        // The refresh token is spent or expired: sign out properly, so every
        // page shows the sign-in form instead of failing call after call.
        if (res.status === 401 || res.status === 403) await chrome.storage.local.remove(tokenKey(this.apiUrl));
        return false;
      }
      // Signed out while this was on its way: the new pair mustn't bring the
      // session back, so it's ended instead.
      if ((await storedTokens(this.apiUrl))?.refreshToken !== current.refreshToken) {
        await endSession(this.apiUrl, body.data.tokens);
        return false;
      }
      await chrome.storage.local.set({ [tokenKey(this.apiUrl)]: body.data.tokens });
      return true;
    });
  }
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
