// src/vscode/promptPanel.ts
// The "Prompt generator" view: builds a ready-to-paste prompt for the
// developer's own AI coding agent (Claude Code, Cursor, Copilot, Windsurf,
// ChatGPT …) from a few fields and the workspace context they choose.
//
// It works locally and signed out: no AI provider, no network, no credits. This
// file only adapts VS Code to the session in src/prompts/session.ts, which holds
// the state and the logic; the bug, feature and ticket views start prompts
// through `PromptLauncher`. Signed in, "Link existing" can also start one from a
// bug, feature request or ticket (src/vscode/promptLinks.ts).
import * as vscode from "vscode";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { isSecretFile } from "../agent/tools";
import { detectStack } from "../prompts/stack";
import { PromptSession, type FromView, type PromptHost, type ToView } from "../prompts/session";
import { PromptLinksHost } from "./promptLinks";
import type { ServiceDesk4uAuth } from "./auth";
import type { CodeSnippet, DiagnosticItem, PromptSource, StackFacts, WorkspaceFacts } from "../prompts/types";

// What the bug, feature and ticket views use to hand a prompt over.
export interface PromptLauncher {
  openWith(source: PromptSource): Promise<void>;
}

const MAX_SELECTION_LINES = 300;
const MAX_SELECTION_CHARS = 16_000;
const MAX_DIAGNOSTICS = 30;
const STACK_TTL_MS = 60_000;

const toPosix = (p: string) => p.split(path.sep).join("/");

export class PromptPanel implements vscode.WebviewViewProvider, PromptLauncher {
  static readonly viewId = "servicedesk4u.promptPanel";

  private view?: vscode.WebviewView;
  private readonly session: PromptSession;
  private readonly stacks = new Map<string, { at: number; facts: StackFacts | null }>();
  private timer?: NodeJS.Timeout;
  private readonly links: PromptLinksHost;

  constructor(
    private readonly context: vscode.ExtensionContext,
    auth: ServiceDesk4uAuth
  ) {
    this.links = new PromptLinksHost(context, auth);
    this.session = new PromptSession(this.host(), (m) => void this.post(m));
    // Signing in or out, or switching the server, changes what can be linked.
    context.subscriptions.push(auth.onDidChange(() => void this.session.linksChanged()));
    // Keep the "active file" and "selected code" lines current while the view is open.
    const refresh = () => {
      if (!this.view?.visible) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.session.refreshFacts(), 400);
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
    view.onDidChangeVisibility(() => view.visible && void this.session.refreshFacts());
  }

  async focus(): Promise<void> {
    await vscode.commands.executeCommand(`${PromptPanel.viewId}.focus`);
  }

  // From the bug, feature and ticket views: opens the generator filled in, and generates.
  async openWith(source: PromptSource): Promise<void> {
    await this.focus();
    await this.session.openWith(source);
  }

  // From the editor's context menu: the selected code goes into the prompt.
  async fromSelectionCommand(): Promise<void> {
    await this.focus();
    await this.session.includeSelection();
  }

  private async post(m: ToView): Promise<void> {
    await this.view?.webview.postMessage(m);
  }

  // ── The editor, as the session sees it ─────────────────────────────────────

  private folder(): vscode.WorkspaceFolder | undefined {
    const active = vscode.window.activeTextEditor?.document.uri;
    return (active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme === "file");
  }

  private async stack(root: string): Promise<StackFacts | null> {
    const hit = this.stacks.get(root);
    if (hit && Date.now() - hit.at < STACK_TTL_MS) return hit.facts;
    const facts = await detectStack(root).catch(() => null);
    this.stacks.set(root, { at: Date.now(), facts });
    return facts;
  }

