// src/vscode/bugPanel.ts
// The "Bug reports" view: the project's bugs from ServiceDesk4u, and for each
// one, the bug agent working in the open folder: Investigate, and Apply fix
// (the developer reviews each proposed change). No test is run for now; the
// other modes (Run bug test, Regression test, Verify fix, Set up tests, Run all
// bug tests) are still here, switched off in bugs/modes.ts.
//
// Runs live here, not in the webview, so hiding the view keeps them going.
// One run at a time (a batch counts as one): two test runs at once in the
// same workspace would get in each other's way.
//
// Every result is recorded on the bug in ServiceDesk4u, so the team sees in
// the web app that a developer looked at it, and what the tests said.
import * as vscode from "vscode";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import {
  ServiceDesk4uApiError,
  type BugAgentMode,
  type BugCheckRow,
  type BugItem,
  type BugTestCaseDraft,
  type LatestBugCheck,
  type SavedBugTestCase,
} from "../api/servicedesk4uClient";
import { runBugAgent, type BugAgentEvent, type BugRunResult, type InstallRequest, type ProposedChange } from "../bugs/bugLoop";
import { detectRunners, type TestRunner } from "../bugs/runners";
import { ENABLED_MODES, TESTS_ENABLED, isEnabledMode } from "../bugs/modes";
import { OUTCOME_LABEL, type AgentReport, type FileChange, type PackageInstall, type RecordedRun } from "../bugs/outcome";
import { insideRoot } from "../bugs/safety";
import { installArgs, packageManagerFor, runInstall, type InstallResult } from "../bugs/testTooling";
import { head } from "../agent/git";
import { ServiceDesk4uAuth } from "./auth";
import { endpoints } from "./environment";
import { confirmRepo, pickProject, projectForFolder, type PlacedProject } from "./projectPlaces";
import { bugFindings, bugSource, type FailedTest } from "../prompts/sources";
import type { PromptLauncher } from "./promptPanel";

const CONSENT_KEY = "servicedesk4u.consentedFolders"; // shared with the guide panel
const RUN_CONSENT_KEY = "servicedesk4u.consentedTestRuns";
const LAST_PROJECT_KEY = "servicedesk4u.lastProject";
const UNRESOLVED = new Set(["Open", "In Progress", "Reopened"]);
const PROPOSED_SCHEME = "servicedesk4u-proposed";

const MODE_LABEL: Record<BugAgentMode, string> = {
  investigate: "Investigate",
  test: "Run bug test",
  regression: "Generate regression test",
  fix: "Apply fix",
  verify: "Verify fix",
  setup: "Set up tests",
};

interface RunView {
  bugId: string;
  mode: BugAgentMode;
  status: "running" | "done" | "error" | "cancelled";
  events: { n: number; maxSteps: number; action: string; target: string; thought: string }[];
  runs: RunSummary[];
  changes: FileChange[];
  installs: PackageInstall[];
  result?: StoredReport & { outcome: string; outcomeLabel: string; recorded: boolean; recordError?: string };
  message?: string;
}

// A test run as recorded (and shown): no output tail, failures capped.
interface RunSummary {
  runner: string;
  command: string;
  path: string;
  pattern: string;
  started: boolean;
  exitCode: number | null;
  executed: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  error?: string;
  failures: { name: string; message: string; file: string | null; line: number | null }[];
}

// What is sent to ServiceDesk4u as a check's report, and rendered in the view.
interface StoredReport {
  agent: AgentReport | null;
  warnings: string[];
  runs: RunSummary[];
  changes: FileChange[];
  installs?: PackageInstall[];
  filesRead: string[];
  steps: number;
  creditsCharged: number;
  stoppedBecause?: string;
}

interface BatchView {
  total: number;
  done: number;
  current: string; // "BF-014: Login returns 500"
  results: { bugId: string; outcome: string; label: string; error?: string }[];
  status: "running" | "done" | "cancelled";
}

type FromWebview =
  | { type: "ready" }
  | { type: "signIn" }
  | { type: "openSettings" }
  | { type: "showLog" }
  | { type: "selectProject"; projectId: string }
  | { type: "selectFolder"; folder: string }
  | { type: "refresh" }
  | { type: "select"; bugId: string | null }
  | { type: "run"; bugId: string; mode: BugAgentMode; instructions: string }
  | { type: "runAll"; bugIds: string[] }
  | { type: "cancel" }
  | { type: "openFile"; path: string; line?: number | null }
  | { type: "openBug"; bugId: string }
  | { type: "markFixed"; bugId: string }
  | { type: "aiPrompt"; bugId: string }
  | { type: "saveCase"; bugId: string; draft: BugTestCaseDraft | null; test: { path: string; name?: string; runner?: string } | null }
  | { type: "openCase"; bugId: string };

const summarize = (r: RecordedRun): RunSummary => ({
  runner: r.runner,
  command: r.command,
  path: r.path,
  pattern: r.pattern,
  started: r.started,
  exitCode: r.exitCode,
  executed: r.executed,
  passed: r.passed,
  failed: r.failed,
  skipped: r.skipped,
  durationMs: r.durationMs,
  error: r.error,
  failures: r.failures.slice(0, 10).map((f) => ({ ...f, message: f.message.slice(0, 1500) })),
});

// The test case to save for a bug: the agent's draft, cut to the test case
// API's limits, or (when the agent wrote none) the bug's own steps and
// expected behaviour. Priority follows the bug's severity.
const PRIORITY_FOR_SEVERITY: Record<string, BugTestCaseDraft["priority"]> = { Critical: "Critical", Major: "High", Minor: "Medium", Trivial: "Low" };
const PRIORITIES = new Set(["Low", "Medium", "High", "Critical"]);

