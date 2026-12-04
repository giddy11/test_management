// src/vscode/environment.ts
// Which ServiceDesk4u the extension talks to: production, or a test
// environment (by default a server and web app running on this machine).
//
// Chosen by, in order:
//   1. SERVICEDESK4U_ENV=test|production in the environment of the extension
//      host. The "Run ServiceDesk4u extension (test environment)" launch
//      configuration sets it, so F5 targets test without touching settings.
//   2. The "servicedesk4u.environment" setting (also the *Switch environment*
//      command).
// Sign-in is kept per API address (see auth.ts), so production and test never
// share a token.
import * as vscode from "vscode";

export type EnvironmentName = "production" | "test";

export interface Endpoints {
  environment: EnvironmentName;
  // Where the choice came from, for the panel: "launch" means the environment
  // variable, which the setting can't override.
  source: "launch" | "setting";
  apiUrl: string;
  appUrl: string;
}

export const PRODUCTION_API_URL = "https://testmate-api-drd1.onrender.com";
export const PRODUCTION_APP_URL = "https://www.servicedesk4u.com";
export const TEST_API_URL = "http://localhost:4000";
export const TEST_APP_URL = "http://localhost:5173";

const SETTINGS = ["environment", "apiUrl", "appUrl", "test.apiUrl", "test.appUrl"] as const;

const clean = (url: string | undefined, fallback: string) => (url?.trim() || fallback).replace(/\/+$/, "");

export function endpoints(): Endpoints {
  const config = vscode.workspace.getConfiguration("servicedesk4u");
  const forced = process.env.SERVICEDESK4U_ENV?.trim().toLowerCase();
  const fromLaunch = forced === "test" || forced === "production";
  const environment: EnvironmentName = fromLaunch
    ? (forced as EnvironmentName)
    : config.get<string>("environment") === "test"
      ? "test"
      : "production";
  const source = fromLaunch ? "launch" : "setting";

  return environment === "test"
    ? {
        environment,
        source,
        apiUrl: clean(config.get<string>("test.apiUrl"), TEST_API_URL),
        appUrl: clean(config.get<string>("test.appUrl"), TEST_APP_URL),
      }
    : productionEndpoints(config, environment, source);
}

const isLoopback = (url: string): boolean => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

// Production, as set in Settings. One mistake is common: apiUrl pointed at a
// server on this machine while appUrl is left at the deployed web app. The
// guide is saved in the local database, so the deployed app can't show it.
// When appUrl isn't set by hand, the local web app is used in that case.
function productionEndpoints(config: vscode.WorkspaceConfiguration, environment: EnvironmentName, source: Endpoints["source"]): Endpoints {
  const apiUrl = clean(config.get<string>("apiUrl"), PRODUCTION_API_URL);
  const set = config.inspect<string>("appUrl");
  const appUrlSetByHand = Boolean(set?.globalValue ?? set?.workspaceValue ?? set?.workspaceFolderValue);
  const appUrl =
    isLoopback(apiUrl) && !appUrlSetByHand
      ? clean(config.get<string>("test.appUrl"), TEST_APP_URL)
      : clean(config.get<string>("appUrl"), PRODUCTION_APP_URL);
  return { environment, source, apiUrl, appUrl };
}

export const affectsEndpoints = (e: vscode.ConfigurationChangeEvent) =>
  SETTINGS.some((key) => e.affectsConfiguration(`servicedesk4u.${key}`));

// The command: choose production or test. Saved in the user's settings, so it
// holds across windows. Not offered when the launch configuration decides.
export async function switchEnvironment(): Promise<void> {
  const now = endpoints();
  if (now.source === "launch") {
    void vscode.window.showInformationMessage(
      `This window was started with SERVICEDESK4U_ENV=${now.environment}, which overrides the setting. Start it without that variable to switch.`
    );
    return;
  }
  const config = vscode.workspace.getConfiguration("servicedesk4u");
  const test = { api: clean(config.get<string>("test.apiUrl"), TEST_API_URL), app: clean(config.get<string>("test.appUrl"), TEST_APP_URL) };
  const prod = { api: clean(config.get<string>("apiUrl"), PRODUCTION_API_URL) };
  const pick = await vscode.window.showQuickPick(
    [
      { label: "Production", description: now.environment === "production" ? "current" : "", detail: prod.api, value: "production" as const },
      { label: "Test", description: now.environment === "test" ? "current" : "", detail: `${test.api}  (web app: ${test.app})`, value: "test" as const },
    ],
    { title: "ServiceDesk4u environment", placeHolder: "Which ServiceDesk4u should the extension use?" }
  );
  if (!pick || pick.value === now.environment) return;
  await config.update("environment", pick.value, vscode.ConfigurationTarget.Global);
  void vscode.window.showInformationMessage(
    pick.value === "test"
      ? `Using the test environment (${test.api}). Sign in again if asked: test and production keep separate sign-ins. Change the addresses in Settings → ServiceDesk4u.`
      : `Using production (${prod.api}).`
  );
}

// A reminder in the status bar while the test environment is in use, so
// nobody generates a guide against the wrong server by accident.
export function createEnvironmentStatusBar(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  item.command = "servicedesk4u.switchEnvironment";
  const refresh = () => {
    const e = endpoints();
    if (e.environment === "test") {
      item.text = "$(beaker) ServiceDesk4u: TEST";
      item.tooltip = `Using the test environment: ${e.apiUrl}\nClick to switch.`;
      item.show();
    } else {
      item.hide();
    }
  };
  refresh();
  context.subscriptions.push(
    item,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (affectsEndpoints(e)) refresh();
    })
  );
}
