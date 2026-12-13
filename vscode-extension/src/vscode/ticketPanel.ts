// src/vscode/ticketPanel.ts
// The "Tickets" view: the project's customer tickets from ServiceDesk4u and,
// for each one, a code diagnosis — the agent reads the open folder and works
// out what the ticket really is (a bug, how the product works, a setup
// problem, a missing feature, or not enough to tell), whether the team already
// has a bug or feature request for it, and drafts the reply to the customer.
//
// From there the developer can, each after a confirmation:
//   - save the reply as the team's response, or move the ticket to its next
//     stage with it (that emails the customer — the dialog says so)
//   - file the drafted bug or feature request, linked to the ticket
//   - mark the ticket as a repeat of the known bug or request it matches
// and, once a linked bug is fixed, tell the customer.
//
// The agent only reads; it never changes a file or runs anything, and the
// customer's name, email and phone never go to the AI. Every diagnosis is
// recorded on the ticket, so the team sees it in the web app.
import * as vscode from "vscode";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import {
  ServiceDesk4uApiError,
  type LatestTicketDiagnosis,
  type LinkedTicket,
  type TicketDiagnosisRow,
  type TicketItem,
  type TicketLinkType,
  type TicketReport,
} from "../api/servicedesk4uClient";
import { fixedReply, runTicketAgent, type MatchedTicket, type TicketAgentEvent, type TicketRunResult } from "../tickets/ticketLoop";
import { insideRoot } from "../bugs/safety";
import { head } from "../agent/git";
import { ServiceDesk4uAuth } from "./auth";
import { endpoints } from "./environment";
import { confirmRepo, pickProject, projectForFolder, type PlacedProject } from "./projectPlaces";
import { ticketSource } from "../prompts/sources";
import type { PromptLauncher } from "./promptPanel";

const CONSENT_KEY = "servicedesk4u.consentedFolders"; // shared with the other panels
const LAST_PROJECT_KEY = "servicedesk4u.lastProject";

// The ticket lifecycle is strictly ordered: only the next stage can be picked.
const STATUS_ORDER = ["logged", "acknowledged", "assigned", "investigating", "resolved", "closed"];
const OPEN = new Set(STATUS_ORDER.slice(0, 4));
const STATUS_LABEL: Record<string, string> = {
  logged: "Logged",
  acknowledged: "Acknowledged",
  assigned: "Assigned",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
  paused: "Paused",
};
export const DIAGNOSIS_LABEL: Record<string, string> = {
  bug: "Bug in the code",
  works_as_designed: "Works as designed",
  configuration: "Setup or data",
  feature_gap: "Missing feature",
  needs_info: "Needs more info",
};
const FIXED_BUG = new Set(["Fixed", "Verified", "Closed"]);
const CODE_PREFIX: Record<string, string> = { bug: "bug", feature_request: "feature request", feedback: "ticket" };

interface RunView {
  ticketId: string;
  status: "running" | "done" | "error" | "cancelled";
  events: { n: number; maxSteps: number; action: string; target: string; thought: string }[];
  result?: {
    agent: TicketReport | null;
    matched: MatchedTicket[];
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
  results: { ticketId: string; diagnosis: string | null; error?: string }[];
  status: "running" | "done" | "cancelled";
}

type FromWebview =
  | { type: "ready" }
  | { type: "signIn" }
  | { type: "showLog" }
  | { type: "selectProject"; projectId: string }
  | { type: "selectFolder"; folder: string }
  | { type: "refresh" }
  | { type: "select"; ticketId: string | null }
  | { type: "diagnose"; ticketId: string; instructions: string }
  | { type: "diagnoseAll"; ticketIds: string[] }
  | { type: "aiPrompt"; ticketId: string }
  | { type: "cancel" }
  | { type: "openFile"; path: string; line?: number | null }
  | { type: "openTicket"; ticketId: string }
  | { type: "openLinked"; linkType: TicketLinkType; id: string }
  | { type: "saveReply"; ticketId: string; text: string }
  | { type: "advance"; ticketId: string; text: string }
  | { type: "copy"; text: string }
  | { type: "fileBug"; ticketId: string }
  | { type: "fileFeature"; ticketId: string }
  | { type: "linkMatch"; ticketId: string; matchId: string };

export class TicketPanel implements vscode.WebviewViewProvider {
  static readonly viewId = "servicedesk4u.ticketPanel";

