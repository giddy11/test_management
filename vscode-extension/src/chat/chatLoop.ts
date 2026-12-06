// src/chat/chatLoop.ts
// One turn of the AI chat: ask ServiceDesk4u for the next step, carry it out on
// this machine, repeat until the agent replies.
//
//   list_dir / read_file / grep  read-only, through RepoTools (no secrets,
//                                nothing outside the folder)
//   write_file / edit_file       checked here (assertChangeable: inside the
//                                folder, never a secret, .git, a dependency or
//                                build folder; never a lock file or a file
//                                with unsaved edits in the editor), then
//                                approved by the developer, or written straight
//                                away when they chose that, and always listed
//                                for them to review and undo
//   reply                        the answer; ends the turn
//
// It runs no commands and no tests.
//
// No VS Code imports, so it can be tested with fakes for the API and the
// developer's approval.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isLockFile, RepoTools, ToolError } from "../agent/tools";
import { applyEdits, assertChangeable, SafetyError, type FileEdit } from "../bugs/safety";
import { gitDirty } from "../bugs/bugLoop";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import type { ChatAgentHistoryEntry, ChatAgentStepReply, ChatTurnSummary, ServiceDesk4uClient } from "../api/servicedesk4uClient";

const KEEP_FULL_OUTPUTS = 6;
const MAX_OUTPUT_CHARS = 12_000;
const MAX_REQUEST_CHARS = 850_000;
const STEP_RETRY_DELAYS_MS = [4_000, 12_000, 30_000];
// The agent's notes kept for later turns.
const MAX_NOTES = 6;
const MAX_NOTES_CHARS = 3_000;

// A change waiting for the developer.
export interface PendingChange {
  path: string;
  kind: "create" | "edit";
  before: string; // "" for a new file
  after: string;
  // The file has uncommitted changes (true), none (false), or git can't tell (null).
  dirty: boolean | null;
  why: string; // the agent's thought for this step
}

// What a turn did to one file: as it was before the turn's first change
// (null: the turn created it) and after its last.
export interface FileChangeRecord {
  path: string;
  kind: "create" | "edit";
  before: string | null;
  after: string;
}

export type ChatEvent =
  | { type: "step"; n: number; maxSteps: number; action: string; target: string; thought: string }
  | { type: "change"; change: FileChangeRecord; auto: boolean }
  | { type: "rejected"; path: string }
  | { type: "retry"; attempt: number; of: number; waitSeconds: number; message: string };

export interface ChatTurnOptions {
  client: Pick<ServiceDesk4uClient, "chatAgentStep">;
  root: string;
  projectId: string;
  message: string;
  editor: string; // the open file and selection, as text ("" when not included)
  conversation: ChatTurnSummary[];
  maxSteps: number;
  // Read at every change: the developer can switch it while the turn runs.
  autoApply: () => boolean;
  // Shows the change to the developer; true only if they approve it.
  approve: (change: PendingChange) => Promise<boolean>;
  // The file is open in the editor with unsaved edits: writing it would clash.
  isUnsaved?: (rel: string) => boolean;
  isDirty?: (root: string, rel: string) => Promise<boolean | null>;
  signal?: AbortSignal;
  onEvent?: (e: ChatEvent) => void;
}

export interface ChatTurnResult {
  reply: string; // "" when the turn ended without one
  changes: FileChangeRecord[]; // what was written, one per file
  rejected: string[]; // files whose change the developer rejected
  notes: string; // the agent's last notes, for later turns
  steps: number;
  creditsCharged: number;
  filesRead: string[];
  cancelled: boolean;
  stoppedBecause?: string;
  durationMs: number;
}

