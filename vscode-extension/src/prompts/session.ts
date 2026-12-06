// src/prompts/session.ts — the prompt generator's state and what the view can
// ask of it. It holds the draft (category, inputs, options, the generated
// prompt) and talks to the editor only through `PromptHost`, so the same
// logic runs in VS Code, in unit tests and in a plain browser page.
//
// The view sends messages; the session answers with its whole state, except
// while someone is typing, when it stays quiet so the form isn't redrawn
// under their cursor.
import { buildPrompt, hasCodeContext, missingInputs } from "./build";
import { estimateTokens } from "./format";
import { LINK_KINDS, type LinkItem, type LinkKind } from "./links";
import { combineSources, MAX_COMBINED } from "./sources";
import { COUNT_KEY } from "./template";
import { CATEGORIES, CATEGORY_INFO } from "./templates";
import {
  DEFAULT_CHOICES,
  EMPTY_FACTS,
  type AgentId,
  type CategoryId,
  type CategoryInfo,
  type ContextChoices,
  type DetailLevel,
  type Extra,
  type PromptRequest,
  type PromptSource,
  type StackFacts,
  type WorkspaceFacts,
} from "./types";

export const PREFS_KEY = "servicedesk4u.promptPrefs";
export const TEMPLATES_KEY = "servicedesk4u.promptTemplates";
const MAX_TEMPLATES = 40;

export const AGENTS: { id: AgentId; label: string }[] = [
  { id: "generic", label: "Any AI assistant" },
  { id: "claude_code", label: "Claude Code" },
  { id: "cursor", label: "Cursor" },
  { id: "copilot", label: "GitHub Copilot" },
  { id: "windsurf", label: "Windsurf" },
  { id: "chatgpt", label: "ChatGPT (can't see your files)" },
];

export const DETAILS: { id: DetailLevel; label: string }[] = [
  { id: "concise", label: "Concise" },
  { id: "standard", label: "Standard" },
  { id: "thorough", label: "Thorough" },
];

// "Link existing": the project's bugs, features and tickets, from ServiceDesk4u.
// The host owns the sign-in and which project the lists are for.
export interface LinksStatus {
  signedIn: boolean;
  projects: { id: string; name: string }[];
  projectId: string;
}

export interface LinksHost {
  status(): Promise<LinksStatus>;
  setProject(projectId: string): void;
  list(kind: LinkKind, projectId: string, force: boolean): Promise<LinkItem[]>;
  source(kind: LinkKind, projectId: string, id: string): Promise<PromptSource>;
  signIn(): Promise<void>;
  // The sign-in or the server changed: forget what was loaded.
  reset(): void;
}

// What the session needs from the editor.
export interface PromptHost {
  facts(): Promise<WorkspaceFacts>;
  pickFiles(): Promise<string[]>; // paths relative to the folder
  copy(text: string): Promise<void>;
  askName(): Promise<string | undefined>;
  confirm(message: string, action: string): Promise<boolean>;
  notify(message: string): void;
  load<T>(key: string, fallback: T): T;
  save(key: string, value: unknown): Promise<void>;
  // Absent where nothing can be linked (unit tests, a plain browser page).
  links?: LinksHost;
}

export interface SavedTemplate {
  id: string;
  category: CategoryId;
  name: string;
  values: Record<string, string>;
}

type Values = Record<string, string>;

export type FromView =
  | { type: "ready" }
  | { type: "setCategory"; category: CategoryId }
  | { type: "update"; values: Values }
  | { type: "setOptions"; agent?: AgentId; detail?: DetailLevel; choices?: Partial<ContextChoices> }
  | { type: "generate" }
  | { type: "editPrompt"; text: string }
  | { type: "copy" }
  | { type: "clear" }
  | { type: "addFiles" }
  | { type: "removeFile"; path: string }
  | { type: "detachSource" }
  | { type: "linkOpen" }
  | { type: "linkClose" }
  | { type: "linkKind"; kind: LinkKind }
  | { type: "linkProject"; projectId: string }
  | { type: "linkReload" }
  | { type: "linkPick"; kind: LinkKind; id: string }
  | { type: "linkPickMany"; kind: LinkKind; ids: string[] }
  | { type: "linkSignIn" }
  | { type: "refreshFacts" }
  | { type: "saveTemplate" }
  | { type: "applyTemplate"; id: string }
  | { type: "deleteTemplate"; id: string };