  private view?: vscode.WebviewView;
  private projects: PlacedProject[] = [];
  private projectId = "";
  private folder = "";
  private tickets: TicketItem[] = [];
  private error = "";
  private loading = false;
  private latest: Record<string, LatestTicketDiagnosis> = {};
  // Bug statuses by id, for "the bug behind this ticket is fixed".
  private bugStatus: Record<string, string> = {};
  private runs = new Map<string, RunView>();
  private batch: BatchView | null = null;
  private selectedId: string | null = null;
  private history: { ticketId: string; rows: TicketDiagnosisRow[]; loading: boolean; error: string } | null = null;
  private links: { ticketId: string; rows: LinkedTicket[]; loading: boolean; error: string } | null = null;
  private acting = new Set<string>();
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
      this.tickets = [];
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
    await vscode.commands.executeCommand(`${TicketPanel.viewId}.focus`);
  }

  cancel(): void {
    this.abort?.abort();
  }

  async refreshCommand(): Promise<void> {
    await this.focus();
    await this.loadTickets();
  }

  // From the command palette: every open ticket not diagnosed yet.
  async diagnoseAllCommand(): Promise<void> {
    await this.focus();
    if (!this.tickets.length) await this.loadTickets();
    await this.diagnoseAll(this.tickets.filter((t) => OPEN.has(t.status) && !this.latest[t.id]).map((t) => t.id));
  }

