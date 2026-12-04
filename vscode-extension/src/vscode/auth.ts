// src/vscode/auth.ts
// Signing in to TestMate from VS Code. Tokens are kept in SecretStorage (the
// OS keychain), one set per API address, never in settings or on disk.
//
// Sign-in is email + password for now. Accounts created with Google sign-in
// have no password; they need the browser sign-in flow (a later step: a page
// in the web app that hands a token back through a vscode:// link).
import * as vscode from "vscode";
import { TestMateClient, type Tokens } from "../api/testmateClient";

const secretKey = (apiUrl: string) => `testmate.tokens:${apiUrl}`;
const emailKey = (apiUrl: string) => `testmate.email:${apiUrl}`;

export function apiUrl(): string {
  return (vscode.workspace.getConfiguration("testmate").get<string>("apiUrl") ?? "http://localhost:4000").replace(/\/+$/, "");
}

export class TestMateAuth {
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
        if (e.affectsConfiguration("testmate.apiUrl")) this.changed.fire();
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
  async client(): Promise<TestMateClient | null> {
    const tokens = await this.tokens();
    if (!tokens) return null;
    const url = apiUrl();
    return new TestMateClient({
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
      title: "Sign in to TestMate",
      prompt: `Your TestMate email (${url})`,
      value: this.email() ?? "",
      ignoreFocusOut: true,
      validateInput: (v) => (/^\S+@\S+\.\S+$/.test(v.trim()) ? null : "Enter an email address"),
    });
    if (!email) return false;
    const password = await vscode.window.showInputBox({
      title: "Sign in to TestMate",
      prompt: "Password",
      password: true,
      ignoreFocusOut: true,
    });
    if (!password) return false;

    try {
      const tokens = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Signing in to TestMate…" },
        () => TestMateClient.login(url, email.trim(), password)
      );
      await this.context.secrets.store(secretKey(url), JSON.stringify(tokens));
      await this.context.globalState.update(emailKey(url), email.trim());
      this.changed.fire();
      vscode.window.showInformationMessage(`Signed in to TestMate as ${email.trim()}.`);
      return true;
    } catch (e) {
      vscode.window.showErrorMessage(`TestMate sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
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