export interface LinkView {
  open: boolean;
  signedIn: boolean;
  projects: { id: string; name: string }[];
  projectId: string;
  kind: LinkKind;
  kinds: typeof LINK_KINDS;
  loading: boolean;
  picking: string[]; // the ids being fetched
  error: string;
  items: LinkItem[];
}

export interface SessionState {
  type: "state";
  rev: number; // changes whenever the form's values are replaced (not when typing)
  categories: CategoryInfo[];
  category: CategoryId;
  values: Values;
  agent: AgentId;
  detail: DetailLevel;
  choices: ContextChoices;
  agents: typeof AGENTS;
  details: typeof DETAILS;
  related: string[];
  // Where the form was filled in from. `includes` are the parts of the prompt
  // that came from it; `notes` are things to tell the person ("not investigated yet").
  source: { label: string; includes: string[]; notes: string[] } | null;
  link: LinkView | null; // null where nothing can be linked
  facts: {
    folder: string | null;
    activeFile: { path: string; language: string } | null;
    selection: { path: string; startLine: number; endLine: number; truncated: boolean } | null;
    diagnostics: number;
    stack: StackFacts | null;
  };
  prompt: string | null;
  edited: boolean;
  stale: boolean; // inputs changed since the prompt was generated
  warnings: string[];
  missing: string[]; // required inputs the last "Generate" found empty
  tokens: number;
  templates: { id: string; name: string }[];
}

export type ToView = SessionState | { type: "copied" };

interface Prefs {
  agent: AgentId;
  detail: DetailLevel;
  choices: ContextChoices;
}

export class PromptSession {
  private category: CategoryId = "bug_fix";
  private values: Partial<Record<CategoryId, Values>> = {};
  private agent: AgentId;
  private detail: DetailLevel;
  private choices: ContextChoices;
  private related: string[] = [];
  private source: { label: string; extras: Extra[]; notes: string[] } | null = null;
  private link = { open: false, status: null as LinksStatus | null, kind: "bug" as LinkKind, items: [] as LinkItem[], loading: false, picking: [] as string[], error: "" };
  private linkSeq = 0;
  private facts: WorkspaceFacts = EMPTY_FACTS;
  private prompt: string | null = null;
  private edited = false;
  private stale = false;
  private warnings: string[] = [];
  private missing: string[] = [];
  private rev = 1;

  constructor(
    private readonly host: PromptHost,
    private readonly emit: (m: ToView) => void
  ) {
    const prefs = host.load<Partial<Prefs>>(PREFS_KEY, {});
    this.agent = AGENTS.some((a) => a.id === prefs.agent) ? (prefs.agent as AgentId) : "generic";
    this.detail = DETAILS.some((d) => d.id === prefs.detail) ? (prefs.detail as DetailLevel) : "standard";
    this.choices = { ...DEFAULT_CHOICES, ...(prefs.choices ?? {}) };
  }

  // ── What the view shows ────────────────────────────────────────────────────

  state(): SessionState {
    const sel = this.facts.selection;
    return {
      type: "state",
      rev: this.rev,
      categories: CATEGORY_INFO,
      category: this.category,
      values: this.values[this.category] ?? {},
      agent: this.agent,
      detail: this.detail,
      choices: this.choices,
      agents: AGENTS,
      details: DETAILS,
      related: this.related,
      source: this.source ? { label: this.source.label, includes: this.source.extras.map((e) => e.heading), notes: this.source.notes } : null,
      link: this.linkView(),
      facts: {
        folder: this.facts.folder,
        activeFile: this.facts.activeFile,
        selection: sel ? { path: sel.path, startLine: sel.startLine, endLine: sel.endLine, truncated: sel.truncated } : null,
        diagnostics: this.facts.diagnostics.length,
        stack: this.facts.stack,
      },
      prompt: this.prompt,
      edited: this.edited,
      stale: this.stale,
      warnings: this.warnings,
      missing: this.missing,
      tokens: this.prompt ? estimateTokens(this.prompt) : 0,
      templates: this.templates()
        .filter((t) => t.category === this.category)
        .map((t) => ({ id: t.id, name: t.name })),
    };
  }

