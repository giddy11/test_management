// src/vscode/chatPanel.ts
// The "AI chat" view: a conversation with an agent that reads the code in this
// folder, answers questions about it and makes the changes the developer asks
// for. Each change is shown as a diff to approve (or, if they chose so, written
// straight away), and every reply lists what it changed, to review and undo.
// It runs no commands and no tests, and commits nothing.
//
// This file adapts VS Code to the session in src/chat/session.ts, which holds
// the state; one turn of the agent is src/chat/chatLoop.ts.
import * as vscode from "vscode";
import * as path from "node:path";
import { promises as fs } from "node:fs";
import { randomBytes } from "node:crypto";
import { isSecretFile } from "../agent/tools";
import { insideRoot } from "../bugs/safety";
import { runChatTurn } from "../chat/chatLoop";
import { ChatSession, type ChatHost, type ChatStatus, type EditorContext, type FromView, type ToView } from "../chat/session";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import type { ServiceDesk4uAuth } from "./auth";
import { confirmRepo, pickProject, type PlacedProject } from "./projectPlaces";

const SCHEME = "servicedesk4u-chat";
const LAST_PROJECT_KEY = "servicedesk4u.lastProject"; // shared with the other views
const MAX_DOCS = 40;

// The two sides of a diff, kept in memory.
class DiffDocs implements vscode.TextDocumentContentProvider {
  private readonly docs = new Map<string, string>();
  set(text: string, name: string): vscode.Uri {
    const id = randomBytes(6).toString("hex");
    this.docs.set(id, text);
    while (this.docs.size > MAX_DOCS) this.docs.delete(this.docs.keys().next().value as string);
    return vscode.Uri.from({ scheme: SCHEME, path: `/${id}/${name}` });
  }
  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.path.split("/")[1]) ?? "";
  }
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

export class ChatPanel implements vscode.WebviewViewProvider {
  static readonly viewId = "servicedesk4u.chatPanel";

