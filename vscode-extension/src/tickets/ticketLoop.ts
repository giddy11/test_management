// src/tickets/ticketLoop.ts
// Runs the ticket agent on one customer ticket: ask ServiceDesk4u for the
// next step, carry it out on this machine (read-only: list_dir / read_file /
// grep through RepoTools — no secrets, nothing outside the folder), repeat
// until the agent reports what the ticket really is.
//
// Before the diagnosis is kept, what it claims is checked against the folder
// and the project: evidence in files that aren't there, and bug or feature
// request codes the project doesn't have, are left out with a warning.
//
// No VS Code imports, so it can be tested with a fake API.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RepoTools, ToolError } from "../agent/tools";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import type {
  KnownTicket,
  ServiceDesk4uClient,
  TicketAgentHistoryEntry,
  TicketAgentStepReply,
  TicketItem,
  TicketReport,
} from "../api/servicedesk4uClient";

const KEEP_FULL_OUTPUTS = 6;
const MAX_OUTPUT_CHARS = 12_000;
const MAX_REQUEST_CHARS = 850_000;
const STEP_RETRY_DELAYS_MS = [4_000, 12_000, 30_000];

export type TicketAgentEvent =
  | { type: "start"; repository: string }
  | { type: "step"; n: number; maxSteps: number; action: string; target: string; thought: string }
  | { type: "retry"; attempt: number; of: number; waitSeconds: number; message: string }
  | { type: "done"; diagnosis: string | null };

export interface TicketAgentOptions {
  client: Pick<ServiceDesk4uClient, "ticketAgentStep">;
  root: string;
  ticket: TicketItem;
  maxSteps: number;
  previousReport?: string;
  instructions?: string;
  signal?: AbortSignal;
  onEvent?: (e: TicketAgentEvent) => void;
}

// A bug or feature request the agent matched, once it's known to be real.
export interface MatchedTicket extends KnownTicket {
  why: string;
}

export interface TicketRunResult {
  report: TicketReport | null;
  matched: MatchedTicket[];
  warnings: string[];
  steps: number;
  creditsCharged: number;
  filesRead: string[];
  durationMs: number;
  stoppedBecause?: string;
}

const cap = (text: string) =>
  text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… output cut at ${MAX_OUTPUT_CHARS} characters.` : text;

const compact = (history: TicketAgentHistoryEntry[], keep: number) =>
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

function targetOf(step: TicketAgentStepReply["step"]): string {
  switch (step.action) {
    case "grep":
      return `/${step.pattern}/ in ${step.path || "."}`;
    case "read_file":
      return `${step.path}:${step.startLine}`;
    case "view_attachment":
      return `attachment ${step.path}`;
    default:
      return step.path || "";
  }
}

// Whether a repository-relative path is a file or folder inside the root.
async function exists(root: string, rel: string): Promise<boolean> {
  const clean = rel.replace(/\\/g, "/").replace(/:\d+$/, "").trim();
  if (!clean || path.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) return false;
  const abs = path.resolve(root, clean);
  const back = path.relative(root, abs);
  if (back.startsWith("..") || path.isAbsolute(back)) return false;
  return fs.stat(abs).then(
    () => true,
    () => false
  );
}

// Leaves out what the folder and the project don't back up.
export async function checkReport(
  root: string,
  report: TicketReport,
  known: KnownTicket[]
): Promise<{ report: TicketReport; matched: MatchedTicket[]; warnings: string[] }> {
  const warnings: string[] = [];
  const missing: string[] = [];
  const evidence = [];
  for (const e of report.evidence) {
    if (await exists(root, e.path)) evidence.push(e);
    else missing.push(e.path);
  }
  if (missing.length) {
    warnings.push(
      `Left out ${missing.length} piece${missing.length === 1 ? "" : "s"} of evidence in files that aren't in the repository: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}.`
    );
  }

  const byCode = new Map(known.map((k) => [k.referenceCode.toUpperCase(), k]));
  const matched: MatchedTicket[] = [];
  const unknown: string[] = [];
  for (const m of report.matches) {
    const k = byCode.get(m.code.toUpperCase());
    if (k) matched.push({ ...k, why: m.why });
    else unknown.push(m.code);
  }
  if (unknown.length) warnings.push(`Left out ticket${unknown.length === 1 ? "" : "s"} the project doesn't have: ${unknown.join(", ")}.`);

  // "It's a known ticket" with nothing left to point at isn't a next step.
  const nextStep = report.nextStep === "link_existing" && !matched.length ? (report.bugDraft ? "create_bug" : "reply") : report.nextStep;
  return {
    report: { ...report, evidence, matches: report.matches.filter((m) => byCode.has(m.code.toUpperCase())), nextStep },
    matched,
    warnings,
  };
}