export function caseFrom(draft: BugTestCaseDraft | null, bug: BugItem): BugTestCaseDraft {
  const clean = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");
  const steps = (Array.isArray(draft?.steps) ? draft!.steps : bug.stepsToReproduce).map((s) => clean(s, 1000)).filter(Boolean).slice(0, 30);
  return {
    title: clean(draft?.title, 200) || clean(bug.title, 200) || bug.referenceCode,
    steps: steps.length ? steps : [clean(bug.description, 1000) || `Do what ${bug.referenceCode} describes: ${bug.title}`.slice(0, 1000)],
    expectedResult:
      clean(draft?.expectedResult, 3000) || clean(bug.expectedBehavior, 3000) || `The problem in ${bug.referenceCode} doesn't happen: ${bug.title}`.slice(0, 3000),
    priority: draft && PRIORITIES.has(draft.priority) ? draft.priority : PRIORITY_FOR_SEVERITY[bug.severity] ?? "Medium",
  };
}

function storedReport(r: BugRunResult): StoredReport {
  return {
    agent: r.report,
    warnings: r.warnings,
    runs: r.runs.map(summarize),
    changes: r.changes,
    ...(r.installs.length ? { installs: r.installs } : {}),
    filesRead: r.filesRead.slice(0, 200),
    steps: r.steps,
    creditsCharged: r.creditsCharged,
    stoppedBecause: r.stoppedBecause,
  };
}

// Proposed file contents, shown on the right of a diff before approval.
class ProposedContent implements vscode.TextDocumentContentProvider {
  private readonly docs = new Map<string, string>();
  set(text: string, name: string): vscode.Uri {
    const id = randomBytes(6).toString("hex");
    this.docs.set(id, text);
    return vscode.Uri.from({ scheme: PROPOSED_SCHEME, path: `/${id}/${name}` });
  }
  forget(uri: vscode.Uri): void {
    this.docs.delete(uri.path.split("/")[1]);
  }
  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.path.split("/")[1]) ?? "";
  }
}

export class BugPanel implements vscode.WebviewViewProvider {
  static readonly viewId = "servicedesk4u.bugPanel";

