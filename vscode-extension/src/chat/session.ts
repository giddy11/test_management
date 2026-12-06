// src/chat/session.ts
// The AI chat's state and actions: the conversation, the turn that is running,
// the change waiting for approval, and what each reply changed (to review and
// undo), and the earlier chats for each folder. The view (media/chat.js) draws
// the state and sends what the developer does; src/vscode/chatPanel.ts adapts
// VS Code to ChatHost.
//
// Earlier chats are kept on this computer (the host's load and save), without
// the files' contents: Review and Undo on an old reply work while the window
// that made it is open, and after that the developer's source control has it.
//
// No VS Code imports, so it can be tested with a fake host.
import type { ChatTurnSummary } from "../api/servicedesk4uClient";
import type { ChatEvent, ChatTurnResult, FileChangeRecord, PendingChange } from "./chatLoop";

export const PREFS_KEY = "servicedesk4u.chat.prefs";
// The chats for a folder are kept under `${HISTORY_KEY}:${folder path}`.
export const HISTORY_KEY = "servicedesk4u.chat.history";
export const MAX_CHATS = 50; // per folder, newest kept
const MAX_HISTORY_CHARS = 2_000_000; // per folder
// Replies whose changes (the files before and after) are kept in memory, for Review and Undo.
const MAX_KEPT_REPLIES = 100;
const MAX_STORED_THOUGHT = 400;
const MAX_TITLE_CHARS = 80;
// Earlier turns sent with each step (the server's MAX_CHAT_TURNS).
const MAX_TURNS_SENT = 12;
const MAX_TURN_REPLY_CHARS = 4_000;
const MAX_CHANGED_SENT = 100;
export const MAX_MESSAGE_CHARS = 8_000;
const MAX_SELECTION_LINES = 300;
const MAX_SELECTION_CHARS = 16_000;

export interface EditorContext {
  path: string; // relative to the folder, "/" separated
  language: string;
  // null when nothing is selected, or the file may hold secrets.
  selection: { startLine: number; endLine: number; text: string } | null;
}

export interface ChatStatus {
  signedIn: boolean;
  projects: { id: string; name: string }[];
  projectId: string;
}

export interface TurnRequest {
  projectId: string;
  root: string;
  message: string;
  editor: string;
  conversation: ChatTurnSummary[];
  maxSteps: number;
  autoApply: () => boolean;
  approve: (change: PendingChange) => Promise<boolean>;
  signal: AbortSignal;
  onEvent: (e: ChatEvent) => void;
}

export interface ChatHost {
  status(): Promise<ChatStatus>;
  setProject(projectId: string): void;
  signIn(): Promise<void>;
  folder(): { path: string; name: string } | null;
  editor(): EditorContext | null;
  runTurn(req: TurnRequest): Promise<ChatTurnResult>;
  // A diff of two versions of a file (null: the file doesn't exist on that side).
  showDiff(path: string, before: string | null, after: string | null, title: string): Promise<void>;
  readFile(rel: string): Promise<string | null>;
  writeFile(rel: string, text: string): Promise<void>;
  deleteFile(rel: string): Promise<void>;
  openFile(rel: string, line?: number): Promise<void>;
  confirm(message: string, action: string): Promise<boolean>;
  maxSteps(): number;
  load<T>(key: string, fallback: T): T;
  save(key: string, value: unknown): Promise<void>;
}

export interface StepView {
  n: number;
  action: string;
  target: string;
  thought: string;
}

export interface ChangeView {
  path: string;
  kind: "create" | "edit";
  added: number;
  removed: number;
  auto: boolean; // written without asking
  undone: boolean;
  // The file before and after is still known, so Review and Undo work (false in
  // a chat reopened after VS Code was closed).
  live: boolean;
}

export type MessageView =
  | { id: string; role: "user"; text: string; context: string | null }
  | {
      id: string;
      role: "agent";
      status: "working" | "done" | "stopped" | "error";
      steps: StepView[];
      reply: string;
      changes: ChangeView[];
      rejected: string[];
      notice: string;
      error: string;
      retry: string;
      stepsUsed: number;
      credits: number;
    };