  private send() {
    this.emit(this.state());
  }

  private templates(): SavedTemplate[] {
    return this.host.load<SavedTemplate[]>(TEMPLATES_KEY, []);
  }

  private async savePrefs() {
    await this.host.save(PREFS_KEY, { agent: this.agent, detail: this.detail, choices: this.choices } satisfies Prefs);
  }

  private request(facts: WorkspaceFacts): PromptRequest {
    return {
      category: this.category,
      values: this.values[this.category] ?? {},
      agent: this.agent,
      detail: this.detail,
      choices: this.choices,
      facts,
      relatedFiles: this.related,
      extras: this.source?.extras ?? [],
    };
  }

  // ── Entry points from outside the view ─────────────────────────────────────

  // Starts a prompt from a bug report, a feature request …, and generates it.
  async openWith(src: PromptSource): Promise<void> {
    this.category = src.category;
    this.values[src.category] = { ...src.values };
    this.related = [...src.relatedFiles];
    this.choices = { ...this.choices, relatedFiles: true };
    this.source = { label: src.label, extras: src.extras, notes: src.notes ?? [] };
    this.rev++;
    await this.generate(true);
  }

  // ── Link existing ──────────────────────────────────────────────────────────

  private linkView(): LinkView | null {
    if (!this.host.links) return null;
    const st = this.link.status;
    return {
      open: this.link.open,
      signedIn: st ? st.signedIn : true,
      projects: st?.projects ?? [],
      projectId: st?.projectId ?? "",
      kind: this.link.kind,
      kinds: LINK_KINDS,
      loading: this.link.loading,
      picking: this.link.picking,
      error: this.link.error,
      items: this.link.items,
    };
  }

  private async loadLinkStatus(): Promise<void> {
    try {
      this.link.status = (await this.host.links?.status()) ?? null;
    } catch (e) {
      this.link.status = null;
      this.link.error = e instanceof Error ? e.message : String(e);
    }
  }

  // The list for the current kind. A newer request makes an older answer void.
  private async loadLinkItems(force: boolean): Promise<void> {
    const links = this.host.links;
    const st = this.link.status;
    const seq = ++this.linkSeq;
    if (!links || !st || !st.signedIn || !st.projectId) {
      this.link.items = [];
      this.link.loading = false;
      this.send();
      return;
    }
    this.link.loading = true;
    this.link.error = "";
    this.send();
    try {
      const items = await links.list(this.link.kind, st.projectId, force);
      if (seq !== this.linkSeq) return;
      this.link.items = items;
    } catch (e) {
      if (seq !== this.linkSeq) return;
      this.link.items = [];
      this.link.error = e instanceof Error ? e.message : String(e);
    }
    this.link.loading = false;
    this.send();
  }

  private async openLinks(): Promise<void> {
    if (!this.host.links) return;
    this.link.open = true;
    this.link.error = "";
    this.link.loading = true;
    this.send();
    await this.loadLinkStatus();
    await this.loadLinkItems(false);
  }

