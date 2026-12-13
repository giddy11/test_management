// src/vscode/featurePanel.ts
// The "Feature requests" view: the project's feature requests from
// ServiceDesk4u and, for each one, Feature Fit — the agent reads the open
// folder and rates how worth building the request is (0–100, with reasons),
// and how to build it: what already exists, the plan, the files, acceptance
// criteria, risks, questions for the requester, related requests, and an idea
// to make it delightful. "Analyse all" ranks the whole backlog, and the
// opportunity matrix plots value against effort.
//
// The agent only reads; it never changes a file or runs anything. Every
// analysis is recorded on the request, so the team sees it in the web app.
import * as vscode from "vscode";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import {
  ServiceDesk4uApiError,
  type FeatureAssessmentRow,
  type FeatureItem,
  type FeatureReport,
  type FitResult,
  type LatestFeatureAssessment,
} from "../api/servicedesk4uClient";
import { runFeatureAgent, toMarkdown, type FeatureAgentEvent, type FeatureRunResult, type RelatedRequest } from "../features/featureLoop";
import { QUADRANT_LABEL, VERDICT_LABEL } from "../features/score";
import { insideRoot } from "../bugs/safety";
import { head } from "../agent/git";
import { ServiceDesk4uAuth } from "./auth";
import { endpoints } from "./environment";
import { confirmRepo, pickProject, projectForFolder, type PlacedProject } from "./projectPlaces";
import { featureSource } from "../prompts/sources";
import type { PromptLauncher } from "./promptPanel";

const CONSENT_KEY = "servicedesk4u.consentedFolders"; // shared with the other panels
const LAST_PROJECT_KEY = "servicedesk4u.lastProject";
const OPEN = new Set(["new", "under_review", "planned"]);

const STATUS_LABEL: Record<string, string> = {
  new: "New",
  under_review: "Under review",
  planned: "Planned",
  in_progress: "In progress",
  ready_for_review: "Ready for review",
  done: "Done",
  rejected: "Rejected",
  paused: "Paused",
};

interface RunView {
  featureId: string;
  status: "running" | "done" | "error" | "cancelled";
  events: { n: number; maxSteps: number; action: string; target: string; thought: string }[];
  result?: {
    agent: FeatureReport | null;
    fit: FitResult | null;
    related: RelatedRequest[];
    warnings: string[];
    recorded: boolean;
    recordError?: string;
    steps: number;
    creditsCharged: number;
    filesRead: number;
  };
  message?: string;
}

interface BatchView {
  total: number;
  done: number;
  current: string;
  results: { featureId: string; score: number | null; verdict: string; error?: string }[];
  status: "running" | "done" | "cancelled";
}

type FromWebview =
  | { type: "ready" }
  | { type: "signIn" }
  | { type: "showLog" }
  | { type: "selectProject"; projectId: string }
  | { type: "selectFolder"; folder: string }
  | { type: "refresh" }
  | { type: "select"; featureId: string | null }
  | { type: "analyse"; featureId: string; instructions: string }
  | { type: "analyseAll"; featureIds: string[] }
  | { type: "cancel" }
  | { type: "openFile"; path: string; line?: number | null }
  | { type: "openFeature"; featureId: string }
  | { type: "openBrief"; featureId: string }
  | { type: "aiPrompt"; featureId: string }
  | { type: "askQuestions"; featureId: string }
  | { type: "setStatus"; featureId: string };

export class FeaturePanel implements vscode.WebviewViewProvider {
  static readonly viewId = "servicedesk4u.featurePanel";