type AgentMessage = Extract<MessageView, { role: "agent" }>;

interface Turn {
  agentId: string;
  message: string;
  reply: string;
  notes: string;
}

// One chat as kept in the folder's history.
export interface StoredChat {
  id: string;
  title: string;
  created: number;
  updated: number;
  root: string;
  messages: MessageView[];
  turns: Turn[];
}

export interface HistoryItem {
  id: string;
  title: string;
  updated: number;
  messages: number; // the developer's
  files: number; // changed and not undone
  current: boolean;
}

export interface ChatState {
  type: "state";
  signedIn: boolean | null; // null until checked
  folder: string | null;
  projects: { id: string; name: string }[];
  projectId: string;
  chatId: string; // "" until the first message
  messages: MessageView[];
  history: HistoryItem[] | null; // the earlier chats for this folder while the list is open
  running: boolean;
  pending: { id: string; path: string; kind: "create" | "edit"; why: string; dirty: boolean | null; added: number; removed: number } | null;
  autoApply: boolean;
  includeEditor: boolean;
  editor: { label: string; detail: string } | null;
  error: string;
}
export type ToView = ChatState;

export type FromView =
  | { type: "ready" }
  | { type: "send"; text: string }
  | { type: "stop" }
  | { type: "approve"; id: string }
  | { type: "approveAll"; id: string }
  | { type: "reject"; id: string }
  | { type: "showPending" }
  | { type: "review"; messageId: string; path: string }
  | { type: "undo"; messageId: string; path: string }
  | { type: "undoAll"; messageId: string }
  | { type: "openFile"; path: string; line?: number }
  | { type: "newChat" }
  | { type: "history"; open: boolean }
  | { type: "openChat"; id: string }
  | { type: "deleteChat"; id: string }
  | { type: "deleteAllChats" }
  | { type: "setAutoApply"; on: boolean }
  | { type: "setIncludeEditor"; on: boolean }
  | { type: "project"; projectId: string }
  | { type: "signIn" };

interface Prefs {
  autoApply: boolean;
  includeEditor: boolean;
}
const DEFAULT_PREFS: Prefs = { autoApply: false, includeEditor: true };

type ChangeRecord = FileChangeRecord & { auto: boolean; undone: boolean };

// Lines added and removed, counted as lines that aren't matched on the other
// side. Close enough for "+12 −3", and cheap on large files.
export function lineDelta(before: string | null, after: string | null): { added: number; removed: number } {
  const split = (t: string | null) => (t ? t.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : []);
  const left = new Map<string, number>();
  for (const l of split(before)) left.set(l, (left.get(l) ?? 0) + 1);
  let added = 0;
  for (const l of split(after)) {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of left.values()) removed += n;
  return { added, removed };
}

// The open file and selection as the agent sees them.
export function renderEditor(ctx: EditorContext): string {
  const lines = [`Open file: ${ctx.path}${ctx.language ? ` (${ctx.language})` : ""}`];
  if (ctx.selection) {
    let text = ctx.selection.text;
    let cut = false;
    const rows = text.split(/\r?\n/);
    if (rows.length > MAX_SELECTION_LINES) {
      text = rows.slice(0, MAX_SELECTION_LINES).join("\n");
      cut = true;
    }
    if (text.length > MAX_SELECTION_CHARS) {
      text = text.slice(0, MAX_SELECTION_CHARS);
      cut = true;
    }
    lines.push(`Selected: lines ${ctx.selection.startLine}–${ctx.selection.endLine}${cut ? " (cut short; read the file for the rest)" : ""}`, text);
  }
  return lines.join("\n");
}

const base = (p: string) => p.split("/").pop() || p;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const historyKey = (root: string) => `${HISTORY_KEY}:${root}`;

// The first message, on one line, as the chat's name in the history.
export function chatTitle(text: string): string {
  return cut(text.replace(/\s+/g, " ").trim(), MAX_TITLE_CHARS) || "Chat";
}