  // Starts the prompt from the picked bug, feature or ticket (or several, as one
  // prompt) and what the agents found about each. Asks first when that would
  // replace something the person made.
  private async pickLinks(kind: LinkKind, ids: string[]): Promise<void> {
    const links = this.host.links;
    const st = this.link.status;
    const unique = [...new Set(ids)];
    if (!links || !st || this.link.picking.length || !unique.length) return;
    if (unique.length > MAX_COMBINED) {
      this.link.error = `Pick at most ${MAX_COMBINED} at a time: a longer prompt is too much for an AI agent to work through well.`;
      return this.send();
    }
    const codes = unique.map((id) => this.link.items.find((i) => i.id === id)?.code ?? "this item");
    if (this.prompt && this.edited && !(await this.host.confirm(`Replace the prompt you edited with one built from ${codes.join(", ")}?`, "Replace"))) return;
    this.link.picking = unique;
    this.link.error = "";
    this.send();
    const results = await Promise.allSettled(unique.map((id) => links.source(kind, st.projectId, id)));
    this.link.picking = [];
    const failed = results.flatMap((r, i) => (r.status === "rejected" ? [`${unique.length > 1 ? `${codes[i]}: ` : ""}${r.reason instanceof Error ? r.reason.message : String(r.reason)}`] : []));
    if (failed.length) {
      this.link.error = failed.join(" ");
      return this.send();
    }
    const src = combineSources(results.map((r) => (r as PromiseFulfilledResult<PromptSource>).value));
    // Fields typed by hand in the form this will fill: don't lose them without asking.
    const typed = !this.source && Object.values(this.values[src.category] ?? {}).some((v) => v.trim());
    if (typed && !(await this.host.confirm(`Replace what you've typed in ${CATEGORIES[src.category].label} with the details from ${src.label}?`, "Replace"))) return this.send();
    this.link.open = false;
    await this.openWith(src);
  }

  // The sign-in or the server changed: what was loaded is no longer right.
  async linksChanged(): Promise<void> {
    if (!this.host.links) return;
    this.host.links.reset();
    this.link.status = null;
    this.link.items = [];
    if (this.link.open) {
      await this.loadLinkStatus();
      await this.loadLinkItems(false);
    }
  }

  // "Generate a prompt from the selection" in the editor's menu.
  async includeSelection(): Promise<void> {
    this.choices = { ...this.choices, selection: true };
    await this.savePrefs();
    this.facts = await this.host.facts();
    if (this.prompt) this.stale = true;
    this.send();
  }

  async refreshFacts(): Promise<void> {
    this.facts = await this.host.facts();
    this.send();
  }

  // ── Messages from the view ─────────────────────────────────────────────────