export async function runTicketAgent(opts: TicketAgentOptions): Promise<TicketRunResult> {
  const started = Date.now();
  const maxSteps = Math.min(50, Math.max(5, opts.maxSteps));
  const tools = await RepoTools.open(opts.root);
  const root = tools.root;
  const tree = await tools.overview();
  opts.onEvent?.({ type: "start", repository: path.basename(root) });

  const history: TicketAgentHistoryEntry[] = [];
  let known: KnownTicket[] = [];
  let report: TicketReport | null = null;
  let creditsCharged = 0;
  let stoppedBecause: string | undefined;
  let steps = 0;
  const cancelled = () => new ServiceDesk4uApiError("Cancelled", 0);

  for (let n = 1; n <= maxSteps; n++) {
    if (opts.signal?.aborted) throw cancelled();
    let keep = KEEP_FULL_OUTPUTS;
    const bodyFor = (k: number) => ({
      feedbackId: opts.ticket.id,
      repository: { name: path.basename(root), tree },
      history: compact(history, k),
      previousReport: (opts.previousReport ?? "").slice(0, 20_000),
      instructions: opts.instructions?.trim() ?? "",
      maxSteps,
    });
    let body = bodyFor(keep);
    while (JSON.stringify(body).length > MAX_REQUEST_CHARS && keep > 0) body = bodyFor(--keep);

    let reply: TicketAgentStepReply | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        reply = await opts.client.ticketAgentStep(body, opts.signal);
        break;
      } catch (e) {
        if (opts.signal?.aborted) throw cancelled();
        if (!isTransient(e) || attempt >= STEP_RETRY_DELAYS_MS.length) {
          stoppedBecause = e instanceof Error ? e.message : String(e);
          break;
        }
        const wait = STEP_RETRY_DELAYS_MS[attempt];
        opts.onEvent?.({ type: "retry", attempt: attempt + 1, of: STEP_RETRY_DELAYS_MS.length, waitSeconds: wait / 1000, message: e instanceof Error ? e.message : String(e) });
        await sleep(wait, opts.signal);
        if (opts.signal?.aborted) throw cancelled();
      }
    }
    if (!reply) break;
    steps = n;
    if (reply.knownTickets) known = reply.knownTickets;
    const { step } = reply;
    creditsCharged += reply.creditsCharged;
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
        case "view_attachment":
          // Attachments live in ServiceDesk4u, not in this folder: the server
          // opens the file and shows it to the agent on the next request.
          observation = "";
          break;
        case "report":
          if (reply.part?.ok) report = reply.part.data as TicketReport;
          else observation = `Report refused — fix and send it again:\n${(reply.part?.problems ?? ["unknown problem"]).join("\n")}`;
          break;
        default:
          observation = `Error: "${String(step.action)}" isn't an action here. You can only read (list_dir, read_file, grep, view_attachment) and report.`;
      }
    } catch (e) {
      if (e instanceof ToolError) observation = `Error: ${e.message}`;
      else throw e;
    }
    if (report) break;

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

  const warnings: string[] = [];
  let matched: MatchedTicket[] = [];
  if (report) {
    const checked = await checkReport(root, report, known);
    report = checked.report;
    matched = checked.matched;
    warnings.push(...checked.warnings);
  }
  if (!report && !stoppedBecause) stoppedBecause = `Ran out of steps (${maxSteps}) before the diagnosis.`;
  if (stoppedBecause) warnings.unshift(`Stopped early: ${stoppedBecause}`);

  opts.onEvent?.({ type: "done", diagnosis: report?.diagnosis ?? null });
  return {
    report,
    matched,
    warnings,
    steps,
    creditsCharged,
    filesRead: [...tools.filesSent].sort(),
    durationMs: Date.now() - started,
    stoppedBecause,
  };
}

// What the customer is told once the bug behind their ticket is fixed (the
// developer can edit it before it goes).
export function fixedReply(ticket: Pick<TicketItem, "title">): string {
  const title = ticket.title.replace(/\s+/g, " ").trim().slice(0, 120);
  return `Thank you for reporting this. Good news: the problem you reported ("${title}") has been fixed. Please try again, and let us know if anything still isn't working.`;
}