  private view?: vscode.WebviewView;
  private projects: PlacedProject[] = [];
  private projectId = "";
  private folder = "";
  private bugs: BugItem[] = [];
  private bugsError = "";
  private loading = false;
  private checks: Record<string, Record<string, LatestBugCheck>> = {};
  private runners: TestRunner[] = [];
  private runnersFolder = "";
  private runs = new Map<string, RunView>();
  private batch: BatchView | null = null;
  private selectedBugId: string | null = null;
  private history: { bugId: string; rows: BugCheckRow[]; loading: boolean; error: string } | null = null;
  private busy = false;
  // Bugs being marked Fixed right now (the button waits for the server).
  private marking = new Set<string>();
  // Test cases saved from here this session, by bug.
  private savedCases = new Map<string, SavedBugTestCase & { suiteName: string }>();
  private meId: string | null = null;
  private abort?: AbortController;
  private postTimer?: NodeJS.Timeout;
  private readonly proposed = new ProposedContent();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: ServiceDesk4uAuth,
    private readonly log: vscode.OutputChannel,
    private readonly version: string,
    private readonly prompts?: PromptLauncher
  ) {
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(PROPOSED_SCHEME, this.proposed));
    auth.onDidChange(() => {
      this.projects = [];
      this.bugs = [];
      this.meId = null;
      void this.load();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(m));
  }

  async focus(): Promise<void> {
    await vscode.commands.executeCommand(`${BugPanel.viewId}.focus`);
  }

  cancel(): void {
    this.abort?.abort();
  }

  async refreshCommand(): Promise<void> {
    await this.focus();
    await this.loadBugs();
  }

  // From the command palette: every unresolved bug in the project.
  async runAllCommand(): Promise<void> {
    await this.focus();
    if (!TESTS_ENABLED) return void vscode.window.showInformationMessage("Running bug tests is turned off for now. Use Investigate or Apply fix on a bug.");
    if (!this.bugs.length) await this.loadBugs();
    await this.runAll(this.bugs.filter((b) => UNRESOLVED.has(b.status)).map((b) => b.id));
  }

  // From the command palette: pick a bug, then what to do with it.
  async pickBugCommand(): Promise<void> {
    if (!this.bugs.length) await this.loadBugs();
    const bug = await vscode.window.showQuickPick(
      this.bugs.map((b) => ({ label: `${b.referenceCode}: ${b.title}`, description: `${b.severity} · ${b.status}`, bug: b })),
      { placeHolder: "Which bug?", matchOnDescription: true }
    );
    if (!bug) return;
    const mode = await vscode.window.showQuickPick(
      ENABLED_MODES.map((m) => ({ label: MODE_LABEL[m], mode: m })),
      { placeHolder: `What should the agent do with ${bug.bug.referenceCode}?` }
    );
    if (!mode) return;
    await this.focus();
    this.selectedBugId = bug.bug.id;
    void this.loadHistory(bug.bug.id);
    await this.run(bug.bug.id, mode.mode, "");
  }

  private async onMessage(m: FromWebview): Promise<void> {
    switch (m.type) {
      case "ready":
        await this.load();
        return;
      case "signIn":
        await this.auth.signIn();
        return;
      case "openSettings":
        await vscode.commands.executeCommand("workbench.action.openSettings", "servicedesk4u");
        return;
      case "showLog":
        this.log.show();
        return;
      case "selectProject":
        this.projectId = m.projectId;
        await this.context.workspaceState.update(LAST_PROJECT_KEY, m.projectId);
        this.selectedBugId = null;
        await this.loadBugs();
        return;
      case "selectFolder": {
        this.folder = m.folder;
        // Another repository may belong to another project: switch to it.
        const listed = await projectForFolder(this.projects, this.folder);
        if (listed && listed.id !== this.projectId) {
          this.projectId = listed.id;
        this.selectedBugId = null;
          await this.loadBugs();
          return;
        }
        this.post();
        return;
      }
      case "refresh":
        this.runnersFolder = "";
        await this.loadBugs();
        return;
      case "select":
        this.selectedBugId = m.bugId;
        this.post();
        if (m.bugId) await this.loadHistory(m.bugId);
        return;
      case "run":
        await this.run(m.bugId, m.mode, m.instructions);
        return;
      case "runAll":
        if (TESTS_ENABLED) await this.runAll(m.bugIds);
        return;
      case "cancel":
        this.cancel();
        return;
      case "openFile":
        await this.openFile(m.path, m.line ?? null);
        return;
      case "openBug": {
        const bug = this.bugs.find((b) => b.id === m.bugId);
        if (bug) await vscode.env.openExternal(vscode.Uri.parse(`${endpoints().appUrl}/projects/${bug.projectId}/bugs/${bug.id}`));
        return;
      }
      case "markFixed":
        await this.markFixed(m.bugId);
        return;
      case "aiPrompt":
        await this.aiPrompt(m.bugId);
        return;
      case "saveCase":
        await this.saveCase(m.bugId, m.draft, m.test);
        return;
      case "openCase":
        await this.openCase(m.bugId);
        return;
    }
  }

  // What the bug agent has already found out about a bug: this session's run, else
  // the latest recorded checks. Used to give the developer's own AI agent a head start.
  private async priorFindings(bugId: string): Promise<{ investigation: AgentReport | null; failures: FailedTest[] }> {
    const stored: Partial<StoredReport>[] = [];
    const run = this.runs.get(bugId)?.result;
    if (run) stored.push(run);
    try {
      const client = await this.auth.client();
      const rows = this.history?.bugId === bugId && this.history.rows.length ? this.history.rows : client ? await client.bugCheckHistory(bugId) : [];
      stored.push(...rows.map((r) => r.report as Partial<StoredReport>));
    } catch (e) {
      // The prompt is still worth having without earlier findings.
      this.log.appendLine(`Couldn't load earlier checks for the prompt: ${e instanceof Error ? e.message : String(e)}`);
    }
    return bugFindings(stored);
  }

  // "Generate AI fix prompt": a prompt for the developer's own AI coding agent,
  // filled in from the bug. Built on this machine; nothing is sent anywhere.
  private async aiPrompt(bugId: string): Promise<void> {
    const bug = this.bugs.find((b) => b.id === bugId);
    if (!bug || !this.prompts) return;
    const { investigation, failures } = await this.priorFindings(bugId);
    await this.prompts.openWith(bugSource({ bug, investigation, failures }));
  }

  // From the command palette: pick an unresolved bug and mark it Fixed.
  async markFixedCommand(): Promise<void> {
    if (!this.bugs.length) await this.loadBugs();
    const open = this.bugs.filter((b) => UNRESOLVED.has(b.status));
    if (!open.length) {
      vscode.window.showInformationMessage("No unresolved bugs in this project.");
      return;
    }
    const pick = await vscode.window.showQuickPick(
      open.map((b) => {
        const proof = this.fixEvidence(b.id);
        return { label: `${b.referenceCode}: ${b.title}`, description: `${b.status}${proof.verified ? " · fix verified" : ""}`, bug: b };
      }),
      { placeHolder: "Which bug is fixed?", matchOnDescription: true }
    );
    if (pick) await this.markFixed(pick.bug.id);
  }

  // Marks a bug Fixed in ServiceDesk4u. Its assignee hands it over for review
  // (the same as the web app's reminder); anyone else sets the status, which
  // the server allows for the project's team lead, or for the reporter where
  // the organisation lets reporters change status. Either way the reporter
  // then confirms it (Closed) or reopens it. An optional note goes on the bug
  // as a comment, filled in with the latest verified result when there is one.
  async markFixed(bugId: string): Promise<void> {
    const client = await this.auth.client();
    const bug = this.bugs.find((b) => b.id === bugId);
    if (!client || !bug || this.marking.has(bugId)) return;
    if (!UNRESOLVED.has(bug.status)) {
      vscode.window.showInformationMessage(`${bug.referenceCode} is already ${bug.status}.`);
      return;
    }
    if (this.runs.get(bugId)?.status === "running") {
      vscode.window.showInformationMessage(`The agent is still working on ${bug.referenceCode}. Wait for it, or stop it first.`);
      return;
    }

    const proof = this.fixEvidence(bugId);
    const reporter = bug.reportedBy?.name ?? "the reporter";
    const confirm = "Mark as fixed";
    const choice = await vscode.window.showWarningMessage(
      `Mark ${bug.referenceCode} as Fixed?`,
      {
        modal: true,
        detail: [
          bug.title,
          proof.verified
            ? `Latest result: ${proof.line}`
            : `No test has shown the fix works yet${proof.line ? ` (latest: ${proof.line})` : ""}. "Verify fix" can check it first.`,
          `${reporter} will then confirm it or reopen it.`,
        ].join("\n\n"),
      },
      confirm
    );
    if (choice !== confirm) return;

    const note = await vscode.window.showInputBox({
      title: `${bug.referenceCode}: a note for ${reporter} (optional)`,
      prompt: "Added to the bug as a comment. Leave it empty for no comment. Esc cancels.",
      value: await this.fixNote(bugId, proof),
      ignoreFocusOut: true,
      validateInput: (v) => (v.length > 2000 ? "Keep the note under 2,000 characters." : undefined),
    });
    if (note === undefined) return;

    this.marking.add(bugId);
    this.post();
    try {
      if (this.meId === null) this.meId = await client.me().then((u) => u.id).catch(() => "");
      const updated =
        bug.assignedTo && bug.assignedTo.id === this.meId
          ? await client.submitBugForReview(bugId)
          : await client.setBugStatus(bugId, "Fixed");
      const i = this.bugs.findIndex((b) => b.id === bugId);
      if (i >= 0) this.bugs[i] = { ...this.bugs[i], ...updated, status: updated?.status ?? "Fixed" };
      this.log.appendLine(`Marked ${bug.referenceCode} as Fixed.`);

      let commentError = "";
      if (note.trim()) {
        await client.addBugComment(bugId, note.trim()).catch((e) => {
          commentError = e instanceof Error ? e.message : String(e);
          this.log.appendLine(`Couldn't add the note to ${bug.referenceCode}: ${commentError}`);
        });
      }
      const done = `${bug.referenceCode} is now Fixed. ${reporter} will be asked to confirm it.`;
      if (commentError) vscode.window.showWarningMessage(`${done} The note wasn't added: ${commentError}`);
      else vscode.window.showInformationMessage(done);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`Couldn't mark ${bug.referenceCode} as Fixed: ${msg}`);
      const hint =
        e instanceof ServiceDesk4uApiError && e.statusCode === 403
          ? " Its assignee or the project's team lead can mark it Fixed."
          : "";
      vscode.window.showErrorMessage(`Couldn't mark ${bug.referenceCode} as Fixed: ${msg}${hint}`);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 409) void this.loadBugs();
    } finally {
      this.marking.delete(bugId);
      this.post();
    }
  }

  // The newest fix or verification on a bug, and whether it showed the fix works.
  private fixEvidence(bugId: string): { verified: boolean; line: string; row?: BugCheckRow; latest?: LatestBugCheck } {
    const c = this.checks[bugId] ?? {};
    const latest = [c.fix, c.verify].filter((x): x is LatestBugCheck => Boolean(x)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!latest) return { verified: false, line: "" };
    const row = this.history?.bugId === bugId ? this.history.rows.find((r) => r.kind === latest.kind && r.createdAt === latest.createdAt) : undefined;
    const when = new Date(latest.createdAt).toLocaleString();
    return {
      verified: latest.outcome === "fix_verified" || latest.outcome === "verified",
      line: `${MODE_LABEL[latest.kind]}: ${OUTCOME_LABEL[latest.outcome]}, ${when}${latest.userName ? ` by ${latest.userName}` : ""}`,
      row,
      latest,
    };
  }

  // What the note starts as: the verified result and where, or just where.
  private async fixNote(bugId: string, proof: ReturnType<BugPanel["fixEvidence"]>): Promise<string> {
    let branch = proof.row?.branch ?? null;
    let commit = proof.row?.commitHash ?? null;
    if (!proof.row && this.folder) {
      const git = await head(this.folder).catch(() => null);
      branch = git?.branch ?? null;
      commit = git?.commit && /^[0-9a-f]{7,40}$/i.test(git.commit) ? git.commit : null;
    }
    const where = [branch ? `branch ${branch}` : "", commit ? `commit ${commit.slice(0, 8)}` : ""].filter(Boolean).join(", ");
    if (proof.verified && proof.latest) {
      const summary = proof.latest.summary ? ` ${proof.latest.summary.slice(0, 600)}` : "";
      return `Fixed${where ? ` on ${where}` : ""}. Checked in VS Code: ${OUTCOME_LABEL[proof.latest.outcome]}.${summary}`;
    }
    return where ? `Fixed on ${where}. Not yet verified by a test.` : "";
  }

  private folders(): { name: string; path: string }[] {
    return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => ({ name: f.name, path: f.uri.fsPath }));
  }

  private async load(): Promise<void> {
    const client = await this.auth.client();
    if (client && !this.projects.length) {
      try {
        this.projects = await client.listProjects();
      } catch (e) {
        this.bugsError = e instanceof Error ? e.message : String(e);
        if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      }
    }
    if (!this.folder) this.folder = this.folders()[0]?.path ?? "";
    const last = this.context.workspaceState.get<string>(LAST_PROJECT_KEY) ?? "";
    // The project listing this folder's git repository, else the last one used here.
    if (!this.projectId) this.projectId = await pickProject(this.projects, this.folder, last);
    if (client && this.projectId && !this.bugs.length) await this.loadBugs();
    else this.post();
  }

  private async loadBugs(): Promise<void> {
    const client = await this.auth.client();
    if (!client || !this.projectId) return this.post();
    this.loading = true;
    this.bugsError = "";
    this.post();
    try {
      const [bugs, latest] = await Promise.all([
        client.listBugs(this.projectId),
        client.latestBugChecks(this.projectId).catch((e) => {
          // An older server without the bug runner: the list still works.
          this.log.appendLine(`Couldn't load earlier bug checks: ${e instanceof Error ? e.message : String(e)}`);
          return [] as LatestBugCheck[];
        }),
      ]);
      this.bugs = bugs;
      this.checks = {};
      for (const c of latest) (this.checks[c.bugId] ??= {})[c.kind] = c;
      this.log.appendLine(`Fetched ${bugs.length} bug reports.`);
    } catch (e) {
      this.bugsError = e instanceof Error ? e.message : String(e);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
    } finally {
      this.loading = false;
    }
    this.post();
  }

  private async loadHistory(bugId: string): Promise<void> {
    const client = await this.auth.client();
    if (!client) return;
    this.history = { bugId, rows: this.history?.bugId === bugId ? this.history.rows : [], loading: true, error: "" };
    this.post();
    try {
      const rows = await client.bugCheckHistory(bugId);
      if (this.history?.bugId === bugId) this.history = { bugId, rows, loading: false, error: "" };
    } catch (e) {
      if (this.history?.bugId === bugId) this.history = { bugId, rows: [], loading: false, error: e instanceof Error ? e.message : String(e) };
    }
    this.post();
  }

  // Posts the state, at most every 100 ms (a run sends many events).
  private post(): void {
    if (this.postTimer) return;
    this.postTimer = setTimeout(() => {
      this.postTimer = undefined;
      void this.postNow();
    }, 100);
  }

  private async postNow(): Promise<void> {
    if (!this.view) return;
    await this.view.webview.postMessage({
      type: "state",
      signedIn: await this.auth.isSignedIn(),
      email: this.auth.email() ?? "",
      environment: endpoints().environment,
      apiUrl: endpoints().apiUrl,
      projects: this.projects,
      projectId: this.projectId,
      folders: this.folders(),
      folder: this.folder,
      bugs: this.bugs,
      bugsError: this.bugsError,
      loading: this.loading,
      checks: this.checks,
      runners: this.runners.map((r) => ({ id: r.id, label: r.label })),
      modes: ENABLED_MODES,
      testsEnabled: TESTS_ENABLED,
      runs: Object.fromEntries(this.runs),
      batch: this.batch,
      selectedBugId: this.selectedBugId,
      history: this.history,
      busy: this.busy,
      marking: [...this.marking],
      savedCases: Object.fromEntries(this.savedCases),
      outcomeLabels: OUTCOME_LABEL,
    });
  }

  // Code goes to the AI and tests run on this machine: say so once per folder.
  private async confirmFolder(folder: string): Promise<boolean> {
    // A project that lists other repositories than this folder's: ask first.
    if (!(await confirmRepo(this.projects.find((p) => p.id === this.projectId), folder))) return false;
    const sent = this.context.globalState.get<string[]>(CONSENT_KEY) ?? [];
    const ran = this.context.globalState.get<string[]>(RUN_CONSENT_KEY) ?? [];
    // Running tests is a separate consent, asked only while tests can run.
    if (sent.includes(folder) && (!TESTS_ENABLED || ran.includes(folder))) return true;
    const always = "Continue, don't ask again for this folder";
    const choice = await vscode.window.showWarningMessage(
      "Let ServiceDesk4u's agent work on this bug in your code?",
      {
        modal: true,
        detail:
          `The agent reads parts of ${folder} (folder listings, up to 300 lines of a file at a time, search results) and sends them to your ServiceDesk4u server and its AI provider. ` +
          "It can also open the files attached in ServiceDesk4u (screenshots, PDFs, documents, logs, zip archives); those go to the AI provider too. " +
          "Secrets (.env files, keys, certificates) are never read.\n\n" +
          (TESTS_ENABLED
            ? "It can run the test runners found in this folder (Jest, Vitest, Node's test runner, pytest, go test, dotnet test, cargo test) on this machine, with your environment. " +
              "Set up tests can also install test tooling (Vitest, Jest, Testing Library…) as dev dependencies, only after you approve the exact command. It never runs other commands.\n\n" +
              "It changes no file without showing you the change first. Investigate and Verify never change files."
            : "It runs no tests and no commands on this machine. It changes no file without showing you the change first, and Investigate never changes files."),
      },
      "Continue",
      always
    );
    if (choice === always) {
      await this.context.globalState.update(CONSENT_KEY, [...new Set([...sent, folder])]);
      if (TESTS_ENABLED) await this.context.globalState.update(RUN_CONSENT_KEY, [...new Set([...ran, folder])]);
    }
    return choice === "Continue" || choice === always;
  }

  private async ensureRunners(folder: string): Promise<TestRunner[]> {
    if (this.runnersFolder !== folder) {
      this.runners = await detectRunners(folder);
      this.runnersFolder = folder;
      this.log.appendLine(`Test runners in ${folder}: ${this.runners.map((r) => r.id).join(", ") || "none found"}`);
    }
    return this.runners;
  }

  // The latest earlier report on this bug, for verify and fix, and the tests it named.
  private async previous(bugId: string): Promise<{ text: string; tests: AgentReport["regressionTests"] }> {
    const client = await this.auth.client();
    const rows = (await client?.bugCheckHistory(bugId, 20).catch(() => [])) ?? [];
    const withReport = rows.find((r) => (r.report as Partial<StoredReport>).agent);
    const agent = (withReport?.report as Partial<StoredReport> | undefined)?.agent ?? null;
    const withTests = rows.map((r) => (r.report as Partial<StoredReport>).agent).find((a) => a?.regressionTests?.length);
    return {
      text: agent ? JSON.stringify({ kind: withReport!.kind, outcome: withReport!.outcome, report: agent }).slice(0, 20_000) : "",
      tests: withTests?.regressionTests ?? [],
    };
  }

  private settings() {
    const c = vscode.workspace.getConfiguration("servicedesk4u");
    return {
      maxSteps: c.get<number>("bugs.maxSteps") ?? 30,
      batchMaxSteps: c.get<number>("bugs.batchMaxSteps") ?? 12,
      testTimeoutMs: (c.get<number>("bugs.testTimeoutSeconds") ?? 300) * 1000,
    };
  }

  // One run of the agent on one bug, recorded on the bug afterwards.
  private async run(bugId: string, mode: BugAgentMode, instructions: string): Promise<void> {
    if (!isEnabledMode(mode)) {
      vscode.window.showInformationMessage(`${MODE_LABEL[mode]} is turned off for now. Use Investigate or Apply fix.`);
      return;
    }
    if (this.busy) {
      vscode.window.showInformationMessage("Another bug run is in progress. Wait for it, or stop it first.");
      return;
    }
    const bug = this.bugs.find((b) => b.id === bugId);
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    if (!bug) return;
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) {
      vscode.window.showWarningMessage("Open the bug's code folder in VS Code first.");
      return;
    }
    if (!(await this.confirmFolder(folder))) return;
    if (mode === "fix") {
      const go = await vscode.window.showWarningMessage(
        `Ask the agent to fix ${bug.referenceCode}?`,
        {
          modal: true,
          detail: TESTS_ENABLED
            ? "It will propose changes to your code and a regression test. You'll see each change as a diff and approve or reject it. Nothing is changed without your approval, and nothing is committed."
            : "It will propose changes to your code. You'll see each change as a diff and approve or reject it. It runs no tests: run yours after you've reviewed the change. Nothing is changed without your approval, and nothing is committed.",
        },
        "Start"
      );
      if (go !== "Start") return;
    }
    if (mode === "setup") {
      const go = await vscode.window.showWarningMessage(
        `Set up tests for ${bug.referenceCode}?`,
        {
          modal: true,
          detail:
            "The agent picks a test runner for the part of the code this bug is in (Vitest, Jest…), proposes installing it as dev dependencies, adds its config and a test script, and writes the bug's first test. " +
            "You approve the install command and every file before anything happens. Only test files, test config files and package.json's scripts can be changed, and nothing is committed.",
        },
        "Start"
      );
      if (go !== "Start") return;
    }

    this.busy = true;
    this.abort = new AbortController();
    const view: RunView = { bugId, mode, status: "running", events: [], runs: [], changes: [], installs: [] };
    this.runs.set(bugId, view);
    this.selectedBugId = bugId;
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — ${MODE_LABEL[mode]}: ${bug.referenceCode} ${bug.title}`);

    try {
      await vscode.window.withProgress({ location: { viewId: BugPanel.viewId }, title: MODE_LABEL[mode] }, async () => {
        // Look again each run: a runner may have been added since. With tests
        // off none is looked for or offered, so the agent can't run one.
        this.runnersFolder = "";
        const runners = TESTS_ENABLED ? await this.ensureRunners(folder) : [];
        const prev = mode === "verify" || mode === "fix" || mode === "test" || mode === "setup" ? await this.previous(bugId) : { text: "", tests: [] };
        const s = this.settings();
        const signal = this.abort!.signal;
        const result = await runBugAgent({
          client,
          root: folder,
          bug,
          mode,
          runners,
          testsOff: !TESTS_ENABLED,
          maxSteps: s.maxSteps,
          testTimeoutMs: s.testTimeoutMs,
          previousReport: prev.text,
          knownTests: prev.tests,
          instructions,
          signal: this.abort!.signal,
          approve: (c) => this.approveChange(folder, c, signal),
          install: mode === "setup" ? (r) => this.approveInstall(folder, r, signal) : undefined,
          onEvent: (e) => this.onEvent(view, e),
        });
        // Setup may have added a runner: keep what the agent found last.
        if (TESTS_ENABLED) {
          this.runners = result.runners;
          this.runnersFolder = folder;
        }
        await this.finish(bug, view, result, folder);
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      view.status = this.abort?.signal.aborted ? "cancelled" : "error";
      view.message = view.status === "cancelled" ? "Stopped. Nothing was recorded." : message;
      this.log.appendLine(`Stopped: ${message}`);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      else if (view.status === "error") vscode.window.showErrorMessage(`${MODE_LABEL[mode]} failed: ${message}`);
    } finally {
      this.busy = false;
      this.abort = undefined;
      this.post();
    }
  }

  private onEvent(view: RunView, e: BugAgentEvent): void {
    switch (e.type) {
      case "start":
        this.log.appendLine(`Reading ${e.repository}. Test runners: ${e.runners.join(", ") || "none"}`);
        break;
      case "step":
        view.events.push({ n: e.n, maxSteps: e.maxSteps, action: e.action, target: e.target, thought: e.thought });
        if (view.events.length > 80) view.events.shift();
        this.log.appendLine(`[${e.n}/${e.maxSteps}] ${e.action} ${e.target} — ${e.thought}`);
        break;
      case "tests":
        view.runs.push(summarize(e.run));
        this.log.appendLine(`  tests: ${e.run.command}\n  ${e.run.started ? `${e.run.passed} passed, ${e.run.failed} failed, ${e.run.skipped} skipped` : `didn't run: ${e.run.error}`}`);
        if (e.run.outputTail) this.log.appendLine(e.run.outputTail.split("\n").map((l) => `    ${l}`).join("\n"));
        break;
      case "change":
        view.changes.push(e.change);
        this.log.appendLine(`  ${e.change.applied ? "applied" : "rejected"}: ${e.change.kind} ${e.change.path}`);
        break;
      case "install":
        view.installs.push(e.install);
        this.log.appendLine(`  ${e.install.applied ? "installed" : e.install.command ? "install failed" : "not installed"}: ${e.install.packages.join(" ")} in ${e.install.folder}`);
        break;
      case "runners":
        this.log.appendLine(`  test runners now: ${e.runners.join(", ") || "none"}`);
        break;
      case "retry":
        this.log.appendLine(`  the AI didn't answer (${e.message}); retry ${e.attempt} of ${e.of} in ${e.waitSeconds}s`);
        break;
      case "done":
        this.log.appendLine(`Outcome: ${OUTCOME_LABEL[e.outcome]}`);
        break;
    }
    this.post();
  }

  // Records the result on the bug and shows it.
  private async finish(bug: BugItem, view: RunView, result: BugRunResult, folder: string): Promise<boolean> {
    const report = storedReport(result);
    const label = OUTCOME_LABEL[result.outcome];
    view.status = "done";
    view.result = { ...report, outcome: result.outcome, outcomeLabel: label, recorded: false };
    const client = await this.auth.client();
    try {
      const git = await head(folder).catch(() => ({ commit: "", branch: null as string | null }));
      const saved = await client!.recordBugCheck(bug.id, {
        kind: result.mode,
        outcome: result.outcome,
        summary: (result.report?.summary ?? result.warnings.join(" ")).slice(0, 2000),
        report: report as unknown as Record<string, unknown>,
        repository: path.basename(folder).slice(0, 200),
        branch: git.branch?.slice(0, 200) ?? null,
        commitHash: /^[0-9a-f]{7,40}$/i.test(git.commit) ? git.commit : null,
        toolVersion: `vscode-extension ${this.version}`.slice(0, 60),
        durationMs: result.durationMs,
      });
      view.result.recorded = true;
      (this.checks[bug.id] ??= {})[result.mode] = {
        bugId: bug.id,
        kind: result.mode,
        outcome: result.outcome,
        summary: saved.summary,
        createdAt: saved.createdAt,
        userName: saved.user?.name ?? null,
      };
      if (this.history?.bugId === bug.id) this.history.rows = [saved, ...this.history.rows];
    } catch (e) {
      view.result.recordError = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`Couldn't record the result in ServiceDesk4u: ${view.result.recordError}`);
    }
    this.post();
    if (!this.batch || this.batch.status !== "running") {
      const show = "Show details";
      // A fix the bug's own test showed working: offer to mark it Fixed.
      // With tests off, an applied fix (the developer approved its diff) is offered too.
      const proven = (result.outcome === "fix_verified" || result.outcome === "verified" || (!TESTS_ENABLED && result.outcome === "fix_applied")) && UNRESOLVED.has(this.bugs.find((b) => b.id === bug.id)?.status ?? "");
      const mark = "Mark as fixed";
      void vscode.window
        .showInformationMessage(
          `${bug.referenceCode} — ${MODE_LABEL[result.mode]}: ${label}${result.warnings.length ? ` (${result.warnings[0]})` : ""}`,
          ...(proven ? [mark, show] : [show])
        )
        .then((c) => {
          if (c === mark) void this.markFixed(bug.id);
          else if (c === show) {
            this.selectedBugId = bug.id;
            void this.focus();
            this.post();
          }
        });
    }
    return view.result.recorded;
  }

  // Run all bug tests: one bug at a time, read-only, with progress and Stop.
  private async runAll(bugIds: string[]): Promise<void> {
    if (this.busy) {
      vscode.window.showInformationMessage("Another bug run is in progress. Wait for it, or stop it first.");
      return;
    }
    const bugs = bugIds.map((id) => this.bugs.find((b) => b.id === id)).filter((b): b is BugItem => Boolean(b));
    if (!bugs.length) {
      vscode.window.showInformationMessage("No bugs to run.");
      return;
    }
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) {
      vscode.window.showWarningMessage("Open the bugs' code folder in VS Code first.");
      return;
    }
    if (!(await this.confirmFolder(folder))) return;
    const s = this.settings();
    const go = await vscode.window.showWarningMessage(
      `Run the tests for ${bugs.length} bug${bugs.length === 1 ? "" : "s"}?`,
      {
        modal: true,
        detail: `One bug at a time, the agent finds the tests that check it and runs them (up to ${s.batchMaxSteps} AI steps per bug, each priced like any AI request). No files are changed. You can stop at any time.`,
      },
      "Run all"
    );
    if (go !== "Run all") return;

    this.busy = true;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.batch = { total: bugs.length, done: 0, current: "", results: [], status: "running" };
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — Run all bug tests (${bugs.length})`);
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Running bug tests", cancellable: true },
        async (progress, token) => {
          token.onCancellationRequested(() => this.abort?.abort());
          const runners = await this.ensureRunners(folder);
          for (const bug of bugs) {
            if (signal.aborted) break;
            this.batch!.current = `${bug.referenceCode}: ${bug.title}`;
            progress.report({ message: `${this.batch!.done + 1}/${bugs.length} ${bug.referenceCode}`, increment: 100 / bugs.length });
            const view: RunView = { bugId: bug.id, mode: "test", status: "running", events: [], runs: [], changes: [], installs: [] };
            this.runs.set(bug.id, view);
            this.post();
            try {
              const prev = await this.previous(bug.id);
              const result = await runBugAgent({
                client,
                root: folder,
                bug,
                mode: "test",
                readOnly: true,
                runners,
                maxSteps: s.batchMaxSteps,
                testTimeoutMs: s.testTimeoutMs,
                previousReport: prev.text,
                knownTests: prev.tests,
                signal,
                approve: async () => false,
                onEvent: (e) => this.onEvent(view, e),
              });
              await this.finish(bug, view, result, folder);
              this.batch!.results.push({ bugId: bug.id, outcome: result.outcome, label: OUTCOME_LABEL[result.outcome] });
            } catch (e) {
              if (signal.aborted) {
                view.status = "cancelled";
                view.message = "Stopped. Nothing was recorded.";
                break;
              }
              const message = e instanceof Error ? e.message : String(e);
              view.status = "error";
              view.message = message;
              this.batch!.results.push({ bugId: bug.id, outcome: "error", label: "Couldn't run", error: message });
              this.log.appendLine(`${bug.referenceCode}: ${message}`);
              if (e instanceof ServiceDesk4uApiError && (e.statusCode === 401 || e.statusCode === 402 || e.statusCode === 403)) break; // won't get better for the next bug
            }
            this.batch!.done++;
            this.post();
          }
        }
      );
    } finally {
      const b = this.batch!;
      b.status = signal.aborted ? "cancelled" : "done";
      b.current = "";
      this.busy = false;
      this.abort = undefined;
      this.post();
      const count = (o: string) => b.results.filter((r) => r.outcome === o).length;
      vscode.window.showInformationMessage(
        `${b.status === "cancelled" ? "Stopped after" : "Ran tests for"} ${b.done} of ${b.total} bugs: ${count("test_passed")} passed, ${count("test_failed")} failed, ${count("no_tests")} with no tests, ${count("error")} couldn't run.`
      );
    }
  }

  // Shows the change as a diff and asks. A file with uncommitted changes needs
  // an explicit "on top of my changes". Stopping the run counts as "no".
  private async approveChange(folder: string, change: ProposedChange, signal: AbortSignal): Promise<boolean> {
    const name = path.basename(change.path);
    const right = this.proposed.set(change.after, name);
    const left = change.kind === "create" ? this.proposed.set("", name) : vscode.Uri.file(path.join(folder, change.path));
    await vscode.commands.executeCommand("vscode.diff", left, right, `${change.path} (proposed by ServiceDesk4u)`, { preview: true });
    const apply = change.dirty ? "Apply on top of my changes" : change.kind === "create" ? "Create file" : "Apply change";
    const detail =
      change.dirty === true
        ? `${change.path} has uncommitted changes. Applying edits it as it is now, including your changes.`
        : change.dirty === null
          ? "This folder isn't a git repository (or git isn't installed), so this change can't be undone with git."
          : "";
    const ask = vscode.window.showInformationMessage(
      `${change.kind === "create" ? "Create" : "Change"} ${change.path}? ${change.why}${detail ? ` ${detail}` : ""}`,
      apply,
      "Reject"
    );
    const stopped = new Promise<undefined>((resolve) => signal.addEventListener("abort", () => resolve(undefined), { once: true }));
    const choice = await Promise.race([ask, stopped]);
    this.proposed.forget(right);
    if (change.kind === "create") this.proposed.forget(left);
    return choice === apply;
  }

  // Saves the bug's check as a test case in one of its project's suites,
  // linked to the bug: the agent's draft, or the bug's own steps when the
  // agent wrote none. Adding test cases is for the project's leads; anyone
  // else is told the draft stays on the bug for a lead to add.
  private async saveCase(bugId: string, draft: BugTestCaseDraft | null, test: { path: string; name?: string; runner?: string } | null): Promise<void> {
    const bug = this.bugs.find((b) => b.id === bugId);
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    if (!bug) return;
    const bugUrl = `${endpoints().appUrl}/projects/${bug.projectId}/bugs/${bug.id}`;
    const openBug = "Open the bug";
    try {
      const info = await client.bugTestCase(bugId);
      if (info.linked) {
        bug.testCaseId = info.linked.id;
        this.post();
        const open = "Open in ServiceDesk4u";
        const c = await vscode.window.showInformationMessage(`${bug.referenceCode} already has a related test case${info.linked.title ? `: ${info.linked.title}` : ""}.`, open);
        if (c === open) await this.openCase(bugId);
        return;
      }
      if (!info.canSave) {
        const c = await vscode.window.showInformationMessage(
          "Only this project's team lead or an administrator can add test cases.",
          { modal: true, detail: `The drafted case is kept with this result on ${bug.referenceCode} in ServiceDesk4u, where a lead can add it to a suite.` },
          openBug
        );
        if (c === openBug) await vscode.env.openExternal(vscode.Uri.parse(bugUrl));
        return;
      }
      const suites = await client.listSuites(bug.projectId);
      if (!suites.length) {
        const c = await vscode.window.showWarningMessage("This project has no test suites yet. Create one in ServiceDesk4u, then save the case.", openBug);
        if (c === openBug) await vscode.env.openExternal(vscode.Uri.parse(bugUrl));
        return;
      }
      const lastKey = `servicedesk4u.lastSuite.${bug.projectId}`;
      const last = this.context.globalState.get<string>(lastKey);
      const ordered = [...suites].sort((a, b) => (a.id === last ? -1 : b.id === last ? 1 : 0));
      const picked = await vscode.window.showQuickPick(
        ordered.map((s) => ({ label: s.name, description: s.id === last ? "last used" : undefined, suite: s })),
        { placeHolder: `Which suite should ${bug.referenceCode}'s test case go in?` }
      );
      if (!picked) return;

      const tc = caseFrom(draft, bug);
      const save = "Save test case";
      const go = await vscode.window.showInformationMessage(
        `Save "${tc.title}" as a test case in ${picked.suite.name}?`,
        {
          modal: true,
          detail:
            `${tc.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\nExpected: ${tc.expectedResult}\nPriority: ${tc.priority}\n\n` +
            `It's saved as a draft and becomes ${bug.referenceCode}'s related test case. You can edit it in ServiceDesk4u.`,
        },
        save
      );
      if (go !== save) return;
      const saved = await client.saveBugTestCase(bugId, {
        ...tc,
        suiteId: picked.suite.id,
        automatedTest: test?.path ? { path: test.path.slice(0, 500), name: (test.name ?? "").slice(0, 300), runner: (test.runner ?? "").slice(0, 100) } : null,
        source: "vscode",
      });
      await this.context.globalState.update(lastKey, picked.suite.id);
      if (saved.linked) bug.testCaseId = saved.id;
      this.savedCases.set(bugId, { ...saved, suiteName: picked.suite.name });
      this.log.appendLine(`Saved ${bug.referenceCode} as test case "${saved.title}" in ${picked.suite.name}`);
      this.post();
      const open = "Open in ServiceDesk4u";
      const c = await vscode.window.showInformationMessage(`Saved "${saved.title}" as a draft test case in ${picked.suite.name}.`, open);
      if (c === open) await this.openCase(bugId);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) return void (await this.auth.signOut());
      // An older server without the endpoint.
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 404 && !/bug|suite|test case/i.test(message)) {
        vscode.window.showWarningMessage("Your ServiceDesk4u server doesn't support saving test cases from here yet.");
        return;
      }
      vscode.window.showErrorMessage(`Couldn't save the test case: ${message}`);
    }
  }

  // The bug's test case in ServiceDesk4u (or the bug, when the case's suite isn't known here).
  private async openCase(bugId: string): Promise<void> {
    const bug = this.bugs.find((b) => b.id === bugId);
    if (!bug) return;
    const app = endpoints().appUrl;
    let suiteId = this.savedCases.get(bugId)?.suiteId ?? null;
    let caseId = this.savedCases.get(bugId)?.id ?? bug.testCaseId ?? null;
    if (!suiteId && caseId) {
      const info = await (await this.auth.client())?.bugTestCase(bugId).catch(() => null);
      suiteId = info?.linked?.suiteId ?? null;
      caseId = info?.linked?.id ?? caseId;
    }
    const url = suiteId && caseId ? `${app}/projects/${bug.projectId}/suites/${suiteId}/cases/${caseId}` : `${app}/projects/${bug.projectId}/bugs/${bug.id}`;
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  // "Set up tests" wants to install test tooling: show the exact command and
  // folder, and run it only on "Install". The output goes to the log.
  private async approveInstall(folder: string, req: InstallRequest, signal: AbortSignal): Promise<{ approved: boolean; result?: InstallResult }> {
    const pm = await packageManagerFor(req.abs, folder);
    const { cmd, args } = installArgs(pm, req.packages);
    const where = req.folder === "." ? path.basename(folder) : req.folder;
    const install = "Install";
    const choice = await vscode.window.showWarningMessage(
      `Install test tooling in ${where}?`,
      {
        modal: true,
        detail:
          `${req.why}\n\nPackages (as dev dependencies): ${req.packages.join(", ")}\n\nCommand, run in ${where}:\n${cmd} ${args.join(" ")}\n\n` +
          "This changes package.json and the lockfile, and downloads the packages from your registry. Install scripts are turned off where the package manager allows it.",
      },
      install
    );
    if (choice !== install || signal.aborted) return { approved: false };
    this.log.appendLine(`  installing in ${where}: ${cmd} ${args.join(" ")}`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Installing ${req.packages.join(", ")}…` },
      () => runInstall(req.abs, pm, req.packages, { signal, onOutput: (t) => this.log.append(t) })
    );
    this.log.appendLine(result.ok ? "  install finished" : `  install failed: ${result.error ?? ""}`);
    return { approved: true, result };
  }

  private async openFile(rel: string, line: number | null): Promise<void> {
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) return;
    let abs: string;
    try {
      abs = insideRoot(folder, rel).abs;
    } catch {
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs)).then(
      (d) => d,
      () => null
    );
    if (!doc) {
      vscode.window.showWarningMessage(`${rel} isn't in ${path.basename(folder)}.`);
      return;
    }
    const at = line && line > 0 ? new vscode.Position(Math.min(line, doc.lineCount) - 1, 0) : undefined;
    await vscode.window.showTextDocument(doc, at ? { selection: new vscode.Range(at, at) } : {});
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = randomBytes(16).toString("base64");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(media, "bugs.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(media, "panel.css"));
    const bugStyle = webview.asWebviewUri(vscode.Uri.joinPath(media, "bugs.css"));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${style}" rel="stylesheet">
<link href="${bugStyle}" rel="stylesheet">
<title>Bug reports</title>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}
