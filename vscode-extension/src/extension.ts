// src/extension.ts — the VS Code entry point.
import * as vscode from "vscode";
import { ServiceDesk4uAuth } from "./vscode/auth";
import { GuidePanel } from "./vscode/guidePanel";
import { BugPanel } from "./vscode/bugPanel";
import { FeaturePanel } from "./vscode/featurePanel";
import { TicketPanel } from "./vscode/ticketPanel";
import { PromptPanel } from "./vscode/promptPanel";
import { ChatPanel } from "./vscode/chatPanel";
import { PromptUriHandler } from "./vscode/promptUri";
import { createEnvironmentStatusBar, switchEnvironment } from "./vscode/environment";

export function activate(context: vscode.ExtensionContext): void {
  const version = String(context.extension.packageJSON.version ?? "0.0.0");
  const log = vscode.window.createOutputChannel("ServiceDesk4u");
  const auth = new ServiceDesk4uAuth(context, version);
  const panel = new GuidePanel(context, auth, log, version);
  const prompts = new PromptPanel(context, auth);
  const bugs = new BugPanel(context, auth, log, version, prompts);
  const features = new FeaturePanel(context, auth, log, version, prompts);
  const tickets = new TicketPanel(context, auth, log, version, prompts);
  const chat = new ChatPanel(context, auth, log, version);

  context.subscriptions.push(
    log,
    // Links from the web app and the Chrome extension: Prompt Studio's "Open in
    // VS Code" and the log inspectors' stack frames (open a file at a line).
    vscode.window.registerUriHandler(new PromptUriHandler(log)),
    vscode.window.registerWebviewViewProvider(GuidePanel.viewId, panel, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.registerWebviewViewProvider(BugPanel.viewId, bugs, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.registerWebviewViewProvider(FeaturePanel.viewId, features, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.registerWebviewViewProvider(TicketPanel.viewId, tickets, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.registerWebviewViewProvider(PromptPanel.viewId, prompts, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.window.registerWebviewViewProvider(ChatPanel.viewId, chat, {
      webviewOptions: { retainContextWhenHidden: false },
    }),
    vscode.commands.registerCommand("servicedesk4u.chat.show", () => chat.focus()),
    vscode.commands.registerCommand("servicedesk4u.chat.new", () => chat.newChatCommand()),
    vscode.commands.registerCommand("servicedesk4u.chat.history", () => chat.historyCommand()),
    vscode.commands.registerCommand("servicedesk4u.chat.stop", () => chat.stop()),
    vscode.commands.registerCommand("servicedesk4u.prompts.show", () => prompts.focus()),
    vscode.commands.registerCommand("servicedesk4u.prompts.fromSelection", () => prompts.fromSelectionCommand()),
    vscode.commands.registerCommand("servicedesk4u.tickets.show", () => tickets.focus()),
    vscode.commands.registerCommand("servicedesk4u.tickets.refresh", () => tickets.refreshCommand()),
    vscode.commands.registerCommand("servicedesk4u.tickets.diagnoseAll", () => tickets.diagnoseAllCommand()),
    vscode.commands.registerCommand("servicedesk4u.tickets.pick", () => tickets.pickCommand()),
    vscode.commands.registerCommand("servicedesk4u.tickets.cancel", () => tickets.cancel()),
    vscode.commands.registerCommand("servicedesk4u.features.show", () => features.focus()),
    vscode.commands.registerCommand("servicedesk4u.features.refresh", () => features.refreshCommand()),
    vscode.commands.registerCommand("servicedesk4u.features.analyseAll", () => features.analyseAllCommand()),
    vscode.commands.registerCommand("servicedesk4u.features.pick", () => features.pickCommand()),
    vscode.commands.registerCommand("servicedesk4u.features.cancel", () => features.cancel()),
    vscode.commands.registerCommand("servicedesk4u.bugs.show", () => bugs.focus()),
    vscode.commands.registerCommand("servicedesk4u.bugs.refresh", () => bugs.refreshCommand()),
    vscode.commands.registerCommand("servicedesk4u.bugs.runAll", () => bugs.runAllCommand()),
    vscode.commands.registerCommand("servicedesk4u.bugs.pick", () => bugs.pickBugCommand()),
    vscode.commands.registerCommand("servicedesk4u.bugs.markFixed", () => bugs.markFixedCommand()),
    vscode.commands.registerCommand("servicedesk4u.bugs.cancel", () => bugs.cancel()),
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