  async pickCommand(): Promise<void> {
    if (!this.tickets.length) await this.loadTickets();
    const pick = await vscode.window.showQuickPick(
      this.tickets.map((t) => {
        const d = this.latest[t.id];
        return {
          label: `${t.ticketCode}: ${t.title}`,
          description: `${STATUS_LABEL[t.status] ?? t.status}${d ? ` · ${DIAGNOSIS_LABEL[d.diagnosis]}` : ""}`,
          ticket: t,
        };
      }),
      { placeHolder: "Which ticket should the agent diagnose?", matchOnDescription: true }
    );
    if (!pick) return;
    await this.focus();
    this.select(pick.ticket.id);
    await this.diagnose(pick.ticket.id, "");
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
        await this.loadTickets();
        return;
      case "selectFolder": {
        this.folder = m.folder;
        // Another repository may belong to another project: switch to it.
        const listed = await projectForFolder(this.projects, this.folder);
        if (listed && listed.id !== this.projectId) {
          this.projectId = listed.id;
          await this.loadTickets();
          return;
        }
        this.post();
        return;
      }
      case "refresh":
        await this.loadTickets();
        return;
      case "select":
        this.select(m.ticketId);
        return;
      case "diagnose":
        await this.diagnose(m.ticketId, m.instructions);
        return;
      case "diagnoseAll":
        await this.diagnoseAll(m.ticketIds);
        return;
      case "aiPrompt":
        await this.aiPrompt(m.ticketId);
        return;
      case "cancel":
        this.cancel();
        return;
      case "openFile":
        await this.openFile(m.path, m.line ?? null);
        return;
      case "openTicket": {
        const t = this.ticket(m.ticketId);
        // Tickets have no page of their own: the Tickets tab opens the one named in ?ticket=.
        if (t) await vscode.env.openExternal(vscode.Uri.parse(`${endpoints().appUrl}/projects/${t.projectId}?tab=feedback&ticket=${encodeURIComponent(t.ticketCode)}`));
        return;
      }
      case "openLinked":
        await this.openLinked(m.linkType, m.id);
        return;
      case "saveReply":
        await this.saveReply(m.ticketId, m.text);
        return;
      case "advance":
        await this.advance(m.ticketId, m.text);
        return;
      case "copy":
        await vscode.env.clipboard.writeText(m.text);
        vscode.window.setStatusBarMessage("Reply copied", 2500);
        return;
      case "fileBug":
        await this.fileBug(m.ticketId);
        return;
      case "fileFeature":
        await this.fileFeature(m.ticketId);
        return;
      case "linkMatch":
        await this.linkMatch(m.ticketId, m.matchId);
        return;
    }
  }

  private ticket(id: string): TicketItem | undefined {
    return this.tickets.find((t) => t.id === id);
  }

  private select(ticketId: string | null): void {
    this.selectedId = ticketId;
    this.post();
    if (ticketId) {
      void this.loadHistory(ticketId);
      void this.loadLinks(ticketId);
    }
  }

  private folders(): { name: string; path: string }[] {
    return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => ({ name: f.name, path: f.uri.fsPath }));
  }

  private settings() {
    const c = vscode.workspace.getConfiguration("servicedesk4u");
    return {
      maxSteps: c.get<number>("tickets.maxSteps") ?? 20,
      batchMaxSteps: c.get<number>("tickets.batchMaxSteps") ?? 12,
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
    if (client && this.projectId && !this.tickets.length) await this.loadTickets();
    else this.post();
  }

  private async loadTickets(): Promise<void> {
    const client = await this.auth.client();
    if (!client || !this.projectId) return this.post();
    this.loading = true;
    this.error = "";
    this.post();
    try {
      const [tickets, latest, bugs] = await Promise.all([
        client.listTickets(this.projectId),
        client.latestTicketDiagnoses(this.projectId).catch((e) => {
          // An older server without ticket diagnosis: the list still works.
          this.log.appendLine(`Couldn't load earlier ticket diagnoses: ${e instanceof Error ? e.message : String(e)}`);
          return [] as LatestTicketDiagnosis[];
        }),
        client.listBugs(this.projectId).catch(() => []),
      ]);
      this.tickets = tickets;
      this.latest = Object.fromEntries(latest.map((d) => [d.feedbackId, d]));
      this.bugStatus = Object.fromEntries(bugs.map((b) => [b.id, b.status]));
      this.log.appendLine(`Fetched ${tickets.length} tickets.`);
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 403) this.error = `${this.error} Tickets are for the product team; IT supporters use their support queue.`;
    } finally {
      this.loading = false;
    }
    this.post();
  }

  private async loadHistory(ticketId: string): Promise<void> {
    const client = await this.auth.client();
    if (!client) return;
    this.history = { ticketId, rows: this.history?.ticketId === ticketId ? this.history.rows : [], loading: true, error: "" };
    this.post();
    try {
      const rows = await client.ticketDiagnosisHistory(ticketId);
      if (this.history?.ticketId === ticketId) this.history = { ticketId, rows, loading: false, error: "" };
    } catch (e) {
      if (this.history?.ticketId === ticketId) this.history = { ticketId, rows: [], loading: false, error: e instanceof Error ? e.message : String(e) };
    }
    this.post();
  }

  private async loadLinks(ticketId: string): Promise<void> {
    const client = await this.auth.client();
    if (!client) return;
    this.links = { ticketId, rows: this.links?.ticketId === ticketId ? this.links.rows : [], loading: true, error: "" };
    this.post();
    try {
      const rows = await client.ticketLinks("feedback", ticketId);
      for (const r of rows) if (r.type === "bug") this.bugStatus[r.id] = r.status;
      if (this.links?.ticketId === ticketId) this.links = { ticketId, rows, loading: false, error: "" };
    } catch (e) {
      if (this.links?.ticketId === ticketId) this.links = { ticketId, rows: [], loading: false, error: e instanceof Error ? e.message : String(e) };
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

  // A fixed bug behind each ticket: from its links when they're loaded, else
  // from the bug its latest diagnosis matched.
  private fixedBugs(): Record<string, { id: string; referenceCode: string; status: string }> {
    const out: Record<string, { id: string; referenceCode: string; status: string }> = {};
    for (const t of this.tickets) {
      if (!OPEN.has(t.status)) continue;
      const linked = this.links?.ticketId === t.id ? this.links.rows.filter((r) => r.type === "bug") : [];
      const m = this.latest[t.id]?.match;
      const candidates = [...linked.map((r) => ({ id: r.id, referenceCode: r.referenceCode })), ...(m?.type === "bug" ? [{ id: m.id, referenceCode: m.referenceCode }] : [])];
      const fixed = candidates.find((c) => FIXED_BUG.has(this.bugStatus[c.id] ?? ""));
      if (fixed) out[t.id] = { ...fixed, status: this.bugStatus[fixed.id] };
    }
    return out;
  }

  private async postNow(): Promise<void> {
    if (!this.view) return;
    const selected = this.selectedId ? this.ticket(this.selectedId) : undefined;
    await this.view.webview.postMessage({
      type: "state",
      signedIn: await this.auth.isSignedIn(),
      email: this.auth.email() ?? "",
      environment: endpoints().environment,
      projects: this.projects,
      projectId: this.projectId,
      folders: this.folders(),
      folder: this.folder,
      tickets: this.tickets,
      error: this.error,
      loading: this.loading,
      latest: this.latest,
      fixed: this.fixedBugs(),
      fixedReply: selected ? fixedReply(selected) : "",
      runs: Object.fromEntries(this.runs),
      batch: this.batch,
      selectedId: this.selectedId,
      history: this.history,
      links: this.links,
      acting: [...this.acting],
      busy: this.busy,
      statusOrder: STATUS_ORDER,
      statusLabels: STATUS_LABEL,
      diagnosisLabels: DIAGNOSIS_LABEL,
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
      "Let ServiceDesk4u's agent read this folder to diagnose tickets?",
      {
        modal: true,
        detail:
          `The agent reads parts of ${folder} (folder listings, up to 300 lines of a file at a time, search results) and sends them to your ServiceDesk4u server and its AI provider. ` +
          "It can also open the files attached in ServiceDesk4u (screenshots, PDFs, documents, logs, zip archives); those go to the AI provider too. " +
          "Secrets (.env files, keys, certificates) are never read.\n\nTicket diagnosis only reads: it never changes a file or runs anything. The customer's name, email and phone aren't sent to the AI.",
      },
      "Continue",
      always
    );
    if (choice === always) await this.context.globalState.update(CONSENT_KEY, [...new Set([...sent, folder])]);
    return choice === "Continue" || choice === always;
  }

  // The latest diagnosis as JSON text, for a second look to build on.
  private previous(ticketId: string): string {
    const row = this.history?.ticketId === ticketId ? this.history.rows[0] : undefined;
    return row?.report.agent ? JSON.stringify(row.report.agent).slice(0, 20_000) : "";
  }

  private async diagnose(ticketId: string, instructions: string): Promise<void> {
    if (this.busy) {
      vscode.window.showInformationMessage("Another diagnosis is in progress. Wait for it, or stop it first.");
      return;
    }
    const ticket = this.ticket(ticketId);
    const client = await this.auth.client();
    if (!client) return void (await this.auth.signIn());
    if (!ticket) return;
    const folder = this.folder || this.folders()[0]?.path;
    if (!folder) {
      vscode.window.showWarningMessage("Open the product's code folder in VS Code first: the agent checks the ticket against it.");
      return;
    }
    if (!(await this.confirmFolder(folder))) return;

    this.busy = true;
    this.abort = new AbortController();
    const view: RunView = { ticketId, status: "running", events: [] };
    this.runs.set(ticketId, view);
    this.selectedId = ticketId;
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — Diagnose ticket: ${ticket.ticketCode} ${ticket.title}`);
    try {
      const result = await runTicketAgent({
        client,
        root: folder,
        ticket,
        maxSteps: this.settings().maxSteps,
        previousReport: this.previous(ticketId),
        instructions,
        signal: this.abort.signal,
        onEvent: (e) => this.onEvent(view, e),
      });
      await this.finish(ticket, view, result, folder, true);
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

  private onEvent(view: RunView, e: TicketAgentEvent): void {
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
        this.log.appendLine(e.diagnosis ? `Diagnosis: ${DIAGNOSIS_LABEL[e.diagnosis] ?? e.diagnosis}` : "No diagnosis.");
        break;
    }
    this.post();
  }

  // Records the diagnosis on the ticket (nothing is sent to the customer).
  private async finish(ticket: TicketItem, view: RunView, result: TicketRunResult, folder: string, notify: boolean): Promise<string | null> {
    view.status = result.report ? "done" : "error";
    view.result = {
      agent: result.report,
      matched: result.matched,
      warnings: result.warnings,
      recorded: false,
      steps: result.steps,
      creditsCharged: result.creditsCharged,
      filesRead: result.filesRead.length,
    };
    if (!result.report) {
      view.message = result.stoppedBecause ?? "The agent didn't finish its diagnosis.";
      this.post();
      return null;
    }
    const report = result.report;
    const client = await this.auth.client();
    try {
      const git = await head(folder).catch(() => ({ commit: "", branch: null as string | null }));
      const saved = await client!.recordTicketDiagnosis(ticket.id, {
        agent: report,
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
      const first = saved.report.matched?.[0];
      this.latest[ticket.id] = {
        feedbackId: ticket.id,
        diagnosis: saved.diagnosis,
        confidence: saved.confidence,
        nextStep: saved.nextStep,
        summary: saved.summary,
        match: first ? { type: first.type, id: first.id, referenceCode: first.referenceCode } : null,
        createdAt: saved.createdAt,
        userName: saved.user?.name ?? null,
      };
      if (this.history?.ticketId === ticket.id) this.history.rows = [saved, ...this.history.rows];
    } catch (e) {
      view.result.recordError = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`Couldn't record the diagnosis in ServiceDesk4u: ${view.result.recordError}`);
    }
    this.post();
    if (notify) {
      const show = "Show diagnosis";
      const known = result.matched[0] ? ` Matches ${result.matched[0].referenceCode}.` : "";
      void vscode.window.showInformationMessage(`${ticket.ticketCode} — ${DIAGNOSIS_LABEL[report.diagnosis]}.${known} ${report.headline}`, show).then((c) => {
        if (c === show) {
          this.select(ticket.id);
          void this.focus();
        }
      });
    }
    return report.diagnosis;
  }

  // Diagnose all: one ticket at a time, with progress and Stop.
  private async diagnoseAll(ticketIds: string[]): Promise<void> {
    if (this.busy) {
      vscode.window.showInformationMessage("Another diagnosis is in progress. Wait for it, or stop it first.");
      return;
    }
    const tickets = ticketIds.map((id) => this.ticket(id)).filter((t): t is TicketItem => Boolean(t));
    if (!tickets.length) {
      vscode.window.showInformationMessage("Every open ticket has been diagnosed already. Pick one to look at it again.");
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
      `Diagnose ${tickets.length} ticket${tickets.length === 1 ? "" : "s"}?`,
      {
        modal: true,
        detail: `One at a time, the agent checks each ticket against the code (up to ${s.batchMaxSteps} AI steps each, priced like any AI request). Nothing is changed and nobody is emailed. You can stop at any time.`,
      },
      "Diagnose all"
    );
    if (go !== "Diagnose all") return;

    this.busy = true;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.batch = { total: tickets.length, done: 0, current: "", results: [], status: "running" };
    this.post();
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — Diagnose all tickets (${tickets.length})`);
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Diagnosing tickets", cancellable: true },
        async (progress, token) => {
          token.onCancellationRequested(() => this.abort?.abort());
          for (const ticket of tickets) {
            if (signal.aborted) break;
            this.batch!.current = `${ticket.ticketCode}: ${ticket.title}`;
            progress.report({ message: `${this.batch!.done + 1}/${tickets.length} ${ticket.ticketCode}`, increment: 100 / tickets.length });
            const view: RunView = { ticketId: ticket.id, status: "running", events: [] };
            this.runs.set(ticket.id, view);
            this.post();
            try {
              const result = await runTicketAgent({
                client,
                root: folder,
                ticket,
                maxSteps: s.batchMaxSteps,
                instructions: "This is part of a batch over the ticket queue: be quick and focused, and report within your step budget.",
                signal,
                onEvent: (e) => this.onEvent(view, e),
              });
              const diagnosis = await this.finish(ticket, view, result, folder, false);
              this.batch!.results.push({ ticketId: ticket.id, diagnosis });
            } catch (e) {
              if (signal.aborted) {
                view.status = "cancelled";
                view.message = "Stopped. Nothing was recorded.";
                break;
              }
              const message = e instanceof Error ? e.message : String(e);
              view.status = "error";
              view.message = message;
              this.batch!.results.push({ ticketId: ticket.id, diagnosis: null, error: message });
              this.log.appendLine(`${ticket.ticketCode}: ${message}`);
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
      const count = (d: string) => b.results.filter((r) => r.diagnosis === d).length;
      const parts = [
        [count("bug"), "bug"],
        [count("works_as_designed") + count("configuration"), "answerable now"],
        [count("feature_gap"), "missing feature"],
        [count("needs_info"), "need more info"],
      ]
        .filter(([n]) => n)
        .map(([n, l]) => `${n} ${l}`);
      vscode.window.showInformationMessage(
        `${b.status === "cancelled" ? "Stopped after" : "Diagnosed"} ${b.done} of ${b.total} tickets.${parts.length ? ` ${parts.join(", ")}.` : ""}`
      );
    }
  }

  // "Generate AI prompt": a prompt for the developer's own AI coding agent, filled
  // in from the ticket and, when there is one, the ticket agent's diagnosis. Built
  // on this machine; nothing is sent anywhere, and the customer's name and contact
  // details are not in it.
  private async aiPrompt(ticketId: string): Promise<void> {
    const ticket = this.ticket(ticketId);
    if (!ticket || !this.prompts) return;
    if (!this.diagnosisOf(ticketId)) await this.loadHistory(ticketId);
    await this.prompts.openWith(ticketSource({ ticket, diagnosis: this.diagnosisOf(ticketId) }));
  }

  // What the panel shows for a ticket: this session's run, or the latest record.
  private diagnosisOf(ticketId: string): { agent: TicketReport; matched: MatchedTicket[] } | null {
    const run = this.runs.get(ticketId);
    if (run?.result?.agent) return { agent: run.result.agent, matched: run.result.matched };
    const row = this.history?.ticketId === ticketId ? this.history.rows[0] : undefined;
    if (!row?.report.agent) return null;
    const why = new Map(row.report.agent.matches.map((m) => [m.code.toUpperCase(), m.why]));
    return { agent: row.report.agent, matched: (row.report.matched ?? []).map((k) => ({ ...k, why: why.get(k.referenceCode.toUpperCase()) ?? "" })) };
  }

  private async act<T>(ticketId: string, work: () => Promise<T>): Promise<T | undefined> {
    if (this.acting.has(ticketId)) return undefined;
    this.acting.add(ticketId);
    this.post();
    try {
      return await work();
    } finally {
      this.acting.delete(ticketId);
      this.post();
    }
  }

  private replace(updated: TicketItem | null | undefined, fallback: Partial<TicketItem> & { id: string }): void {
    const i = this.tickets.findIndex((t) => t.id === fallback.id);
    if (i >= 0) this.tickets[i] = { ...this.tickets[i], ...fallback, ...(updated ?? {}) };
  }

  private who(t: TicketItem): string {
    return t.escalatedAt ? `${t.clientCompanyName ?? "the client company"}'s IT supporter` : "the customer";
  }

  private failed(t: TicketItem, what: string, e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = e instanceof ServiceDesk4uApiError && e.statusCode === 403 ? " The project's team lead or the ticket's assignee can do this." : "";
    vscode.window.showErrorMessage(`Couldn't ${what} ${t.ticketCode}: ${msg}${hint}`);
  }

  // The team's response, without moving the ticket on: no email goes now, but
  // the customer can read it on their ticket page, and it goes with the next
  // stage email.
  private async saveReply(ticketId: string, text: string): Promise<void> {
    const t = this.ticket(ticketId);
    const client = await this.auth.client();
    const reply = text.trim();
    if (!t || !client || !reply) return;
    const save = "Save response";
    const choice = await vscode.window.showInformationMessage(
      `Save this as the team's response on ${t.ticketCode}?`,
      {
        modal: true,
        detail: `${t.escalatedAt ? `${this.who(t)} can see it` : "The customer can see it on their ticket page"}. No email is sent now; it goes with the next stage update.\n\n${reply}`,
      },
      save
    );
    if (choice !== save) return;
    await this.act(ticketId, async () => {
      try {
        const updated = await client.updateTicket(ticketId, { adminResponse: reply.slice(0, 3000) });
        this.replace(updated, { id: ticketId, adminResponse: reply });
        vscode.window.showInformationMessage(`Saved the team's response on ${t.ticketCode}.`);
      } catch (e) {
        this.failed(t, "save the response on", e);
      }
    });
  }

  // The next stage, with the reply — ServiceDesk4u emails the customer (or,
  // once escalated, their IT supporter) about the change.
  private async advance(ticketId: string, text: string): Promise<void> {
    const t = this.ticket(ticketId);
    const client = await this.auth.client();
    if (!t || !client) return;
    // A paused ticket is on hold, outside the stage order: it is resumed (and may
    // only go back to where it was paused from, or the next stage) in the web app.
    if (t.status === "paused") {
      vscode.window.showInformationMessage(`${t.ticketCode} is paused. Resume it in ServiceDesk4u.`);
      return;
    }
    const next = STATUS_ORDER[STATUS_ORDER.indexOf(t.status) + 1];
    if (!next) {
      vscode.window.showInformationMessage(`${t.ticketCode} is already closed.`);
      return;
    }
    const reply = text.trim();
    const send = `Move to ${STATUS_LABEL[next]} and email`;
    const choice = await vscode.window.showWarningMessage(
      `Move ${t.ticketCode} to ${STATUS_LABEL[next]}?`,
      {
        modal: true,
        detail: `ServiceDesk4u emails ${this.who(t)} about the change${reply ? ", with this reply:\n\n" + reply : ". No reply is included."}`,
      },
      send
    );
    if (choice !== send) return;
    await this.act(ticketId, async () => {
      try {
        const updated = await client.updateTicket(ticketId, { status: next, ...(reply ? { adminResponse: reply.slice(0, 3000) } : {}) });
        this.replace(updated, { id: ticketId, status: next, ...(reply ? { adminResponse: reply } : {}) });
        vscode.window.showInformationMessage(`${t.ticketCode} is now ${STATUS_LABEL[next]}; ${this.who(t)} has been emailed.`);
      } catch (e) {
        this.failed(t, "move", e);
      }
    });
  }

  // Records the ticket as a repeat of the bug or request (so it counts towards
  // "reported N×" there), or as related when it can't be a repeat.
  private async link(ticket: TicketItem, target: { type: TicketLinkType; id: string; referenceCode: string }): Promise<string> {
    const client = (await this.auth.client())!;
    const base = { sourceType: "feedback" as const, sourceId: ticket.id, targetType: target.type, targetId: target.id };
    try {
      await client.linkTickets({ ...base, linkType: "duplicate" });
      return `${ticket.ticketCode} is recorded as a repeat of ${target.referenceCode}`;
    } catch (e) {
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 409 && /already linked/i.test(e.message)) return `${ticket.ticketCode} and ${target.referenceCode} were already linked`;
      if (e instanceof ServiceDesk4uApiError && (e.statusCode === 409 || e.statusCode === 422)) {
        await client.linkTickets({ ...base, linkType: "related" });
        return `${ticket.ticketCode} is linked to ${target.referenceCode}`;
      }
      throw e;
    }
  }

  private async linkMatch(ticketId: string, matchId: string): Promise<void> {
    const t = this.ticket(ticketId);
    const m = this.diagnosisOf(ticketId)?.matched.find((x) => x.id === matchId);
    if (!t || !m) return;
    const go = "Link";
    const choice = await vscode.window.showInformationMessage(
      `Record ${t.ticketCode} as another report of ${m.referenceCode}?`,
      { modal: true, detail: `${m.referenceCode}: ${m.title}\n\nIt counts towards how many times the problem has been reported. Nobody is emailed.` },
      go
    );
    if (choice !== go) return;
    await this.act(ticketId, async () => {
      try {
        const done = await this.link(t, m);
        vscode.window.showInformationMessage(`${done}.`);
        await this.loadLinks(ticketId);
      } catch (e) {
        this.failed(t, "link", e);
      }
    });
  }

  private async fileBug(ticketId: string): Promise<void> {
    const t = this.ticket(ticketId);
    const client = await this.auth.client();
    const draft = this.diagnosisOf(ticketId)?.agent.bugDraft;
    if (!t || !client || !draft) return;
    const steps = draft.stepsToReproduce.length ? `\n\nSteps:\n${draft.stepsToReproduce.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "";
    const file = "File bug";
    const choice = await vscode.window.showInformationMessage(
      `File a bug for ${t.ticketCode}?`,
      { modal: true, detail: `${draft.title} (${draft.severity}, ${draft.priority})\n\n${draft.description}${steps}\n\nIt's linked to the ticket. Nobody is emailed.` },
      file
    );
    if (choice !== file) return;
    await this.act(ticketId, async () => {
      try {
        const bug = await client.createBug({
          projectId: t.projectId,
          title: draft.title,
          description: `${draft.description}\n\nRaised from customer ticket ${t.ticketCode}.`.slice(0, 3000),
          stepsToReproduce: draft.stepsToReproduce.length ? draft.stepsToReproduce : undefined,
          expectedBehavior: draft.expectedBehavior || undefined,
          actualBehavior: draft.actualBehavior || undefined,
          severity: draft.severity,
          priority: draft.priority,
        });
        this.bugStatus[bug.id] = bug.status;
        const linked = await this.link(t, { type: "bug", id: bug.id, referenceCode: bug.referenceCode }).catch((e) => `but couldn't link it: ${e instanceof Error ? e.message : String(e)}`);
        await this.loadLinks(ticketId);
        const open = "Open bug";
        void vscode.window.showInformationMessage(`Filed ${bug.referenceCode}; ${linked}.`, open).then((c) => {
          if (c === open) void this.openLinked("bug", bug.id);
        });
      } catch (e) {
        this.failed(t, "file a bug for", e);
      }
    });
  }

  private async fileFeature(ticketId: string): Promise<void> {
    const t = this.ticket(ticketId);
    const client = await this.auth.client();
    const draft = this.diagnosisOf(ticketId)?.agent.featureDraft;
    if (!t || !client || !draft) return;
    const file = "File feature request";
    const choice = await vscode.window.showInformationMessage(
      `File a feature request for ${t.ticketCode}?`,
      { modal: true, detail: `${draft.title}\n\n${draft.description}\n\nIt's linked to the ticket. Nobody is emailed.` },
      file
    );
    if (choice !== file) return;
    await this.act(ticketId, async () => {
      try {
        const fr = await client.createFeatureRequest({
          projectId: t.projectId,
          title: draft.title,
          description: `${draft.description}\n\nAsked for in customer ticket ${t.ticketCode}.`.slice(0, 3000),
          ...(t.suiteName ? { module: t.suiteName.slice(0, 100) } : {}),
        });
        const linked = await this.link(t, { type: "feature_request", id: fr.id, referenceCode: fr.referenceCode }).catch(
          (e) => `but couldn't link it: ${e instanceof Error ? e.message : String(e)}`
        );
        await this.loadLinks(ticketId);
        const open = "Open request";
        void vscode.window.showInformationMessage(`Filed ${fr.referenceCode}; ${linked}.`, open).then((c) => {
          if (c === open) void this.openLinked("feature_request", fr.id);
        });
      } catch (e) {
        this.failed(t, "file a feature request for", e);
      }
    });
  }

  private async openLinked(type: TicketLinkType, id: string): Promise<void> {
    const projectId = this.projectId;
    const app = endpoints().appUrl;
    const url =
      type === "bug"
        ? `${app}/projects/${projectId}/bugs/${id}`
        : type === "feature_request"
          ? `${app}/projects/${projectId}/feature-requests/${id}`
          : (() => {
              const t = this.ticket(id);
              return t ? `${app}/projects/${projectId}?tab=feedback&ticket=${encodeURIComponent(t.ticketCode)}` : `${app}/projects/${projectId}?tab=feedback`;
            })();
    this.log.appendLine(`Opening the ${CODE_PREFIX[type]} in ServiceDesk4u.`);
    await vscode.env.openExternal(vscode.Uri.parse(url));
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
<link href="${uri("tickets.css")}" rel="stylesheet">
<title>Tickets</title>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${uri("tickets.js")}"></script>
</body>
</html>`;
  }
}