  async handle(m: FromView): Promise<void> {
    switch (m.type) {
      case "ready":
        this.facts = await this.host.facts();
        this.send();
        return;
      case "setCategory":
        if (m.category === this.category || !CATEGORIES[m.category]) return;
        if (this.prompt && this.edited && !(await this.host.confirm("Switch category and discard your edits to the prompt?", "Discard edits"))) return this.send();
        this.category = m.category;
        this.prompt = null;
        this.edited = false;
        this.stale = false;
        this.warnings = [];
        this.missing = [];
        this.rev++;
        this.send();
        return;
      case "update": {
        const wasStale = this.stale;
        this.values[this.category] = { ...(this.values[this.category] ?? {}), ...m.values };
        if (this.prompt) this.stale = true;
        if (this.stale !== wasStale) this.send();
        return;
      }
      case "setOptions":
        if (m.agent && AGENTS.some((a) => a.id === m.agent)) this.agent = m.agent;
        if (m.detail && DETAILS.some((d) => d.id === m.detail)) this.detail = m.detail;
        if (m.choices) this.choices = { ...this.choices, ...m.choices };
        if (this.prompt) this.stale = true;
        await this.savePrefs();
        this.send();
        return;
      case "generate":
        await this.generate(false);
        return;
      case "editPrompt":
        if (this.prompt !== null && m.text !== this.prompt) {
          this.prompt = m.text;
          this.edited = true;
        }
        return;
      case "copy":
        if (!this.prompt) return;
        await this.host.copy(this.prompt);
        this.emit({ type: "copied" });
        return;
      case "clear":
        this.values[this.category] = {};
        this.related = [];
        this.source = null;
        this.prompt = null;
        this.edited = false;
        this.stale = false;
        this.warnings = [];
        this.missing = [];
        this.rev++;
        this.send();
        return;
      case "addFiles": {
        const picked = await this.host.pickFiles();
        if (picked.length) {
          this.related = [...new Set([...this.related, ...picked])];
          this.choices = { ...this.choices, relatedFiles: true };
          if (this.prompt) this.stale = true;
        }
        this.send();
        return;
      }
      case "removeFile":
        this.related = this.related.filter((p) => p !== m.path);
        if (this.prompt) this.stale = true;
        this.send();
        return;
      case "detachSource":
        this.source = null;
        if (this.prompt) this.stale = true;
        this.send();
        return;
      case "linkOpen":
        await this.openLinks();
        return;
      case "linkClose":
        this.link.open = false;
        this.send();
        return;
      case "linkKind":
        if (!LINK_KINDS.some((k) => k.id === m.kind)) return;
        this.link.kind = m.kind;
        this.link.items = [];
        await this.loadLinkItems(false);
        return;
      case "linkProject":
        if (!this.link.status?.projects.some((p) => p.id === m.projectId)) return;
        this.host.links?.setProject(m.projectId);
        this.link.status = { ...this.link.status, projectId: m.projectId };
        this.link.items = [];
        await this.loadLinkItems(false);
        return;
      case "linkReload":
        await this.loadLinkStatus();
        await this.loadLinkItems(true);
        return;
      case "linkSignIn":
        await this.host.links?.signIn();
        await this.loadLinkStatus();
        await this.loadLinkItems(false);
        return;
      case "linkPick":
        await this.pickLinks(m.kind, [m.id]);
        return;
      case "linkPickMany":
        await this.pickLinks(m.kind, m.ids);
        return;
      case "refreshFacts":
        await this.refreshFacts();
        return;
      case "saveTemplate": {
        // "How many bugs or features" is not something to reuse.
        const values = Object.fromEntries(Object.entries(this.values[this.category] ?? {}).filter(([k, v]) => k !== COUNT_KEY && v.trim()));
        if (!Object.keys(values).length) {
          this.host.notify("Fill in some fields first, then save them as a template.");
          return;
        }
        const name = (await this.host.askName())?.trim();
        if (!name) return;
        const all = this.templates().filter((t) => !(t.category === this.category && t.name.toLowerCase() === name.toLowerCase()));
        all.unshift({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, category: this.category, name, values });
        await this.host.save(TEMPLATES_KEY, all.slice(0, MAX_TEMPLATES));
        this.host.notify(`Saved the template “${name}”.`);
        this.send();
        return;
      }
      case "applyTemplate": {
        const t = this.templates().find((x) => x.id === m.id && x.category === this.category);
        if (!t) return;
        this.values[this.category] = { ...t.values };
        if (this.prompt) this.stale = true;
        this.rev++;
        this.send();
        return;
      }
      case "deleteTemplate": {
        const t = this.templates().find((x) => x.id === m.id);
        if (!t || !(await this.host.confirm(`Delete the template “${t.name}”?`, "Delete"))) return;
        await this.host.save(TEMPLATES_KEY, this.templates().filter((x) => x.id !== m.id));
        this.send();
        return;
      }
    }
  }

  // Builds the prompt from the inputs and the workspace as it is right now (the
  // selection is read now, not when the button was last drawn).
  private async generate(fresh: boolean): Promise<void> {
    if (!fresh && this.prompt && this.edited && !(await this.host.confirm("Generate the prompt again? Your edits to it will be replaced.", "Replace"))) return this.send();
    this.facts = await this.host.facts();
    const req = this.request(this.facts);
    const missing = missingInputs(this.category, req.values, hasCodeContext(req));
    if (missing.length) {
      this.missing = missing;
      this.send();
      return;
    }
    const result = buildPrompt(req);
    this.prompt = result.text;
    this.warnings = result.warnings;
    this.missing = [];
    this.edited = false;
    this.stale = false;
    this.send();
  }
}
