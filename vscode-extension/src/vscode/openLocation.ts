// src/vscode/openLocation.ts — opens a stack frame from ServiceDesk4u's log
// inspectors at its file and line (FR-20261208-424). The folder searched is
// the open one whose git remote is one of the project's repositories, when the
// link names them; otherwise every open folder. A frame the browser couldn't
// map (bundle=1) goes through the local build's source map first. Finding the
// file and the safety rules are in ../trace/openLocation.ts.
import * as path from "node:path";
import * as vscode from "vscode";
import { gitRemotes } from "../agent/projectPlaces";
import { findByPath, mapNameFor, mapThroughLocalMap, parseOpenUri, rankByTail, safeFile, type OpenRequest } from "../trace/openLocation";

const EXCLUDE = "**/{node_modules,.git}/**";

export class OpenLocationHandler {
  constructor(private readonly log: vscode.OutputChannel) {}

  /** true when the link was one of ours (handled, even if the file wasn't found). */
  async handle(uri: vscode.Uri): Promise<boolean> {
    const req = parseOpenUri(uri.path, uri.query);
    if (!req) return false;
    this.log.appendLine(`Open from the browser: ${req.path}:${req.line}${req.bundle ? " (bundle position)" : ""}`);
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) {
      void vscode.window.showWarningMessage(`ServiceDesk4u: open the app's repository in VS Code to go to ${req.path}:${req.line}.`);
      return true;
    }
    const { roots, note } = await this.rootsFor(folders, req.repositories);
    const target = await this.locate(roots, req);
    if (!target) {
      const why = req.bundle
        ? `It's a position in the bundle (${req.path}) and the site published no source map for it. Build the app locally with source maps (the .map next to the bundle) and click the frame again, or turn on source maps for the site.`
        : `Is the right repository open? ${note ?? ""}`.trim();
      void vscode.window.showWarningMessage(`ServiceDesk4u: couldn't find ${req.path} in the open folders. ${why}`);
      return true;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target.file));
    const line = Math.min(Math.max(target.line, 1), doc.lineCount) - 1;
    const column = Math.max((target.column ?? 1) - 1, 0);
    const at = new vscode.Position(line, Math.min(column, doc.lineAt(line).text.length));
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at), preview: false });
    if (note) vscode.window.setStatusBarMessage(`ServiceDesk4u: ${note}`, 6000);
    return true;
  }

  // The folders to look in: the ones whose remote is one of the project's repositories.
  private async rootsFor(folders: readonly vscode.WorkspaceFolder[], repositories: string[]): Promise<{ roots: string[]; note?: string }> {
    const all = folders.map((f) => f.uri.fsPath);
    if (!repositories.length) return { roots: all };
    const matching: string[] = [];
    for (const root of all) if ((await gitRemotes(root)).some((r) => repositories.includes(r))) matching.push(root);
    if (matching.length) return { roots: matching };
    return { roots: all, note: `none of the open folders is the project's repository (${repositories.join(", ")}), so all of them were searched.` };
  }

  private async locate(roots: string[], req: OpenRequest): Promise<{ file: string; line: number; column: number | null } | null> {
    let wanted = req.path;
    let line = req.line;
    let column = req.column;
    let direct: string | null = null;

    // A bundle position: through the local build's map, if there is one.
    const mapName = req.bundle ? mapNameFor(req.path) : null;
    if (mapName) {
      for (const root of roots) {
        const maps = await vscode.workspace.findFiles(new vscode.RelativePattern(root, `**/${mapName}`), EXCLUDE, 5);
        const map = rankByTail(`${req.path}.map`, maps.map((m) => m.fsPath))[0] ?? maps[0]?.fsPath;
        if (!map) continue;
        const mapped = await mapThroughLocalMap(map, req.line, req.column);
        if (!mapped) continue;
        this.log.appendLine(`  mapped through ${map} → ${mapped.path}:${mapped.line}`);
        ({ line, column } = mapped);
        wanted = mapped.path;
        if (path.isAbsolute(mapped.path)) direct = await safeFile(root, mapped.path);
        break;
      }
    }
    if (direct) return { file: direct, line, column };

    let files = await findByPath(roots, wanted);
    if (!files.length) {
      // Same name anywhere in the folders, ranked by how much of the path matches.
      const name = path.basename(wanted.replace(/\\/g, "/"));
      if (!name || name.includes("*")) return null;
      const found: string[] = [];
      for (const root of roots) {
        for (const f of await vscode.workspace.findFiles(new vscode.RelativePattern(root, `**/${name}`), EXCLUDE, 50)) {
          const ok = await safeFile(root, f.fsPath);
          if (ok) found.push(ok);
        }
      }
      files = rankByTail(wanted, found);
    }
    if (!files.length) return null;
    const file = files.length === 1 ? files[0] : await this.pick(files);
    return file ? { file, line, column } : null;
  }

  private async pick(files: string[]): Promise<string | undefined> {
    const items = files.slice(0, 30).map((f) => ({ label: path.basename(f), description: vscode.workspace.asRelativePath(f, true), file: f }));
    const picked = await vscode.window.showQuickPick(items, { title: "ServiceDesk4u: which file is the frame in?", placeHolder: "More than one file matches the stack frame" });
    return picked?.file;
  }
}