  private view?: vscode.WebviewView;
  private projects: PlacedProject[] = [];
  private projectId = "";
  private folder = "";
  private features: FeatureItem[] = [];
  private error = "";
  private loading = false;
  private latest: Record<string, LatestFeatureAssessment> = {};
  private runs = new Map<string, RunView>();
  private batch: BatchView | null = null;
  private selectedId: string | null = null;
  private history: { featureId: string; rows: FeatureAssessmentRow[]; loading: boolean; error: string } | null = null;
  private busy = false;
  private abort?: AbortController;
  private postTimer?: NodeJS.Timeout;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: ServiceDesk4uAuth,
    private readonly log: vscode.OutputChannel,
    private readonly version: string,
    private readonly prompts?: PromptLauncher
  ) {
    auth.onDidChange(() => {
      this.projects = [];
      this.features = [];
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
    await vscode.commands.executeCommand(`${FeaturePanel.viewId}.focus`);
  }

  cancel(): void {
    this.abort?.abort();
  }

  async refreshCommand(): Promise<void> {
    await this.focus();
    await this.loadFeatures();
  }

  // From the command palette: every open request not analysed yet.
  async analyseAllCommand(): Promise<void> {
    await this.focus();
    if (!this.features.length) await this.loadFeatures();
    await this.analyseAll(this.features.filter((f) => OPEN.has(f.status) && !this.latest[f.id]).map((f) => f.id));
  }

  async pickCommand(): Promise<void> {
    if (!this.features.length) await this.loadFeatures();
    const pick = await vscode.window.showQuickPick(
      this.features.map((f) => {
        const a = this.latest[f.id];
        return {
          label: `${f.referenceCode}: ${f.title}`,
          description: `${STATUS_LABEL[f.status] ?? f.status} · ${f.upvoteCount} votes${a ? ` · Fit ${a.score}` : ""}`,
          feature: f,
        };
      }),
      { placeHolder: "Which feature request should the agent analyse?", matchOnDescription: true }
    );
    if (!pick) return;
    await this.focus();
    this.selectedId = pick.feature.id;
    void this.loadHistory(pick.feature.id);
    await this.analyse(pick.feature.id, "");
  }

  private async onMessage(m: FromWebview): Promise<void> {
    switch (m.type) {
      case "ready":
        await this.load();
        return;
      case "signIn":
        await this.auth.signIn();
        return;
      case "showLog":
        this.log.show();
        return;
      case "selectProject":
        this.projectId = m.projectId;
        await this.context.workspaceState.update(LAST_PROJECT_KEY, m.projectId);
        this.selectedId = null;
        await this.loadFeatures();
        return;
      case "selectFolder": {
        this.folder = m.folder;
        // Another repository may belong to another project: switch to it.
        const listed = await projectForFolder(this.projects, this.folder);
        if (listed && listed.id !== this.projectId) {
          this.projectId = listed.id;
          await this.loadFeatures();
          return;
        }
        this.post();
        return;
      }
      case "refresh":
        await this.loadFeatures();
        return;
      case "select":
        this.selectedId = m.featureId;
        this.post();
        if (m.featureId) await this.loadHistory(m.featureId);
        return;
      case "analyse":
        await this.analyse(m.featureId, m.instructions);
        return;
      case "analyseAll":
        await this.analyseAll(m.featureIds);
        return;
      case "cancel":
        this.cancel();
        return;
      case "openFile":
        await this.openFile(m.path, m.line ?? null);
        return;
      case "openFeature": {
        const f = this.features.find((x) => x.id === m.featureId);
        if (f) await vscode.env.openExternal(vscode.Uri.parse(`${endpoints().appUrl}/projects/${f.projectId}/feature-requests/${f.id}`));
        return;
      }
      case "openBrief":
        await this.openBrief(m.featureId);
        return;
      case "aiPrompt":
        await this.aiPrompt(m.featureId);
        return;
      case "askQuestions":
        await this.askQuestions(m.featureId);
        return;
      case "setStatus":
        await this.setStatus(m.featureId);
        return;
    }
  }

  private folders(): { name: string; path: string }[] {
    return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => ({ name: f.name, path: f.uri.fsPath }));
  }

  private settings() {
    const c = vscode.workspace.getConfiguration("servicedesk4u");
    return {
      maxSteps: c.get<number>("features.maxSteps") ?? 25,
      batchMaxSteps: c.get<number>("features.batchMaxSteps") ?? 15,
    };
  }

  private async load(): Promise<void> {
    const client = await this.auth.client();
    if (client && !this.projects.length) {
      try {
        this.projects = await client.listProjects();
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      }
    }
    if (!this.folder) this.folder = this.folders()[0]?.path ?? "";
    const last = this.context.workspaceState.get<string>(LAST_PROJECT_KEY) ?? "";
    // The project listing this folder's git repository, else the last one used here.
    if (!this.projectId) this.projectId = await pickProject(this.projects, this.folder, last);
    if (client && this.projectId && !this.features.length) await this.loadFeatures();
    else this.post();
  }

  private async loadFeatures(): Promise<void> {
    const client = await this.auth.client();
    if (!client || !this.projectId) return this.post();
    this.loading = true;
    this.error = "";
    this.post();
    try {
      const [features, latest] = await Promise.all([
        client.listFeatureRequests(this.projectId),
        client.latestFeatureAssessments(this.projectId).catch((e) => {
          // An older server without Feature Fit: the list still works.
          this.log.appendLine(`Couldn't load earlier feature analyses: ${e instanceof Error ? e.message : String(e)}`);
          return [] as LatestFeatureAssessment[];
        }),
      ]);
      this.features = features;
      this.latest = Object.fromEntries(latest.map((a) => [a.featureRequestId, a]));
      this.log.appendLine(`Fetched ${features.length} feature requests.`);
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
    } finally {
      this.loading = false;
    }
    this.post();
  }

  private async loadHistory(featureId: string): Promise<void> {
    const client = await this.auth.client();
    if (!client) return;
    this.history = { featureId, rows: this.history?.featureId === featureId ? this.history.rows : [], loading: true, error: "" };
    this.post();
    try {
      const rows = await client.featureAssessmentHistory(featureId);
      if (this.history?.featureId === featureId) this.history = { featureId, rows, loading: false, error: "" };
    } catch (e) {
      if (this.history?.featureId === featureId) this.history = { featureId, rows: [], loading: false, error: e instanceof Error ? e.message : String(e) };
    }
    this.post();
  }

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
      projects: this.projects,
      projectId: this.projectId,
      folders: this.folders(),
      folder: this.folder,
      features: this.features,
      error: this.error,
      loading: this.loading,
      latest: this.latest,
      runs: Object.fromEntries(this.runs),
      batch: this.batch,
      selectedId: this.selectedId,
      history: this.history,
      busy: this.busy,
      statusLabels: STATUS_LABEL,
      verdictLabels: VERDICT_LABEL,
      quadrantLabels: QUADRANT_LABEL,
    });
  }

  // Code goes to the AI: say so once per folder (shared with the other panels).
  private async confirmFolder(folder: string): Promise<boolean> {
    // A project that lists other repositories than this folder's: ask first.
    if (!(await confirmRepo(this.projects.find((p) => p.id === this.projectId), folder))) return false;
    const sent = this.context.globalState.get<string[]>(CONSENT_KEY) ?? [];
    if (sent.includes(folder)) return true;
    const always = "Continue, don't ask again for this folder";
    const choice = await vscode.window.showWarningMessage(
      "Let ServiceDesk4u's agent read this folder to analyse feature requests?",
      {
        modal: true,
        detail:
          `The agent reads parts of ${folder} (folder listings, up to 300 lines of a file at a time, search results) and sends them to your ServiceDesk4u server and its AI provider. ` +
          "It can also open the files attached in ServiceDesk4u (screenshots, PDFs, documents, logs, zip archives); those go to the AI provider too. " +
          "Secrets (.env files, keys, certificates) are never read.\n\nFeature analysis only reads: it never changes a file or runs anything.",
      },
      "Continue",
      always
    );
    if (choice === always) await this.context.globalState.update(CONSENT_KEY, [...new Set([...sent, folder])]);
    return choice === "Continue" || choice === always;
  }

  // The latest analysis as JSON text, for a re-analysis to build on.
  private previous(featureId: string): string {
    const row = this.history?.featureId === featureId ? this.history.rows[0] : undefined;
    return row?.report.agent ? JSON.stringify({ score: row.score, verdict: row.verdict, ...row.report.agent }).slice(0, 20_000) : "";
  }

  private async analyse(featureId: string, instructions: string): Promise<void> {
    if (this.busy) {
      vscode.window.showInformationMessage("Another analysis is in progress. Wait for it, or stop it first.");
      return;
    }
    const feature = this.features.find((f) => f.id === featureId);
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    if (!feature) return;
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) {
      vscode.window.showWarningMessage("Open the product's code folder in VS Code first: the agent analyses the request against it.");
      return;
    }
    if (!(await this.confirmFolder(folder))) return;

    this.busy = true;
    this.abort = new AbortController();
    const view: RunView = { featureId, status: "running", events: [] };
    this.runs.set(featureId, view);
    this.selectedId = featureId;
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — Feature Fit: ${feature.referenceCode} ${feature.title}`);
    try {
      const result = await runFeatureAgent({
        client,
        root: folder,
        feature,
        maxSteps: this.settings().maxSteps,
        previousReport: this.previous(featureId),
        instructions,
        signal: this.abort.signal,
        onEvent: (e) => this.onEvent(view, e),
      });
      await this.finish(feature, view, result, folder, true);
    } catch (e) {
      if (this.abort?.signal.aborted) {
        view.status = "cancelled";
        view.message = "Stopped. Nothing was recorded.";
      } else {
        view.status = "error";
        view.message = e instanceof Error ? e.message : String(e);
        this.log.appendLine(`Error: ${view.message}`);
      }
    } finally {
      this.busy = false;
      this.abort = undefined;
      this.post();
    }
  }

  private onEvent(view: RunView, e: FeatureAgentEvent): void {
    switch (e.type) {
      case "start":
        this.log.appendLine(`Reading ${e.repository}.`);
        break;
      case "step":
        view.events.push({ n: e.n, maxSteps: e.maxSteps, action: e.action, target: e.target, thought: e.thought });
        if (view.events.length > 80) view.events.shift();
        this.log.appendLine(`[${e.n}/${e.maxSteps}] ${e.action} ${e.target} — ${e.thought}`);
        break;
      case "retry":
        this.log.appendLine(`  the AI didn't answer (${e.message}); retry ${e.attempt} of ${e.of} in ${e.waitSeconds}s`);
        break;
      case "done":
        this.log.appendLine(e.score === null ? "No report." : `Feature Fit (preview): ${e.score}/100`);
        break;
    }
    this.post();
  }

  // Records the analysis on the request; the server's score is the one kept.
  private async finish(feature: FeatureItem, view: RunView, result: FeatureRunResult, folder: string, notify: boolean): Promise<FitResult | null> {
    view.status = result.report ? "done" : "error";
    view.result = {
      agent: result.report,
      fit: result.fit,
      related: result.related,
      warnings: result.warnings,
      recorded: false,
      steps: result.steps,
      creditsCharged: result.creditsCharged,
      filesRead: result.filesRead.length,
    };
    if (!result.report) {
      view.message = result.stoppedBecause ?? "The agent didn't finish its report.";
      this.post();
      return null;
    }
    const client = await this.auth.client();
    try {
      const git = await head(folder).catch(() => ({ commit: "", branch: null as string | null }));
      const saved = await client!.recordFeatureAssessment(feature.id, {
        agent: result.report,
        duplicateIds: result.duplicateIds,
        warnings: result.warnings.map((w) => w.slice(0, 500)).slice(0, 20),
        filesRead: result.filesRead.slice(0, 500),
        steps: result.steps,
        repository: path.basename(folder).slice(0, 200),
        branch: git.branch?.slice(0, 200) ?? null,
        commitHash: /^[0-9a-f]{7,40}$/i.test(git.commit) ? git.commit : null,
        toolVersion: `vscode-extension ${this.version}`.slice(0, 60),
        durationMs: result.durationMs,
      });
      view.result.recorded = true;
      if (saved.report.fit) view.result.fit = saved.report.fit;
      this.latest[feature.id] = {
        featureRequestId: feature.id,
        score: saved.score,
        verdict: saved.verdict,
        quadrant: saved.quadrant,
        summary: saved.summary,
        impact: saved.report.fit?.impact ?? null,
        ease: saved.report.fit?.ease ?? null,
        size: result.report.size,
        createdAt: saved.createdAt,
        userName: saved.user?.name ?? null,
      };
      if (this.history?.featureId === feature.id) this.history.rows = [saved, ...this.history.rows];
    } catch (e) {
      view.result.recordError = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`Couldn't record the analysis in ServiceDesk4u: ${view.result.recordError}`);
    }
    this.post();
    const fit = view.result.fit;
    if (notify && fit) {
      const show = "Show analysis";
      void vscode.window
        .showInformationMessage(`${feature.referenceCode} — Feature Fit ${fit.score}/100: ${VERDICT_LABEL[fit.verdict]} (${QUADRANT_LABEL[fit.quadrant]}). ${result.report.headline}`, show)
        .then((c) => {
          if (c === show) {
            this.selectedId = feature.id;
            void this.focus();
            this.post();
          }
        });
    }
    return fit;
  }

  // Analyse all: one request at a time, with progress and Stop. Ends with the
  // ranked shortlist.
  private async analyseAll(featureIds: string[]): Promise<void> {
    if (this.busy) {
      vscode.window.showInformationMessage("Another analysis is in progress. Wait for it, or stop it first.");
      return;
    }
    const features = featureIds.map((id) => this.features.find((f) => f.id === id)).filter((f): f is FeatureItem => Boolean(f));
    if (!features.length) {
      vscode.window.showInformationMessage("Every open feature request has been analysed already. Pick one to analyse it again.");
      return;
    }
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) {
      vscode.window.showWarningMessage("Open the product's code folder in VS Code first.");
      return;
    }
    if (!(await this.confirmFolder(folder))) return;
    const s = this.settings();
    const go = await vscode.window.showWarningMessage(
      `Analyse ${features.length} feature request${features.length === 1 ? "" : "s"}?`,
      {
        modal: true,
        detail: `One at a time, the agent reads the code and rates each request (up to ${s.batchMaxSteps} AI steps each, priced like any AI request). Nothing is changed. You can stop at any time.`,
      },
      "Analyse all"
    );
    if (go !== "Analyse all") return;

    this.busy = true;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.batch = { total: features.length, done: 0, current: "", results: [], status: "running" };
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — Analyse all feature requests (${features.length})`);
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Analysing feature requests", cancellable: true },
        async (progress, token) => {
          token.onCancellationRequested(() => this.abort?.abort());
          for (const feature of features) {
            if (signal.aborted) break;
            this.batch!.current = `${feature.referenceCode}: ${feature.title}`;
            progress.report({ message: `${this.batch!.done + 1}/${features.length} ${feature.referenceCode}`, increment: 100 / features.length });
            const view: RunView = { featureId: feature.id, status: "running", events: [] };
            this.runs.set(feature.id, view);
            this.post();
            try {
              const result = await runFeatureAgent({
                client,
                root: folder,
                feature,
                maxSteps: s.batchMaxSteps,
                instructions: "This is part of a batch over the whole backlog: be quick and focused, and report within your step budget.",
                signal,
                onEvent: (e) => this.onEvent(view, e),
              });
              const fit = await this.finish(feature, view, result, folder, false);
              this.batch!.results.push({ featureId: feature.id, score: fit?.score ?? null, verdict: fit ? VERDICT_LABEL[fit.verdict] : "No report" });
            } catch (e) {
              if (signal.aborted) {
                view.status = "cancelled";
                view.message = "Stopped. Nothing was recorded.";
                break;
              }
              const message = e instanceof Error ? e.message : String(e);
              view.status = "error";
              view.message = message;
              this.batch!.results.push({ featureId: feature.id, score: null, verdict: "Couldn't analyse", error: message });
              this.log.appendLine(`${feature.referenceCode}: ${message}`);
              if (e instanceof ServiceDesk4uApiError && (e.statusCode === 401 || e.statusCode === 402 || e.statusCode === 403)) break;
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
      const top = b.results
        .filter((r) => r.score !== null)
        .sort((x, y) => (y.score ?? 0) - (x.score ?? 0))
        .slice(0, 3)
        .map((r) => `${this.features.find((f) => f.id === r.featureId)?.referenceCode} (${r.score})`);
      vscode.window.showInformationMessage(
        `${b.status === "cancelled" ? "Stopped after" : "Analysed"} ${b.done} of ${b.total} requests.${top.length ? ` Top: ${top.join(", ")}.` : ""}`
      );
    }
  }

  // What the panel shows for a request: this session's run, or the latest record.
  private analysisOf(featureId: string): { agent: FeatureReport; fit: FitResult | null; related: RelatedRequest[] } | null {
    const run = this.runs.get(featureId);
    if (run?.result?.agent) return { agent: run.result.agent, fit: run.result.fit, related: run.result.related };
    const row = this.history?.featureId === featureId ? this.history.rows[0] : undefined;
    if (!row?.report.agent) return null;
    const related = row.report.agent.related
      .map((r) => {
        const f = this.features.find((x) => x.referenceCode.toUpperCase() === r.code.toUpperCase());
        return f ? { id: f.id, code: f.referenceCode, title: f.title, relation: r.relation, why: r.why } : null;
      })
      .filter((r): r is RelatedRequest => Boolean(r));
    return { agent: row.report.agent, fit: row.report.fit ?? null, related };
  }

  // "Generate AI prompt": a prompt for the developer's own AI coding agent, filled in
  // from the request and, when there is one, its Feature Fit analysis. Built on this
  // machine; nothing is sent anywhere.
  private async aiPrompt(featureId: string): Promise<void> {
    const feature = this.features.find((f) => f.id === featureId);
    if (!feature || !this.prompts) return;
    if (!this.analysisOf(featureId)) await this.loadHistory(featureId);
    const a = this.analysisOf(featureId);
    await this.prompts.openWith(featureSource({ feature, analysis: a ? { agent: a.agent, fit: a.fit } : null }));
  }

  // The analysis as a Markdown brief in a new editor tab (not saved anywhere).
  private async openBrief(featureId: string): Promise<void> {
    const feature = this.features.find((f) => f.id === featureId);
    const a = this.analysisOf(featureId);
    if (!feature || !a) return;
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: toMarkdown(feature, a.agent, a.fit, a.related) });
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  // Posts the agent's open questions on the request as one comment, after
  // the developer has seen them.
  private async askQuestions(featureId: string): Promise<void> {
    const feature = this.features.find((f) => f.id === featureId);
    const a = this.analysisOf(featureId);
    const client = await this.auth.client();
    if (!feature || !a?.agent.openQuestions.length || !client) return;
    const questions = a.agent.openQuestions;
    const who = feature.submittedBy?.name ?? "the requester";
    const body = `A few questions to help us plan this:\n\n${questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`;
    const post = "Post comment";
    const choice = await vscode.window.showInformationMessage(
      `Ask ${who} ${questions.length} question${questions.length === 1 ? "" : "s"} on ${feature.referenceCode}?`,
      { modal: true, detail: `This is posted as your comment on the request:\n\n${body}` },
      post
    );
    if (choice !== post) return;
    try {
      await client.addFeatureComment(featureId, body);
      vscode.window.showInformationMessage(`Posted your questions on ${feature.referenceCode}.`);
    } catch (e) {
      vscode.window.showErrorMessage(`Couldn't post the questions: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Moves the request along. The analysis suggests where; the server decides
  // who may (the project's team lead, or the submitter where allowed).
  private async setStatus(featureId: string): Promise<void> {
    const feature = this.features.find((f) => f.id === featureId);
    const client = await this.auth.client();
    if (!feature || !client) return;
    const fit = this.analysisOf(featureId)?.fit ?? null;
    const suggested =
      fit?.verdict === "build_now" || fit?.verdict === "worth_it" ? "planned" : fit?.verdict === "needs_info" ? "under_review" : fit?.verdict === "not_now" ? "rejected" : "";
    const options = ["under_review", "planned", "in_progress", "rejected"]
      .filter((s) => s !== feature.status)
      .sort((a, b) => (a === suggested ? -1 : b === suggested ? 1 : 0))
      .map((s) => ({ label: STATUS_LABEL[s], description: s === suggested ? "suggested by the analysis" : "", status: s }));
    const pick = await vscode.window.showQuickPick(options, { placeHolder: `Move ${feature.referenceCode} (now ${STATUS_LABEL[feature.status] ?? feature.status}) to…` });
    if (!pick) return;
    try {
      const updated = await client.setFeatureStatus(featureId, pick.status);
      const i = this.features.findIndex((f) => f.id === featureId);
      if (i >= 0) this.features[i] = { ...this.features[i], ...updated, status: updated?.status ?? pick.status };
      this.post();
      vscode.window.showInformationMessage(`${feature.referenceCode} is now ${pick.label}.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const hint = e instanceof ServiceDesk4uApiError && e.statusCode === 403 ? " The project's team lead can change it." : "";
      vscode.window.showErrorMessage(`Couldn't change ${feature.referenceCode}: ${msg}${hint}`);
    }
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
    const uri = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${uri("panel.css")}" rel="stylesheet">
<link href="${uri("bugs.css")}" rel="stylesheet">
<link href="${uri("features.css")}" rel="stylesheet">
<title>Feature requests</title>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${uri("features.js")}"></script>
</body>
</html>`;
  }
}