  private async facts(): Promise<WorkspaceFacts> {
    const folder = this.folder();
    const root = folder?.uri.fsPath ?? null;
    const editor = vscode.window.activeTextEditor;
    const doc = editor?.document;
    const rel = (uri: vscode.Uri) => (root && uri.scheme === "file" ? toPosix(path.relative(root, uri.fsPath)) : "");
    // Only files inside the folder are offered; anything else (untitled, outside) is ignored.
    const inside = (uri: vscode.Uri) => {
      const r = rel(uri);
      return r !== "" && !r.startsWith("..") && !path.isAbsolute(r);
    };

    let activeFile: WorkspaceFacts["activeFile"] = null;
    let selection: CodeSnippet | null = null;
    const diagnostics: DiagnosticItem[] = [];
    if (editor && doc && inside(doc.uri)) {
      const p = rel(doc.uri);
      activeFile = { path: p, language: doc.languageId };
      const sel = editor.selection;
      if (!sel.isEmpty) {
        const secret = isSecretFile(path.basename(p));
        let text = secret ? "" : doc.getText(sel);
        let truncated = false;
        const all = text.split("\n");
        if (all.length > MAX_SELECTION_LINES) {
          text = all.slice(0, MAX_SELECTION_LINES).join("\n");
          truncated = true;
        }
        if (text.length > MAX_SELECTION_CHARS) {
          text = text.slice(0, MAX_SELECTION_CHARS);
          truncated = true;
        }
        // A selection that ends at the start of a line doesn't include that line.
        const endLine = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line : sel.end.line + 1;
        selection = { path: p, language: doc.languageId, startLine: sel.start.line + 1, endLine, text, truncated };
      }
      for (const d of vscode.languages.getDiagnostics(doc.uri)) {
        if (d.severity > vscode.DiagnosticSeverity.Warning) continue;
        diagnostics.push({
          path: p,
          line: d.range.start.line + 1,
          severity: d.severity === vscode.DiagnosticSeverity.Error ? "error" : "warning",
          message: d.message,
          source: d.source,
        });
        if (diagnostics.length >= MAX_DIAGNOSTICS) break;
      }
      diagnostics.sort((a, b) => (a.severity === b.severity ? a.line - b.line : a.severity === "error" ? -1 : 1));
    }
    return { folder: root, activeFile, selection, diagnostics, stack: root ? await this.stack(root) : null };
  }

  private host(): PromptHost {
    return {
      facts: () => this.facts(),
      pickFiles: async () => {
        const folder = this.folder();
        if (!folder) {
          vscode.window.showWarningMessage("Open your code folder in VS Code first.");
          return [];
        }
        const uris = await vscode.window.showOpenDialog({ canSelectMany: true, defaultUri: folder.uri, openLabel: "Add to prompt", title: "Files to mention in the prompt" });
        const out: string[] = [];
        for (const u of uris ?? []) {
          const r = toPosix(path.relative(folder.uri.fsPath, u.fsPath));
          if (!r || r.startsWith("..") || path.isAbsolute(r)) vscode.window.showWarningMessage(`${path.basename(u.fsPath)} is outside ${folder.name}, so it wasn't added.`);
          else if (isSecretFile(path.basename(r))) vscode.window.showWarningMessage(`${path.basename(r)} looks like a file with secrets, so it wasn't added.`);
          else out.push(r);
        }
        return out;
      },
      copy: async (text) => {
        await vscode.env.clipboard.writeText(text);
        vscode.window.setStatusBarMessage("ServiceDesk4u: prompt copied to the clipboard", 3000);
      },
      askName: async () => vscode.window.showInputBox({ prompt: "Name this template", placeHolder: "e.g. Fix a bug in the API" }),
      confirm: async (message, action) => (await vscode.window.showWarningMessage(message, { modal: true }, action)) === action,
      notify: (message) => void vscode.window.showInformationMessage(message),
      load: <T>(key: string, fallback: T) => this.context.globalState.get<T>(key) ?? fallback,
      save: (key, value) => Promise.resolve(this.context.globalState.update(key, value)),
      links: this.links,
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
<link href="${uri("prompts.css")}" rel="stylesheet">
<title>Prompt generator</title>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}" src="${uri("prompts.js")}"></script>
</body>
</html>`;
  }
}