const cap = (text: string) =>
  text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… output cut at ${MAX_OUTPUT_CHARS} characters — read a smaller range.` : text;

const compact = (history: ChatAgentHistoryEntry[], keep: number) =>
  history.map((h, i) => (i < history.length - keep ? { ...h, observation: "" } : h));

function isTransient(e: unknown): boolean {
  if (!(e instanceof ServiceDesk4uApiError) || e.message === "Cancelled") return false;
  if (e.reason) return e.reason === "unreachable" || e.reason === "busy" || e.reason === "bad_output";
  return e.statusCode === 0 || e.statusCode === 503 || e.statusCode === 504;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

function targetOf(step: ChatAgentStepReply["step"]): string {
  if (step.action === "grep") return `/${step.pattern}/ in ${step.path || "."}`;
  if (step.action === "read_file") return `${step.path}:${step.startLine}`;
  if (step.action === "reply") return "";
  return step.path || ".";
}

const readText = (abs: string) => fs.readFile(abs, "utf8").then((t) => t, () => null);

export async function runChatTurn(opts: ChatTurnOptions): Promise<ChatTurnResult> {
  const started = Date.now();
  const maxSteps = Math.min(60, Math.max(5, opts.maxSteps));
  const tools = await RepoTools.open(opts.root);
  const root = tools.root;
  const tree = await tools.overview();
  const isDirty = opts.isDirty ?? gitDirty;

  const history: ChatAgentHistoryEntry[] = [];
  const changes = new Map<string, FileChangeRecord>();
  const rejected = new Set<string>();
  const notes: string[] = [];
  let reply = "";
  let creditsCharged = 0;
  let steps = 0;
  let cancelled = false;
  let stoppedBecause: string | undefined;
  const aborted = () => Boolean(opts.signal?.aborted);

  turn: for (let n = 1; n <= maxSteps; n++) {
    if (aborted()) break;
    const bodyFor = (k: number) => ({
      projectId: opts.projectId,
      repository: { name: path.basename(root), tree },
      message: opts.message,
      editor: opts.editor,
      conversation: opts.conversation,
      history: compact(history, k),
      autoApply: opts.autoApply(),
      maxSteps,
    });
    let keep = KEEP_FULL_OUTPUTS;
    let body = bodyFor(keep);
    while (JSON.stringify(body).length > MAX_REQUEST_CHARS && keep > 0) body = bodyFor(--keep);

    let next: ChatAgentStepReply | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        next = await opts.client.chatAgentStep(body, opts.signal);
        break;
      } catch (e) {
        if (aborted()) break turn;
        if (!isTransient(e) || attempt >= STEP_RETRY_DELAYS_MS.length) {
          stoppedBecause = e instanceof Error ? e.message : String(e);
          break turn;
        }
        const wait = STEP_RETRY_DELAYS_MS[attempt];
        opts.onEvent?.({ type: "retry", attempt: attempt + 1, of: STEP_RETRY_DELAYS_MS.length, waitSeconds: wait / 1000, message: e instanceof Error ? e.message : String(e) });
        await sleep(wait, opts.signal);
        if (aborted()) break turn;
      }
    }
    if (!next) break;
    steps = n;
    const { step } = next;
    creditsCharged += next.creditsCharged;
    if (step.note.trim()) notes.push(step.note.trim());
    opts.onEvent?.({ type: "step", n, maxSteps, action: step.action, target: targetOf(step), thought: step.thought });

    let observation = "";
    try {
      switch (step.action) {
        case "list_dir":
          observation = await tools.listDir(step.path);
          break;
        case "read_file":
          observation = await tools.readFile(step.path, step.startLine);
          break;
        case "grep":
          observation = await tools.grep(step.path, step.pattern);
          break;
        case "write_file":
        case "edit_file":
          observation = await proposeChange(step, next.part);
          break;
        case "reply":
          if (next.part?.ok) {
            reply = (next.part.data as { text: string }).text;
            break turn;
          }
          observation = `Reply refused — fix and send it again:\n${(next.part?.problems ?? ["the reply is empty"]).join("\n")}`;
          break;
      }
    } catch (e) {
      if (e instanceof ToolError || e instanceof SafetyError) observation = `Error: ${e.message}`;
      else throw e;
    }
    if (aborted()) break;

    history.push({
      action: step.action,
      path: step.path,
      pattern: step.pattern,
      startLine: step.startLine,
      thought: step.thought,
      note: step.note,
      observation: cap(observation),
    });
  }

  if (aborted()) {
    cancelled = true;
    stoppedBecause = "Stopped.";
  } else if (!reply && !stoppedBecause) {
    stoppedBecause = `Ran out of steps (${maxSteps}) before replying.`;
  }
  const keptNotes = notes.slice(-MAX_NOTES).join("\n");
  return {
    reply,
    changes: [...changes.values()],
    rejected: [...rejected],
    notes: keptNotes.length > MAX_NOTES_CHARS ? keptNotes.slice(-MAX_NOTES_CHARS) : keptNotes,
    steps,
    creditsCharged,
    filesRead: [...tools.filesSent].sort(),
    cancelled,
    stoppedBecause,
    durationMs: Date.now() - started,
  };

  // A write_file / edit_file step: refused, or approved (or applied straight
  // away) and written. Returns what the agent is told.
  async function proposeChange(step: ChatAgentStepReply["step"], part: ChatAgentStepReply["part"]): Promise<string> {
    if (part && !part.ok) return `Refused:\n${part.problems.join("\n")}`;
    const target = await assertChangeable(root, step.path);
    const name = path.basename(target.rel);
    if (isLockFile(name)) return `Refused: ${target.rel} is a lock file. Change package.json (or the manifest) instead, and tell the developer to run the install.`;
    if (opts.isUnsaved?.(target.rel)) {
      return `Refused: ${target.rel} has unsaved changes in the developer's editor. Don't change it now: tell them to save or revert it, then ask again.`;
    }
    const current = await readText(target.abs);
    if (current !== null && current.includes("\0")) return `Refused: ${target.rel} is a binary file.`;
    let after: string;
    let kind: "create" | "edit";
    if (step.action === "write_file") {
      if (current !== null) return `Refused: ${target.rel} already exists. Read it, then use edit_file to change it.`;
      if (!step.payload) return "Refused: the new file's content is empty.";
      after = step.payload;
      kind = "create";
    } else {
      if (current === null) return `Refused: ${target.rel} doesn't exist. Use write_file to create it.`;
      let edits: FileEdit[];
      try {
        edits = (JSON.parse(step.payload) as { edits: FileEdit[] }).edits;
        if (!Array.isArray(edits) || !edits.length) throw new Error();
      } catch {
        return 'Refused: payload must be {"edits":[{"find":"…","replace":"…"}]}.';
      }
      const applied = applyEdits(current, edits);
      if (!applied.ok) return `Refused:\n${applied.problems.join("\n")}`;
      after = applied.text;
      kind = "edit";
    }

    const auto = opts.autoApply();
    let approved = auto;
    if (!auto) {
      const dirty = current === null ? false : await isDirty(root, target.rel);
      approved = aborted() ? false : await opts.approve({ path: target.rel, kind, before: current ?? "", after, dirty, why: step.thought });
    }
    if (aborted()) return "Stopped by the developer.";
    if (!approved) {
      rejected.add(target.rel);
      opts.onEvent?.({ type: "rejected", path: target.rel });
      return `The developer rejected this change to ${target.rel}. Don't send it again: ask what they'd prefer, or take another approach.`;
    }
    // Re-read: never write over something that changed while the developer was deciding.
    const now = await readText(target.abs);
    if (now !== current) return `Not applied: ${target.rel} changed on disk in the meantime. Read it again.`;
    if (opts.isUnsaved?.(target.rel)) return `Not applied: ${target.rel} now has unsaved changes in the editor. Tell the developer to save or revert it.`;
    await fs.mkdir(path.dirname(target.abs), { recursive: true });
    await fs.writeFile(target.abs, after, "utf8");

    const earlier = changes.get(target.rel);
    const record: FileChangeRecord = earlier
      ? { ...earlier, after }
      : { path: target.rel, kind: current === null ? "create" : "edit", before: current, after };
    changes.set(target.rel, record);
    rejected.delete(target.rel);
    opts.onEvent?.({ type: "change", change: record, auto });
    const what = kind === "create" ? "created" : "updated";
    return auto
      ? `Applied: ${target.rel} was ${what}. The developer reviews it after this turn and can undo it.`
      : `The developer approved the change: ${target.rel} was ${what}.`;
  }
}
