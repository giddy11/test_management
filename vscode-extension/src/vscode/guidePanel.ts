// src/vscode/guidePanel.ts
// The ServiceDesk4u sidebar: sign in, pick the project and folder, say what the
// guide should cover, watch the agent work, open the result in ServiceDesk4u.
//
// The run lives here, not in the webview, so hiding and re-opening the panel
// (which rebuilds the webview) shows the same progress.
import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import { runGuideAgent, GuideRefusedError, type AgentEvent, type GuideAgentResult, type GuideDraft } from "../agent/loop";
import { ServiceDesk4uApiError, type GuideListItem } from "../api/servicedesk4uClient";
import { checkDrift, type DriftResult } from "../agent/drift";
import { ServiceDesk4uAuth } from "./auth";
import { endpoints } from "./environment";
import { confirmRepo, pickProject, type PlacedProject } from "./projectPlaces";

const CONSENT_KEY = "servicedesk4u.consentedFolders";
const LAST_PROJECT_KEY = "servicedesk4u.lastProject";

type RunState =
  | { status: "idle" }
  | { status: "running"; events: AgentEvent[]; folder: string }
  | { status: "done"; events: AgentEvent[]; folder: string; result: GuideAgentResult; url: string }
  // savedTo: the guide ServiceDesk4u refused, kept on this machine.
  | { status: "error"; events: AgentEvent[]; folder: string; message: string; savedTo?: string };

type FromWebview =
  | { type: "ready" }
  | { type: "signIn" }
  | { type: "signOut" }
  | { type: "openSettings" }
  | { type: "refreshProjects" }
  | { type: "generate"; projectId: string; folder: string; request: string }
  | { type: "cancel" }
  | { type: "reset" }
  | { type: "openGuide" }
  | { type: "openFile"; path: string }
  | { type: "openDraft" }
  | { type: "checkDrift"; projectId: string; folder: string }
  | { type: "refreshGuide"; guideId: string }
  | { type: "closeDrift" }
  | { type: "extendGuide"; projectId: string; folder: string; guideId: string; request: string }
  | { type: "loadGuides"; projectId: string }
  | { type: "openGuideById"; projectId: string; guideId: string };

type DriftState =
  | { status: "idle" }
  | { status: "checking"; projectId: string; folder: string }
  | { status: "done"; projectId: string; folder: string; results: DriftResult[] }
  | { status: "error"; projectId: string; folder: string; message: string };

export class GuidePanel implements vscode.WebviewViewProvider {
  static readonly viewId = "servicedesk4u.guidePanel";

