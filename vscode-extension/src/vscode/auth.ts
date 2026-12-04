// src/vscode/auth.ts
// Signing in to ServiceDesk4u from VS Code. Tokens are kept in SecretStorage (the
// OS keychain), one set per API address, never in settings or on disk.
//
// Sign-in is email + password for now. Accounts created with Google sign-in
// have no password; they need the browser sign-in flow (a later step: a page
// in the web app that hands a token back through a vscode:// link).
import * as vscode from "vscode";
import { ServiceDesk4uClient, type Tokens } from "../api/servicedesk4uClient";

const secretKey = (apiUrl: string) => `servicedesk4u.tokens:${apiUrl}`;
const emailKey = (apiUrl: string) => `servicedesk4u.email:${apiUrl}`;

export function apiUrl(): string {
  return (vscode.workspace.getConfiguration("servicedesk4u").get<string>("apiUrl") ?? "https://testmate-api-drd1.onrender.com").replace(/\/+$/, "");
}

export class ServiceDesk4uAuth {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly version: string
  ) {
    context.subscriptions.push(
      this.changed,
      context.secrets.onDidChange((e) => {
        if (e.key === secretKey(apiUrl())) this.changed.fire();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("servicedesk4u.apiUrl")) this.changed.fire();
      })
    );
  }

  async isSignedIn(): Promise<boolean> {
    return Boolean(await this.tokens());
  }

  email(): string | undefined {
    return this.context.globalState.get<string>(emailKey(apiUrl()));
  }

  // A client for the current API address, or null when signed out. Refreshed
  // tokens are written back to SecretStorage.
  async client(): Promise<ServiceDesk4uClient | null> {
    const tokens = await this.tokens();
    if (!tokens) return null;
    const url = apiUrl();
    return new ServiceDesk4uClient({
      baseUrl: url,
      tokens,
      clientVersion: `vscode-extension ${this.version}`,
      onTokens: async (t) => {
        await this.context.secrets.store(secretKey(url), JSON.stringify(t));
      },
    });
  }

  async signIn(): Promise<boolean> {
    const url = apiUrl();
    const email = await vscode.window.showInputBox({
      title: "Sign in to ServiceDesk4u",
      prompt: `Your ServiceDesk4u email (${url})`,
      value: this.email() ?? "",
      ignoreFocusOut: true,
      validateInput: (v) => (/^\S+@\S+\.\S+$/.test(v.trim()) ? null : "Enter an email address"),
    });
    if (!email) return false;
    const password = await vscode.window.showInputBox({
      title: "Sign in to ServiceDesk4u",
      prompt: "Password",
      password: true,
      ignoreFocusOut: true,
    });
    if (!password) return false;

    try {
      const tokens = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Signing in to ServiceDesk4u…" },
        () => ServiceDesk4uClient.login(url, email.trim(), password)
      );
      await this.context.secrets.store(secretKey(url), JSON.stringify(tokens));
      await this.context.globalState.update(emailKey(url), email.trim());
      this.changed.fire();
      vscode.window.showInformationMessage(`Signed in to ServiceDesk4u as ${email.trim()}.`);
      return true;
    } catch (e) {
      vscode.window.showErrorMessage(`ServiceDesk4u sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  async signOut(): Promise<void> {
    await this.context.secrets.delete(secretKey(apiUrl()));
    this.changed.fire();
  }

  private async tokens(): Promise<Tokens | null> {
    const raw = await this.context.secrets.get(secretKey(apiUrl()));
    if (!raw) return null;
    try {
      const t = JSON.parse(raw) as Tokens;
      return t.accessToken ? t : null;
    } catch {
      return null;
    }
  }
}
