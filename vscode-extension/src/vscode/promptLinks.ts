// src/vscode/promptLinks.ts
// "Link existing" in the prompt generator, as VS Code sees it: the sign-in, and
// which ServiceDesk4u project the lists are for (the one that lists this code
// folder's git repository, else the one last used; the person can switch it in
// the picker). The lists and what is built from them are in src/prompts/links.ts.
//
// Reading a bug, feature or ticket and what the agents found about it goes to
// ServiceDesk4u only: nothing is sent to an AI provider.
import * as vscode from "vscode";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import { PromptLinks, type LinkItem, type LinkKind } from "../prompts/links";
import type { LinksHost, LinksStatus } from "../prompts/session";
import type { PromptSource } from "../prompts/types";
import { ServiceDesk4uAuth } from "./auth";
import { pickProject, type PlacedProject } from "./projectPlaces";

const LAST_PROJECT_KEY = "servicedesk4u.lastProject"; // shared with the bug, feature and ticket views

export class PromptLinksHost implements LinksHost {
  private projects: PlacedProject[] = [];
  private projectId = "";
  private readonly links: PromptLinks;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: ServiceDesk4uAuth
  ) {
    this.links = new PromptLinks(async () => (await this.auth.client()) ?? null);
  }

  private folder(): string | undefined {
    const active = vscode.window.activeTextEditor?.document.uri;
    const inFolder = active && vscode.workspace.getWorkspaceFolder(active);
    return (inFolder || vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme === "file"))?.uri.fsPath;
  }

  // A 401 means the sign-in ran out: sign out so the panels say so.
  private async failed(e: unknown): Promise<never> {
    if (e instanceof ServiceDesk4uApiError && e.statusCode === 401) await this.auth.signOut();
    throw e;
  }

  async status(): Promise<LinksStatus> {
    const client = await this.auth.client();
    if (!client) return { signedIn: false, projects: [], projectId: "" };
    try {
      if (!this.projects.length) this.projects = await client.listProjects();
    } catch (e) {
      return this.failed(e);
    }
    if (!this.projects.some((p) => p.id === this.projectId)) {
      this.projectId = await pickProject(this.projects, this.folder(), this.context.workspaceState.get<string>(LAST_PROJECT_KEY) ?? "");
    }
    return { signedIn: true, projects: this.projects.map((p) => ({ id: p.id, name: p.name })), projectId: this.projectId };
  }

  setProject(projectId: string): void {
    if (this.projects.some((p) => p.id === projectId)) this.projectId = projectId;
  }

  async list(kind: LinkKind, projectId: string, force: boolean): Promise<LinkItem[]> {
    return this.links.list(kind, projectId, force).catch((e) => this.failed(e));
  }

  async source(kind: LinkKind, projectId: string, id: string): Promise<PromptSource> {
    return this.links.source(kind, projectId, id).catch((e) => this.failed(e));
  }

  async signIn(): Promise<void> {
    await this.auth.signIn();
  }

  reset(): void {
    this.projects = [];
    this.projectId = "";
    this.links.clear();
  }
}