  private view?: vscode.WebviewView;
  private readonly session: ChatSession;
  private readonly docs = new DiffDocs();
  private projects: PlacedProject[] = [];
  private projectId = "";
  // Project and folder pairs already confirmed (see confirmRepo).
  private readonly confirmed = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: ServiceDesk4uAuth,
    private readonly log: vscode.OutputChannel,
    private readonly version: string
  ) {
    this.session = new ChatSession(this.host(), (m) => void this.post(m));
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this.docs),
      auth.onDidChange(() => {
        this.projects = [];
        this.projectId = "";
        void this.session.authChanged();
      })
    );
    // Keep "Include login.ts (lines 10–20)" current while the view is open.
    const refresh = () => {
      if (!this.view?.visible) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.session.send(), 300);
    };
    context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor(refresh),
      vscode.window.onDidChangeTextEditorSelection(refresh),
      { dispose: () => clearTimeout(this.timer) }
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((m: FromView) => void this.session.handle(m));
    view.onDidChangeVisibility(() => view.visible && this.session.send());
  }

  async focus(): Promise<void> {
    await vscode.commands.executeCommand(`${ChatPanel.viewId}.focus`);
  }

  async newChatCommand(): Promise<void> {
    await this.focus();
    await this.session.newChatCommand();
  }

  async historyCommand(): Promise<void> {
    await this.focus();
    this.session.toggleHistoryCommand();
  }

  stop(): void {
    this.session.stopCommand();
  }

  private async post(m: ToView): Promise<void> {
    await this.view?.webview.postMessage(m);
  }

  private folder(): { path: string; name: string } | null {
    const active = vscode.window.activeTextEditor?.document.uri;
    const inFolder = active && vscode.workspace.getWorkspaceFolder(active);
    const f = inFolder || vscode.workspace.workspaceFolders?.find((w) => w.uri.scheme === "file");
    return f && f.uri.scheme === "file" ? { path: f.uri.fsPath, name: f.name } : null;
  }

  // A path from the session (one the agent changed), checked to stay in the folder.
  private abs(rel: string): string {
    const root = this.folder()?.path;
    if (!root) throw new Error("No folder is open.");
    return insideRoot(root, rel).abs;
  }

  private unsaved(abs: string): boolean {
    return vscode.workspace.textDocuments.some((d) => d.isDirty && d.uri.scheme === "file" && samePath(d.uri.fsPath, abs));
  }

  private host(): ChatHost {
    return {
      status: async (): Promise<ChatStatus> => {
        const client = await this.auth.client();
        if (!client) return { signedIn: false, projects: [], projectId: "" };
        try {
          if (!this.projects.length) this.projects = await client.listProjects();
        } catch (e) {
          if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) {
            await this.auth.signOut();
            return { signedIn: false, projects: [], projectId: "" };
          }
          throw e;
        }
        if (!this.projects.some((p) => p.id === this.projectId)) {
          this.projectId = await pickProject(this.projects, this.folder()?.path, this.context.workspaceState.get<string>(LAST_PROJECT_KEY) ?? "");
        }
        return { signedIn: true, projects: this.projects.map((p) => ({ id: p.id, name: p.name })), projectId: this.projectId };
      },
      setProject: (projectId) => {
        if (!this.projects.some((p) => p.id === projectId)) return;
        this.projectId = projectId;
        void this.context.workspaceState.update(LAST_PROJECT_KEY, projectId);
      },
      signIn: async () => void (await this.auth.signIn()),
      folder: () => this.folder(),
      editor: (): EditorContext | null => {
        const ed = vscode.window.activeTextEditor;
        const folder = this.folder();
        if (!ed || !folder || ed.document.uri.scheme !== "file") return null;
        const rel = path.relative(folder.path, ed.document.uri.fsPath);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
        const posix = rel.split(path.sep).join("/");
        const sel = ed.selection;
        // A file that may hold secrets is named, never sent.
        const selection =
          sel.isEmpty || isSecretFile(path.basename(rel))
            ? null
            : { startLine: sel.start.line + 1, endLine: sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line : sel.end.line + 1, text: ed.document.getText(sel) };
        return { path: posix, language: ed.document.languageId, selection };
      },
      runTurn: async (req) => {
        const client = await this.auth.client();
        if (!client) throw new Error("Sign in to ServiceDesk4u to use the AI chat.");
        const key = `${req.projectId}|${req.root}`;
        if (!this.confirmed.has(key)) {
          if (!(await confirmRepo(this.projects.find((p) => p.id === req.projectId), req.root))) {
            throw new Error("Stopped: pick the project for this code at the top of the chat.");
          }
          this.confirmed.add(key);
        }
        this.log.appendLine(`[chat] ${new Date().toISOString()} message in ${path.basename(req.root)} (project ${req.projectId})`);
        const result = await runChatTurn({ ...req, client, isUnsaved: (rel) => this.unsaved(path.join(req.root, rel)) });
        this.log.appendLine(
          `[chat] ${result.steps} steps, ${result.creditsCharged} credits, changed ${result.changes.map((c) => c.path).join(", ") || "nothing"}${result.stoppedBecause ? ` — ${result.stoppedBecause}` : ""}`
        );
        return result;
      },
      showDiff: async (rel, before, after, title) => {
        const name = path.posix.basename(rel);
        const left = this.docs.set(before ?? "", name);
        const right = this.docs.set(after ?? "", name);
        await vscode.commands.executeCommand("vscode.diff", left, right, title, { preview: true });
      },
      readFile: async (rel) => fs.readFile(this.abs(rel), "utf8").then((t) => t, () => null),
      writeFile: async (rel, text) => {
        const abs = this.abs(rel);
        if (this.unsaved(abs)) throw new Error("it has unsaved changes in the editor. Save or revert them first");
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, text, "utf8");
      },
      deleteFile: async (rel) => {
        const abs = this.abs(rel);
        if (this.unsaved(abs)) throw new Error("it has unsaved changes in the editor. Save or revert them first");
        // To the bin, so even this can be got back.
        await vscode.workspace.fs.delete(vscode.Uri.file(abs), { useTrash: true }).then(undefined, (e: unknown) => {
          if (!(e instanceof vscode.FileSystemError && e.code === "FileNotFound")) throw e;
        });
      },
      openFile: async (rel, line) => {
        const abs = this.abs(rel.replace(/^\.\//, ""));
        const stat = await fs.stat(abs).catch(() => null);
        if (!stat?.isFile()) return;
        const at = line && line > 0 ? new vscode.Position(line - 1, 0) : undefined;
        await vscode.window.showTextDocument(vscode.Uri.file(abs), at ? { selection: new vscode.Range(at, at), preview: true } : { preview: true });
      },
      confirm: async (message, action) => (await vscode.window.showWarningMessage(message, { modal: true }, action)) === action,
      maxSteps: () => vscode.workspace.getConfiguration("servicedesk4u").get<number>("chat.maxSteps", 30),
      load: <T>(key: string, fallback: T) => this.context.globalState.get<T>(key) ?? fallback,
      save: (key, value) => Promise.resolve(this.context.globalState.update(key, value)),
    };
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
<link href="${uri("chat.css")}" rel="stylesheet">
<title>AI chat</title>
</head>
<body data-version="${this.version}">
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${uri("chat.js")}"></script>
</body>
</html>`;
  }
}
