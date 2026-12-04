// src/extension.ts — the VS Code entry point.
import * as vscode from "vscode";
import { ServiceDesk4uAuth } from "./vscode/auth";
import { GuidePanel } from "./vscode/guidePanel";
import { createEnvironmentStatusBar, switchEnvironment } from "./vscode/environment";

export function activate(context: vscode.ExtensionContext): void {
  const version = String(context.extension.packageJSON.version ?? "0.0.0");
  const log = vscode.window.createOutputChannel("ServiceDesk4u");
  const auth = new ServiceDesk4uAuth(context, version);
  const panel = new GuidePanel(context, auth, log, version);

  context.subscriptions.push(
    log,
    vscode.window.registerWebviewViewProvider(GuidePanel.viewId, panel, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.commands.registerCommand("servicedesk4u.generateGuide", () => panel.focus()),
    vscode.commands.registerCommand("servicedesk4u.cancel", () => panel.cancel()),
    vscode.commands.registerCommand("servicedesk4u.checkDrift", () => panel.checkDriftCommand()),
    vscode.commands.registerCommand("servicedesk4u.signIn", () => auth.signIn()),
    vscode.commands.registerCommand("servicedesk4u.signOut", () => auth.signOut()),
    vscode.commands.registerCommand("servicedesk4u.showLog", () => log.show()),
    vscode.commands.registerCommand("servicedesk4u.switchEnvironment", () => switchEnvironment())
  );
  createEnvironmentStatusBar(context);
}

export function deactivate(): void {}