  private view?: vscode.WebviewView;
  private run: RunState = { status: "idle" };
  private abort?: AbortController;
  private projects: PlacedProject[] = [];
  private projectsError = "";
  private drift: DriftState = { status: "idle" };
  // The selected project's guides, shown under the form: everything generated
  // before lives in ServiceDesk4u, not in this panel.
  private guides: { projectId: string; items: GuideListItem[]; error: string } = { projectId: "", items: [], error: "" };

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: ServiceDesk4uAuth,
    private readonly log: vscode.OutputChannel,
    private readonly version: string
  ) {
    auth.onDidChange(() => {
      this.projects = [];
      void this.loadProjects();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(m));
  }

  // From the command palette: show the panel.
  async focus(): Promise<void> {
    await vscode.commands.executeCommand(`${GuidePanel.viewId}.focus`);
  }

  cancel(): void {
    this.abort?.abort();
  }

  private async onMessage(m: FromWebview): Promise<void> {
    switch (m.type) {
      case "ready":
        await this.loadProjects();
        return;
      case "signIn":
        await this.auth.signIn();
        return;
      case "signOut":
        await this.auth.signOut();
        return;
      case "openSettings":
        await vscode.commands.executeCommand("workbench.action.openSettings", "servicedesk4u");
        return;
      case "refreshProjects":
        this.projects = [];
        await this.loadProjects();
        return;
      case "generate":
        await this.generate(m.projectId, m.folder, m.request);
        return;
      case "cancel":
        this.cancel();
        return;
      case "reset":
        if (this.run.status !== "running") this.setRun({ status: "idle" });
        return;
      case "openGuide":
        if (this.run.status === "done") await vscode.env.openExternal(vscode.Uri.parse(this.run.url));
        return;
      case "checkDrift":
        await this.checkDrift(m.projectId, m.folder);
        return;
      case "refreshGuide":
        await this.refreshGuide(m.guideId);
        return;
      case "extendGuide":
        await this.extendGuide(m.projectId, m.folder, m.guideId, m.request);
        return;
      case "loadGuides":
        await this.loadGuides(m.projectId);
        return;
      case "openGuideById":
        await vscode.env.openExternal(vscode.Uri.parse(`${this.appUrl()}/projects/${m.projectId}/guides/${m.guideId}`));
        return;
      case "closeDrift":
        this.drift = { status: "idle" };
        await this.postState();
        return;
      case "openDraft":
        if (this.run.status === "error" && this.run.savedTo) await vscode.window.showTextDocument(vscode.Uri.file(this.run.savedTo));
        return;
      case "openFile": {
        const folder =
          this.run.status !== "idle" ? this.run.folder : this.drift.status !== "idle" ? this.drift.folder : this.folders()[0]?.path;
        if (folder) await vscode.window.showTextDocument(vscode.Uri.joinPath(vscode.Uri.file(folder), m.path));
        return;
      }
    }
  }

  private folders(): { name: string; path: string }[] {
    return (vscode.workspace.workspaceFolders ?? [])
      .filter((f) => f.uri.scheme === "file")
      .map((f) => ({ name: f.name, path: f.uri.fsPath }));
  }

  private async loadProjects(): Promise<void> {
    this.projectsError = "";
    const client = await this.auth.client();
    if (client && !this.projects.length) {
      try {
        this.projects = await client.listProjects();
      } catch (e) {
        this.projectsError = e instanceof Error ? e.message : String(e);
        if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      }
    }
    await this.postState();
  }

  private async postState(): Promise<void> {
    if (!this.view) return;
    await this.view.webview.postMessage({
      type: "state",
      signedIn: await this.auth.isSignedIn(),
      email: this.auth.email() ?? "",
      apiUrl: endpoints().apiUrl,
      environment: endpoints().environment,
      projects: this.projects,
      projectsError: this.projectsError,
      // The project listing the folder's git repository, else the last one used here.
      lastProjectId: await pickProject(this.projects, this.folders()[0]?.path, this.context.workspaceState.get<string>(LAST_PROJECT_KEY)),
      folders: this.folders(),
      run: this.run,
      drift: this.drift,
      guides: this.guides,
    });
  }

  private setRun(run: RunState): void {
    this.run = run;
    void this.postState();
  }

  private async confirmFolder(folder: string): Promise<boolean> {
    const agreed = this.context.globalState.get<string[]>(CONSENT_KEY) ?? [];
    if (agreed.includes(folder)) return true;
    const always = "Continue, don't ask again for this folder";
    const choice = await vscode.window.showWarningMessage(
      "Send code excerpts to ServiceDesk4u?",
      {
        modal: true,
        detail:
          `To write the guide, ServiceDesk4u's AI reads parts of ${folder}: folder listings, up to 300 lines of a file at a time, and search results. ` +
          "These go to your ServiceDesk4u server and the AI provider your organisation has set up.\n\n" +
          "Secrets are never read (.env files, keys, certificates, credential files), and nothing outside this folder. " +
          "You'll see every file that was sent at the end.",
      },
      "Continue",
      always
    );
    if (choice === always) await this.context.globalState.update(CONSENT_KEY, [...agreed, folder]);
    return choice === "Continue" || choice === always;
  }

  private appUrl(): string {
    return endpoints().appUrl;
  }

  private async loadGuides(projectId: string): Promise<void> {
    const client = await this.auth.client();
    if (!client || !projectId) return;
    try {
      this.guides = { projectId, items: await client.listGuides(projectId), error: "" };
    } catch (e) {
      this.guides = { projectId, items: [], error: e instanceof Error ? e.message : String(e) };
    }
    await this.postState();
  }

  // From the command palette: check the current folder against the last project used.
  async checkDriftCommand(): Promise<void> {
    await this.focus();
    const folder = this.folders()[0]?.path;
    const projectId = (await pickProject(this.projects, folder, this.context.workspaceState.get<string>(LAST_PROJECT_KEY))) || undefined;
    if (!projectId || !folder) {
      vscode.window.showInformationMessage("Pick a project and open your code folder in the ServiceDesk4u panel first.");
      return;
    }
    await this.checkDrift(projectId, folder);
  }

  private async checkDrift(projectId: string, folder: string): Promise<void> {
    const client = await this.auth.client();
    if (!client) {
      await this.auth.signIn();
      return;
    }
    if (!projectId || !folder || this.drift.status === "checking") return;
    await this.context.workspaceState.update(LAST_PROJECT_KEY, projectId);
    this.drift = { status: "checking", projectId, folder };
    await this.postState();
    try {
      const results = await checkDrift(client, folder, projectId);
      this.drift = { status: "done", projectId, folder, results };
      const outdated = results.filter((r) => r.affectedChecks.length || r.changedFiles.length).length;
      this.log.appendLine(`Checked ${results.length} guides for code changes: ${outdated} may be outdated.`);
    } catch (e) {
      this.drift = { status: "error", projectId, folder, message: e instanceof Error ? e.message : String(e) };
    }
    await this.postState();
  }

  // Cover more in a guide that exists: the agent reads the code for what the
  // person asks about and adds sections; what's there stays as it is.
  private async extendGuide(projectId: string, folder: string, guideId: string, request: string): Promise<void> {
    if (this.run.status === "running" || !request.trim()) return;
    const client = await this.auth.client();
    if (!client) {
      await this.auth.signIn();
      return;
    }
    try {
      const guide = await client.getGuide(guideId);
      await this.generate(projectId, folder, request.trim(), { guide, changedFiles: [], mode: "extend" });
    } catch (e) {
      vscode.window.showErrorMessage(`Couldn't load the guide: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async refreshGuide(guideId: string): Promise<void> {
    if (this.drift.status !== "done") return;
    const found = this.drift.results.find((r) => r.guide.id === guideId);
    if (!found) return;
    const client = await this.auth.client();
    if (!client) return;
    try {
      const guide = await client.getGuide(guideId);
      const changed = guide.drift?.changedFiles ?? found.changedFiles;
      await this.generate(
        this.drift.projectId,
        this.drift.folder,
        `Update the testing guide "${guide.title}" for the code changes since it was written.`,
        { guide, changedFiles: changed }
      );
    } catch (e) {
      vscode.window.showErrorMessage(`Couldn't load the guide: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async generate(
    projectId: string,
    folder: string,
    request: string,
    refresh?: Parameters<typeof runGuideAgent>[0]["refresh"]
  ): Promise<void> {
    if (this.run.status === "running") return;
    const client = await this.auth.client();
    if (!client) {
      await this.auth.signIn();
      return;
    }
    if (!projectId || !folder || !request.trim()) return;
    if (!(await confirmRepo(this.projects.find((p) => p.id === projectId), folder))) return;
    if (!(await this.confirmFolder(folder))) return;
    await this.context.workspaceState.update(LAST_PROJECT_KEY, projectId);

    const config = vscode.workspace.getConfiguration("servicedesk4u");
    const maxSteps = config.get<number>("maxSteps") ?? 40;
    const appUrl = endpoints().appUrl;
    const events: AgentEvent[] = [];
    this.abort = new AbortController();
    this.setRun({ status: "running", events, folder });
    this.log.appendLine(`\n=== ${new Date().toLocaleString()} — ${request.trim()}`);

    try {
      const result = await runGuideAgent({
        client,
        root: folder,
        projectId,
        request: request.trim(),
        maxSteps,
        clientName: `vscode-extension ${this.version}`,
        signal: this.abort.signal,
        refresh,
        onEvent: (e) => {
          events.push(e);
          this.logEvent(e);
          void this.view?.webview.postMessage({ type: "event", event: e });
        },
      });
      const url = `${appUrl}/projects/${projectId}/guides/${result.guideId}`;
      if (refresh) this.drift = { status: "idle" };
      void this.loadGuides(projectId);
      this.setRun({ status: "done", events, folder, result, url });
      const open = "Open in ServiceDesk4u";
      vscode.window
        .showInformationMessage(
          result.repairs?.length
            ? `"${result.title}" was saved as a draft, but ${result.repairs.length} part${result.repairs.length === 1 ? "" : "s"} had to be removed or shortened to get it accepted. Check the draft.`
            : result.partial
            ? `Stopped early, but "${result.title}" was saved with what was written (${result.stoppedBecause ?? "the AI stopped answering"}).`
            : result.updatedExisting
            ? `Testing guide "${result.title}" updated${refresh?.mode === "extend" ? ` (${result.sectionsWritten ?? 0} sections added or changed)` : ""}.`
            : `Testing guide "${result.title}" saved as a draft.`,
          open
        )
        .then((c) => c === open && vscode.env.openExternal(vscode.Uri.parse(url)));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`Stopped: ${message}`);
      if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
      // Refused for good: keep the guide on this machine rather than lose the run.
      const savedTo = e instanceof GuideRefusedError ? await this.keepDraft(e.draft) : undefined;
      if (savedTo) this.log.appendLine(`Kept the refused guide at ${savedTo}`);
      this.setRun({ status: "error", events, folder, message, savedTo });
    } finally {
      this.abort = undefined;
    }
  }

  // Writes a guide ServiceDesk4u refused to this extension's storage folder, as
  // JSON, and returns the file's path (undefined if it can't be written).
  private async keepDraft(draft: GuideDraft): Promise<string | undefined> {
    try {
      const dir = vscode.Uri.joinPath(this.context.globalStorageUri, "drafts");
      await vscode.workspace.fs.createDirectory(dir);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = vscode.Uri.joinPath(dir, `guide-${stamp}.json`);
      await vscode.workspace.fs.writeFile(file, Buffer.from(JSON.stringify(draft, null, 2), "utf8"));
      return file.fsPath;
    } catch (err) {
      this.log.appendLine(`Couldn't keep the refused guide: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  private logEvent(e: AgentEvent): void {
    switch (e.type) {
      case "start":
        this.log.appendLine(`Reading ${e.repository}`);
        break;
      case "step":
        this.log.appendLine(`[${e.n}/${e.maxSteps}] ${e.action} ${e.target} — ${e.thought}`);
        break;
      case "part":
        this.log.appendLine(e.ok ? `  wrote ${e.kind}: ${e.title}` : `  ${e.kind} refused: ${(e.problems ?? []).join("; ")}`);
        break;
      case "retry":
        this.log.appendLine(`  the AI didn't answer (${e.message}); retry ${e.attempt} of ${e.of} in ${e.waitSeconds}s`);
        break;
      case "save-refused":
        this.log.appendLine(`  save refused: ${e.problems.join("; ")}`);
        break;
      case "done":
        if (e.repairs?.length) this.log.appendLine(`Fixed automatically to get it accepted:\n  ${e.repairs.join("\n  ")}`);
        this.log.appendLine(`Saved guide ${e.guideId} in ${e.steps} steps. Files sent:\n  ${e.filesSent.join("\n  ")}`);
        break;
    }
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = randomBytes(16).toString("base64");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(media, "panel.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(media, "panel.css"));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${style}" rel="stylesheet">
<title>ServiceDesk4u</title>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}