function isStoredChat(v: unknown): v is StoredChat {
  const c = v as StoredChat | null;
  return Boolean(c) && typeof c === "object" && typeof c!.id === "string" && typeof c!.title === "string" && typeof c!.updated === "number" && Array.isArray(c!.messages) && Array.isArray(c!.turns);
}

// Newest first, at most MAX_CHATS, and small enough to keep (the newest always stays).
function fit(chats: StoredChat[]): StoredChat[] {
  const out = [...chats].sort((a, b) => b.updated - a.updated).slice(0, MAX_CHATS);
  const sizes = out.map((c) => JSON.stringify(c).length);
  let total = sizes.reduce((a, b) => a + b, 0);
  while (out.length > 1 && total > MAX_HISTORY_CHARS) {
    out.pop();
    total -= sizes.pop()!;
  }
  return out;
}

// A kept chat, ready to show and continue. A reply that was still running when
// VS Code closed is shown as stopped.
function revive(c: StoredChat): { messages: MessageView[]; turns: Turn[] } {
  const messages: MessageView[] = [];
  const turns: Turn[] = [];
  const kept = new Map(c.turns.map((t) => [t.agentId, t]));
  let asked = "";
  for (const m of c.messages) {
    if (!m || typeof m !== "object" || typeof m.id !== "string") continue;
    if (m.role === "user") {
      asked = String(m.text ?? "");
      messages.push({ id: m.id, role: "user", text: asked, context: m.context ?? null });
    } else if (m.role === "agent") {
      const cutOff = m.status === "working";
      messages.push({
        ...m,
        status: cutOff ? "stopped" : m.status,
        steps: Array.isArray(m.steps) ? m.steps : [],
        reply: String(m.reply ?? ""),
        changes: Array.isArray(m.changes) ? m.changes : [],
        rejected: Array.isArray(m.rejected) ? m.rejected : [],
        notice: cutOff ? "Stopped: VS Code was closed before this reply finished." : String(m.notice ?? ""),
        error: String(m.error ?? ""),
        retry: "",
      });
      const t = kept.get(m.id);
      turns.push({
        agentId: m.id,
        message: String(t?.message ?? asked),
        reply: String(t?.reply ?? m.reply ?? "").slice(0, MAX_TURN_REPLY_CHARS),
        notes: String(t?.notes ?? ""),
      });
    }
  }
  return { messages, turns };
}

export class ChatSession {
  private messages: MessageView[] = [];
  // The finished turns, for the conversation sent with each step.
  private turns: Turn[] = [];
  // The chat on screen, once it has a message: where it is kept in the history.
  private chat: { id: string; root: string; created: number } | null = null;
  private showingHistory = false;
  // What each reply changed, by file: the last MAX_KEPT_REPLIES replies in any
  // chat of this window, so a reopened chat can still be reviewed and undone.
  private records = new Map<string, Map<string, ChangeRecord>>();
  private pending: { id: string; change: PendingChange; resolve: (ok: boolean) => void } | null = null;
  private abort: AbortController | null = null;
  private status: ChatStatus | null = null;
  private error = "";
  private prefs: Prefs;
  private seq = 0;

  constructor(
    private readonly host: ChatHost,
    private readonly emit: (m: ToView) => void
  ) {
    this.prefs = { ...DEFAULT_PREFS, ...host.load<Partial<Prefs>>(PREFS_KEY, {}) };
  }

  get running(): boolean {
    return this.abort !== null;
  }

  // Unique across windows and restarts too, since chats are kept.
  private id(prefix: string): string {
    return `${prefix}${Date.now().toString(36)}${(++this.seq).toString(36)}`;
  }

