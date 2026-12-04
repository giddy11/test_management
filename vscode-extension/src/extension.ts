// src/extension.ts — the VS Code entry point.
import * as vscode from "vscode";
import { TestMateAuth } from "./vscode/auth";
import { GuidePanel } from "./vscode/guidePanel";

export function activate(context: vscode.ExtensionContext): void {
  const version = String(context.extension.packageJSON.version ?? "0.0.0");
  const log = vscode.window.createOutputChannel("TestMate");
  const auth = new TestMateAuth(context, version);
  const panel = new GuidePanel(context, auth, log, version);

  context.subscriptions.push(
    log,
    vscode.window.registerWebviewViewProvider(GuidePanel.viewId, panel, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.commands.registerCommand("testmate.generateGuide", () => panel.focus()),
    vscode.commands.registerCommand("testmate.cancel", () => panel.cancel()),
    vscode.commands.registerCommand("testmate.signIn", () => auth.signIn()),
    vscode.commands.registerCommand("testmate.signOut", () => auth.signOut()),
    vscode.commands.registerCommand("testmate.showLog", () => log.show())
  );
}

export function deactivate(): void {}