  state(): ChatState {
    const folder = this.host.folder();
    const ctx = this.host.editor();
    const p = this.pending;
    return {
      type: "state",
      signedIn: this.status ? this.status.signedIn : null,
      folder: folder ? folder.name : null,
      projects: this.status?.projects ?? [],
      projectId: this.status?.projectId ?? "",
      chatId: this.chat?.id ?? "",
      messages: this.messages.map((m) =>
        m.role === "agent" && m.changes.length ? { ...m, changes: m.changes.map((c) => ({ ...c, live: Boolean(this.record(m.id, c.path)) })) } : m
      ),
      history: this.showingHistory ? this.historyItems() : null,
      running: this.running,
      pending: p ? { id: p.id, path: p.change.path, kind: p.change.kind, why: p.change.why, dirty: p.change.dirty, ...lineDelta(p.change.kind === "create" ? null : p.change.before, p.change.after) } : null,
      autoApply: this.prefs.autoApply,
      includeEditor: this.prefs.includeEditor,
      editor: ctx ? { label: base(ctx.path), detail: ctx.selection ? `lines ${ctx.selection.startLine}–${ctx.selection.endLine}` : "" } : null,
      error: this.error,
    };
  }

  send(): void {
    // A copy: the view must not see later changes to these objects before the next state.
    this.emit(JSON.parse(JSON.stringify(this.state())) as ChatState);
  }

  // ── signing in, the project ─────────────────────────────────────────────────

  private async loadStatus(): Promise<void> {
    try {
      this.status = await this.host.status();
    } catch (e) {
      this.status = this.status ?? { signedIn: true, projects: [], projectId: "" };
      this.error = `Couldn't load your ServiceDesk4u projects: ${errorText(e)}`;
    }
  }

  // Signing in or out, or switching the server.
  async authChanged(): Promise<void> {
    this.status = null;
    this.error = "";
    await this.loadStatus();
    this.send();
  }

  // ── the conversation ────────────────────────────────────────────────────────

  private agentMessage(id: string): AgentMessage | undefined {
    return this.messages.find((x): x is AgentMessage => x.id === id && x.role === "agent");
  }

  // From the replies' change lists, so a reopened chat tells the agent too.
  private conversation(): ChatTurnSummary[] {
    return this.turns.slice(-MAX_TURNS_SENT).map((t) => ({
      message: t.message,
      reply: t.reply,
      changed: (this.agentMessage(t.agentId)?.changes ?? []).slice(0, MAX_CHANGED_SENT).map((c) => (c.undone ? `${c.path} (undone by the developer)` : c.path)),
      notes: t.notes,
    }));
  }

  private changeViews(agentId: string): ChangeView[] {
    return [...(this.records.get(agentId)?.values() ?? [])].map((r) => ({
      path: r.path,
      kind: r.kind,
      ...lineDelta(r.before, r.after),
      auto: r.auto,
      undone: r.undone,
      live: true,
    }));
  }

  private onEvent(agent: AgentMessage, e: ChatEvent): void {
    switch (e.type) {
      case "step":
        agent.steps.push({ n: e.n, action: e.action, target: e.target, thought: e.thought });
        agent.stepsUsed = e.n;
        agent.retry = "";
        break;
      case "change": {
        const files = this.records.get(agent.id)!;
        const earlier = files.get(e.change.path);
        files.set(e.change.path, { ...e.change, auto: e.auto && (earlier?.auto ?? true), undone: false });
        agent.changes = this.changeViews(agent.id);
        agent.rejected = agent.rejected.filter((p) => p !== e.change.path);
        // Kept now, so the history lists it even if VS Code closes mid-turn.
        this.saveChat();
        break;
      }
      case "rejected":
        if (!agent.rejected.includes(e.path)) agent.rejected.push(e.path);
        break;
      case "retry":
        agent.retry = `The AI provider didn't answer (${e.message}). Trying again in ${e.waitSeconds}s (${e.attempt} of ${e.of})…`;
        break;
    }
    this.send();
  }

  private async sendMessage(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text || this.running) return;
    this.error = "";
    if (text.length > MAX_MESSAGE_CHARS) {
      this.error = `Keep a message under ${MAX_MESSAGE_CHARS.toLocaleString("en")} characters. Point to files instead of pasting them: the agent reads them itself.`;
      return this.send();
    }
    const folder = this.host.folder();
    if (!folder) {
      this.error = "Open a folder first: the AI chat works on the code in it.";
      return this.send();
    }
    if (!this.status?.signedIn) await this.loadStatus();
    if (!this.status?.signedIn) {
      this.error = "Sign in to ServiceDesk4u to use the AI chat.";
      return this.send();
    }
    const projectId = this.status.projectId;
    if (!projectId) {
      this.error = "You aren't in a ServiceDesk4u project yet. The AI chat runs for one of your projects (its AI key and usage).";
      return this.send();
    }

    const ctx = this.prefs.includeEditor ? this.host.editor() : null;
    this.chat = this.chat ?? { id: this.id("chat"), root: folder.path, created: Date.now() };
    this.showingHistory = false;
    const agent: AgentMessage = { id: this.id("a"), role: "agent", status: "working", steps: [], reply: "", changes: [], rejected: [], notice: "", error: "", retry: "", stepsUsed: 0, credits: 0 };
    this.messages.push({ id: this.id("u"), role: "user", text, context: ctx ? `${base(ctx.path)}${ctx.selection ? ` (lines ${ctx.selection.startLine}–${ctx.selection.endLine})` : ""}` : null }, agent);
    this.records.set(agent.id, new Map());
    for (const id of this.records.keys()) {
      if (this.records.size <= MAX_KEPT_REPLIES) break;
      this.records.delete(id);
    }
    const abort = new AbortController();
    this.abort = abort;
    this.send();
    this.saveChat();

    let reply = "";
    let notes = "";
    try {
      const result = await this.host.runTurn({
        projectId,
        root: folder.path,
        message: text,
        editor: ctx ? renderEditor(ctx) : "",
        conversation: this.conversation(),
        maxSteps: this.host.maxSteps(),
        autoApply: () => this.prefs.autoApply,
        approve: (change) => this.ask(change),
        signal: abort.signal,
        onEvent: (e) => this.onEvent(agent, e),
      });
      reply = result.reply;
      notes = result.notes;
      agent.reply = result.reply;
      agent.stepsUsed = result.steps;
      agent.credits = result.creditsCharged;
      if (result.cancelled) {
        agent.status = "stopped";
        agent.notice = "Stopped.";
      } else if (result.reply) {
        agent.status = "done";
        if (result.stoppedBecause) agent.notice = result.stoppedBecause;
      } else {
        agent.status = "error";
        agent.error = result.stoppedBecause ?? "The agent didn't reply.";
      }
    } catch (e) {
      agent.status = abort.signal.aborted ? "stopped" : "error";
      if (agent.status === "error") agent.error = errorText(e);
      else agent.notice = "Stopped.";
    } finally {
      this.abort = null;
      agent.retry = "";
      if (this.pending) {
        this.pending.resolve(false);
        this.pending = null;
      }
      this.turns.push({ agentId: agent.id, message: text, reply: reply.slice(0, MAX_TURN_REPLY_CHARS), notes });
      this.saveChat();
      this.send();
    }
  }

  private ask(change: PendingChange): Promise<boolean> {
    return new Promise((resolve) => {
      this.pending = { id: this.id("c"), change, resolve };
      void this.showPending();
      this.send();
    });
  }

  private async showPending(): Promise<void> {
    const p = this.pending;
    if (!p) return;
    await this.host
      .showDiff(p.change.path, p.change.kind === "create" ? null : p.change.before, p.change.after, `${p.change.path} (proposed by the AI chat)`)
      .catch(() => undefined);
  }

  private decide(id: string, ok: boolean): void {
    const p = this.pending;
    if (!p || p.id !== id) return;
    this.pending = null;
    p.resolve(ok);
    this.send();
  }

  private stop(): void {
    if (!this.abort) return;
    this.abort.abort();
    if (this.pending) {
      this.pending.resolve(false);
      this.pending = null;
    }
    this.send();
  }

  // ── reviewing and undoing ───────────────────────────────────────────────────

  private record(messageId: string, path: string): ChangeRecord | undefined {
    return this.records.get(messageId)?.get(path);
  }

  private async review(messageId: string, path: string): Promise<void> {
    const r = this.record(messageId, path);
    if (!r) return;
    await this.host.showDiff(path, r.before, r.after, `${path} (changed by the AI chat)`).catch((e) => {
      this.error = `Couldn't show the change to ${path}: ${errorText(e)}`;
      this.send();
    });
  }

  private async restore(r: ChangeRecord): Promise<void> {
    if (r.before === null) await this.host.deleteFile(r.path);
    else await this.host.writeFile(r.path, r.before);
    r.undone = true;
  }

  private refreshChanges(messageId: string): void {
    const m = this.agentMessage(messageId);
    if (m && this.records.has(messageId)) m.changes = this.changeViews(messageId);
  }

  private async undo(messageId: string, paths: string[]): Promise<void> {
    if (this.running) return;
    const targets = paths.map((p) => this.record(messageId, p)).filter((r): r is ChangeRecord => Boolean(r && !r.undone));
    if (!targets.length) return;
    this.error = "";
    // Files changed since this reply changed them: undoing loses those later changes.
    const since: string[] = [];
    for (const r of targets) if ((await this.host.readFile(r.path).catch(() => null)) !== r.after) since.push(r.path);
    if (since.length) {
      const what = since.length === 1 ? `${since[0]} has changed` : `${since.length} of these files have changed (${since.join(", ")})`;
      const ok = await this.host.confirm(`${what} since the AI chat changed ${since.length === 1 ? "it" : "them"}. Undo anyway? The later changes will be lost.`, "Undo anyway");
      if (!ok) return;
    }
    const failed: string[] = [];
    for (const r of targets) {
      try {
        await this.restore(r);
      } catch (e) {
        failed.push(`${r.path}: ${errorText(e)}`);
      }
    }
    if (failed.length) this.error = `Couldn't undo ${failed.join("; ")}`;
    this.refreshChanges(messageId);
    this.saveChat();
    this.send();
  }

  // ── the history ─────────────────────────────────────────────────────────────

  private loadHistory(root: string): StoredChat[] {
    const v = this.host.load<unknown>(historyKey(root), []);
    return Array.isArray(v) ? v.filter(isStoredChat) : [];
  }

  private saveHistory(root: string, chats: StoredChat[]): void {
    this.host.save(historyKey(root), chats.length ? chats : undefined).catch(() => undefined);
  }

  // Keeps the chat on screen, newest first. Reading and writing the list happen
  // together, so saves made close together don't lose each other.
  private saveChat(): void {
    const c = this.chat;
    const first = this.messages.find((m) => m.role === "user");
    if (!c || !first || first.role !== "user") return;
    const chat: StoredChat = copy({
      id: c.id,
      title: chatTitle(first.text),
      created: c.created,
      updated: Date.now(),
      root: c.root,
      messages: this.messages.map((m) =>
        m.role === "agent" ? { ...m, retry: "", steps: m.steps.map((s) => ({ ...s, thought: cut(s.thought, MAX_STORED_THOUGHT), target: cut(s.target, MAX_STORED_THOUGHT) })) } : m
      ),
      turns: this.turns,
    });
    this.saveHistory(c.root, fit([chat, ...this.loadHistory(c.root).filter((x) => x.id !== c.id)]));
  }

  private historyItems(): HistoryItem[] {
    const folder = this.host.folder();
    if (!folder) return [];
    return this.loadHistory(folder.path)
      .sort((a, b) => b.updated - a.updated)
      .map((c) => ({
        id: c.id,
        title: c.title,
        updated: c.updated,
        messages: c.messages.filter((m) => m?.role === "user").length,
        files: new Set(c.messages.flatMap((m) => (m?.role === "agent" && Array.isArray(m.changes) ? m.changes.filter((x) => !x.undone).map((x) => x.path) : []))).size,
        current: c.id === this.chat?.id,
      }));
  }

  private clear(): void {
    this.chat = null;
    this.messages = [];
    this.turns = [];
    this.error = "";
  }

  private openChat(id: string): void {
    if (id === this.chat?.id) {
      this.showingHistory = false;
      return this.send();
    }
    const folder = this.host.folder();
    if (this.running || !folder) return;
    const found = this.loadHistory(folder.path).find((c) => c.id === id);
    if (!found) return this.send();
    const c = copy(found);
    const { messages, turns } = revive(c);
    this.clear();
    this.chat = { id: c.id, root: c.root || folder.path, created: typeof c.created === "number" ? c.created : c.updated };
    this.messages = messages;
    this.turns = turns;
    this.showingHistory = false;
    this.send();
  }

  // Forgets the chats' kept changes too: with the chat gone they can't be undone.
  private forget(chats: StoredChat[]): void {
    for (const c of chats) for (const m of c.messages) if (m && typeof m.id === "string") this.records.delete(m.id);
  }

  private deleteChat(id: string): void {
    const folder = this.host.folder();
    if (!folder) return;
    if (id === this.chat?.id) {
      if (this.running) return;
      this.clear();
    }
    const chats = this.loadHistory(folder.path);
    this.forget(chats.filter((c) => c.id === id));
    this.saveHistory(folder.path, chats.filter((c) => c.id !== id));
    this.send();
  }

  private async deleteAllChats(): Promise<void> {
    const folder = this.host.folder();
    if (!folder || this.running) return;
    const count = this.loadHistory(folder.path).length;
    if (!count) return;
    const ok = await this.host.confirm(
      `Delete ${count === 1 ? "the 1 chat" : `all ${count} chats`} for ${folder.name}? This can't be undone. The changes they made stay in your files.`,
      "Delete all"
    );
    if (!ok || this.running) return;
    this.forget(this.loadHistory(folder.path));
    if (this.chat?.root === folder.path) this.clear();
    this.saveHistory(folder.path, []);
    this.send();
  }

  private newChat(): void {
    if (this.running) return;
    this.clear();
    this.showingHistory = false;
    this.send();
  }

  private async savePrefs(): Promise<void> {
    await this.host.save(PREFS_KEY, this.prefs);
  }

  // ── messages from the view ──────────────────────────────────────────────────

  async handle(m: FromView): Promise<void> {
    switch (m.type) {
      case "ready":
        this.send();
        if (!this.status) {
          await this.loadStatus();
          this.send();
        }
        return;
      case "send":
        await this.sendMessage(m.text);
        return;
      case "stop":
        this.stop();
        return;
      case "approve":
        this.decide(m.id, true);
        return;
      case "approveAll":
        if (this.pending?.id !== m.id) return;
        this.prefs = { ...this.prefs, autoApply: true };
        await this.savePrefs();
        this.decide(m.id, true);
        return;
      case "reject":
        this.decide(m.id, false);
        return;
      case "showPending":
        await this.showPending();
        return;
      case "review":
        await this.review(m.messageId, m.path);
        return;
      case "undo":
        await this.undo(m.messageId, [m.path]);
        return;
      case "undoAll":
        await this.undo(m.messageId, [...(this.records.get(m.messageId)?.keys() ?? [])]);
        return;
      case "openFile":
        await this.host.openFile(m.path, m.line).catch(() => undefined);
        return;
      case "newChat":
        this.newChat();
        return;
      case "history":
        this.showingHistory = Boolean(m.open);
        this.send();
        return;
      case "openChat":
        this.openChat(m.id);
        return;
      case "deleteChat":
        this.deleteChat(m.id);
        return;
      case "deleteAllChats":
        await this.deleteAllChats();
        return;
      case "setAutoApply":
        this.prefs = { ...this.prefs, autoApply: Boolean(m.on) };
        await this.savePrefs();
        this.send();
        return;
      case "setIncludeEditor":
        this.prefs = { ...this.prefs, includeEditor: Boolean(m.on) };
        await this.savePrefs();
        this.send();
        return;
      case "project":
        if (this.running || !this.status?.projects.some((p) => p.id === m.projectId)) return;
        this.host.setProject(m.projectId);
        this.status = { ...this.status, projectId: m.projectId };
        this.send();
        return;
      case "signIn":
        await this.host.signIn();
        await this.loadStatus();
        this.send();
        return;
    }
  }

  // From the editor commands.
  async newChatCommand(): Promise<void> {
    this.newChat();
  }

  toggleHistoryCommand(): void {
    this.showingHistory = !this.showingHistory;
    this.send();
  }

  stopCommand(): void {
    this.stop();
  }
}
