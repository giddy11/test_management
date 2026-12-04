// src/agent/loop.ts
// Runs the testing-guide agent: ask ServiceDesk4u for the next step, carry it out
// locally (read-only), repeat — until the agent finishes and the guide is
// saved to ServiceDesk4u as a draft.
//
// No VS Code imports: the extension shell and the CLI both drive this, and
// report progress through onEvent.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RepoTools, ToolError } from "./tools";
import type { AgentHistoryEntry, AgentStepReply, GuideDetail, ServiceDesk4uClient } from "../api/servicedesk4uClient";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";

// Outputs kept in full for the most recent steps; older ones are dropped
// (the agent's notes stay). Each output is also capped when recorded.
const KEEP_FULL_OUTPUTS = 6;
const MAX_OUTPUT_CHARS = 12_000;
// Stay well under the API's 1 MB JSON body limit.
const MAX_REQUEST_CHARS = 850_000;
// A save the API refuses goes back to the agent to fix, this many times.
const MAX_SAVE_ATTEMPTS = 3;
// A step the AI provider failed to answer (busy, down, timed out) is tried
// again this many times, waiting a little longer each time.
const STEP_RETRY_DELAYS_MS = [4_000, 12_000, 30_000];
// The existing guide sent with every step of a refresh.
const MAX_CURRENT_GUIDE_CHARS = 75_000;

export interface GuideAgentOptions {
  client: ServiceDesk4uClient;
  root: string; // the repository on disk
  projectId: string;
  request: string; // "Generate a testing guide for community contacts, from login to the end"
  maxSteps?: number; // default 40, at most 80
  clientName?: string; // e.g. "vscode-extension 0.1.0"
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
  // Update this guide for the code changes instead of writing a new one. The
  // agent rewrites only what changed; the result replaces the guide's content
  // (or, without the right to edit it, is saved as a new draft).
  // mode "extend": keep the guide and add coverage for what `request` asks
  // (changedFiles is then empty).
  refresh?: { guide: GuideDetail; changedFiles: string[]; mode?: "refresh" | "extend" };
}

export type AgentEvent =
  | { type: "start"; repository: string }
  | { type: "step"; n: number; maxSteps: number; action: string; target: string; thought: string; model: string }
  | { type: "part"; kind: "overview" | "section"; title: string; ok: boolean; problems?: string[] }
  | { type: "retry"; attempt: number; of: number; waitSeconds: number; message: string }
  | { type: "saving" }
  | { type: "save-refused"; problems: string[] }
  | { type: "done"; guideId: string; title: string; filesSent: string[]; steps: number; creditsCharged: number; updatedExisting?: boolean; sectionsWritten?: number; partial?: boolean; stoppedBecause?: string };

export interface GuideAgentResult {
  guideId: string;
  title: string;
  updatedExisting?: boolean; // a refresh/extend that replaced the guide's content
  // The run stopped early (the AI kept failing) and what was written so far
  // was saved; stoppedBecause says why.
  partial?: boolean;
  stoppedBecause?: string;
  sectionsWritten?: number; // sections the agent wrote or replaced in this run
  filesSent: string[];
  steps: number;
  creditsCharged: number;
}

interface Overview {
  title: string;
  feature?: string;
  [key: string]: unknown;
}

interface Section {
  id: string;
  title: string;
  checks: { id?: string; title: string }[];
  [key: string]: unknown;
}

function capOutput(text: string): string {
  return text.length > MAX_OUTPUT_CHARS
    ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… output cut at ${MAX_OUTPUT_CHARS} characters — read a smaller range.`
    : text;
}

// The history as sent: full outputs for the last few steps only.
function compact(history: AgentHistoryEntry[], keep: number): AgentHistoryEntry[] {
  return history.map((h, i) => (i < history.length - keep ? { ...h, observation: "" } : h));
}

function target(step: AgentStepReply["step"]): string {
  if (step.action === "grep") return `/${step.pattern}/ in ${step.path || "."}`;
  if (step.action === "read_file") return `${step.path}:${step.startLine}`;
  return step.path || "";
}

// Worth asking again: the provider was busy, unreachable or cut its answer
// off, or the network dropped. Not: a bad key, a retired model, no tokens left.
function isTransient(e: unknown): boolean {
  if (!(e instanceof ServiceDesk4uApiError)) return false;
  if (e.message === "Cancelled") return false;
  if (e.reason) return e.reason === "unreachable" || e.reason === "busy" || e.reason === "bad_output";
  return e.statusCode === 0 || e.statusCode === 503 || e.statusCode === 504;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
}

export async function runGuideAgent(opts: GuideAgentOptions): Promise<GuideAgentResult> {
  const maxSteps = Math.min(80, Math.max(5, opts.maxSteps ?? 40));
  const tools = await RepoTools.open(opts.root);
  const repoName = path.basename(tools.root);
  const tree = await tools.overview();
  opts.onEvent?.({ type: "start", repository: repoName });

  const history: AgentHistoryEntry[] = [];
  let overview: Overview | null = null;
  const sections: Section[] = [];
  let update: { mode: "refresh" | "extend"; changedFiles: string[]; currentGuide: string } | undefined;
  let sectionsWritten = 0;
  // Why the run ended early, when the AI kept failing.
  let stopped: unknown;
  if (opts.refresh) {
    // Start from the guide as it is; the agent replaces what changed.
    const g = opts.refresh.guide;
    const { sections: existing, ...frame } = g.content;
    overview = { title: g.title, ...(g.feature ? { feature: g.feature } : {}), ...frame };
    sections.push(...(existing as Section[]));
    const mode = opts.refresh.mode ?? "refresh";
    update = { mode, changedFiles: opts.refresh.changedFiles.slice(0, 500), currentGuide: currentGuideText(g, mode) };
  }
  let creditsCharged = 0;
  let saveAttempts = 0;
  let model = "";

  const outline = () => ({
    overviewWritten: Boolean(overview),
    sections: sections.map((s) => ({ id: s.id, title: s.title, checks: s.checks.map((c) => c.title) })),
  });

  for (let n = 1; n <= maxSteps; n++) {
    if (opts.signal?.aborted) throw new ServiceDesk4uApiError("Cancelled", 0);

    // Drop more old outputs if the request would be too large.
    let keep = KEEP_FULL_OUTPUTS;
    let body = { projectId: opts.projectId, request: opts.request, repository: { name: repoName, tree }, history: compact(history, keep), outline: outline(), maxSteps, update };
    while (JSON.stringify(body).length > MAX_REQUEST_CHARS && keep > 0) {
      keep--;
      body = { ...body, history: compact(history, keep) };
    }

    let reply: AgentStepReply | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        reply = await opts.client.agentStep(body, opts.signal);
        break;
      } catch (e) {
        if (opts.signal?.aborted) throw new ServiceDesk4uApiError("Cancelled", 0);
        if (!isTransient(e) || attempt >= STEP_RETRY_DELAYS_MS.length) {
          stopped = e;
          break;
        }
        const wait = STEP_RETRY_DELAYS_MS[attempt];
        opts.onEvent?.({
          type: "retry",
          attempt: attempt + 1,
          of: STEP_RETRY_DELAYS_MS.length,
          waitSeconds: Math.round(wait / 1000),
          message: e instanceof Error ? e.message : String(e),
        });
        await sleep(wait, opts.signal);
        if (opts.signal?.aborted) throw new ServiceDesk4uApiError("Cancelled", 0);
      }
    }
    if (!reply) break; // stopped: see after the loop
    const { step } = reply;
    creditsCharged += reply.creditsCharged;
    model = reply.model;
    opts.onEvent?.({ type: "step", n, maxSteps, action: step.action, target: target(step), thought: step.thought, model });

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
        case "write_overview": {
          if (reply.part?.ok) {
            overview = reply.part.data as Overview;
            observation = `Overview saved: "${overview.title}".`;
          } else {
            observation = `Overview refused — fix and send it again:\n${(reply.part?.problems ?? ["unknown problem"]).join("\n")}`;
          }
          opts.onEvent?.({ type: "part", kind: "overview", title: overview?.title ?? "", ok: Boolean(reply.part?.ok), problems: reply.part?.ok ? undefined : reply.part?.problems });
          break;
        }
        case "write_section": {
          if (reply.part?.ok) {
            const s = reply.part.data as Section;
            const at = sections.findIndex((x) => x.id === s.id);
            if (at >= 0) sections[at] = s;
            else sections.push(s);
            sectionsWritten++;
            observation = `Section "${s.id}" ${at >= 0 ? "replaced" : "saved"} (${s.checks.length} checks). The guide has ${sections.length} sections.`;
            opts.onEvent?.({ type: "part", kind: "section", title: s.title, ok: true });
          } else {
            observation = `Section refused — fix and send it again:\n${(reply.part?.problems ?? ["unknown problem"]).join("\n")}`;
            opts.onEvent?.({ type: "part", kind: "section", title: "", ok: false, problems: reply.part?.problems });
          }
          break;
        }
        case "finish": {
          if (!overview || !sections.length) {
            observation = `You can't finish yet: ${!overview ? "write_overview first" : "write at least one section"}.`;
            break;
          }
          opts.onEvent?.({ type: "saving" });
          const saved = await save(opts, overview, sections, tools);
          if (saved.ok) {
            const result = { guideId: saved.id, title: overview.title, filesSent: [...tools.filesSent].sort(), steps: n, creditsCharged, updatedExisting: saved.updatedExisting, sectionsWritten };
            opts.onEvent?.({ type: "done", ...result });
            return result;
          }
          saveAttempts++;
          opts.onEvent?.({ type: "save-refused", problems: saved.problems });
          if (saveAttempts >= MAX_SAVE_ATTEMPTS) {
            throw new ServiceDesk4uApiError(`ServiceDesk4u refused the guide: ${saved.problems.slice(0, 5).join("; ")}`, 422);
          }
          observation = `ServiceDesk4u refused the guide — fix these with write_overview / write_section, then finish again:\n${saved.problems.join("\n")}`;
          break;
        }
      }
    } catch (e) {
      if (e instanceof ToolError) observation = `Error: ${e.message}`;
      else throw e;
    }

    history.push({
      action: step.action,
      path: step.path,
      pattern: step.pattern,
      startLine: step.startLine,
      thought: step.thought,
      note: step.note,
      observation: capOutput(observation),
    });
  }

  // The AI kept failing. Don't throw away what was written: save it (a draft,
  // or the existing guide as it was plus the new sections) and say why it stopped.
  if (stopped !== undefined) {
    const why = stopped instanceof Error ? stopped.message : String(stopped);
    if (overview && sections.length && !opts.signal?.aborted) {
      opts.onEvent?.({ type: "saving" });
      const saved = await save(opts, overview, sections, tools).catch(() => null);
      if (saved?.ok) {
        const result = {
          guideId: saved.id,
          title: overview.title,
          filesSent: [...tools.filesSent].sort(),
          steps: history.length,
          creditsCharged,
          updatedExisting: saved.updatedExisting,
          sectionsWritten,
          partial: true,
          stoppedBecause: why,
        };
        opts.onEvent?.({ type: "done", ...result });
        return result;
      }
    }
    throw stopped;
  }

  // Out of steps. Save what there is rather than lose it — it's a draft.
  if (overview && sections.length) {
    opts.onEvent?.({ type: "saving" });
    const saved = await save(opts, overview, sections, tools);
    if (saved.ok) {
      const result = { guideId: saved.id, title: overview.title, filesSent: [...tools.filesSent].sort(), steps: maxSteps, creditsCharged, updatedExisting: saved.updatedExisting, sectionsWritten };
      opts.onEvent?.({ type: "done", ...result });
      return result;
    }
    throw new ServiceDesk4uApiError(`Ran out of steps and ServiceDesk4u refused the partial guide: ${saved.problems.slice(0, 5).join("; ")}`, 422);
  }
  throw new ServiceDesk4uApiError(`Ran out of steps (${maxSteps}) before the guide was written. Try a narrower request or more steps.`, 0);
}

async function save(
  opts: GuideAgentOptions,
  overview: Overview,
  sections: Section[],
  tools: RepoTools
): Promise<{ ok: true; id: string; updatedExisting: boolean } | { ok: false; problems: string[] }> {
  const { title, feature, ...frame } = overview;
  const git = await gitInfo(tools.root);
  const previous = opts.refresh?.guide.source ?? {};
  const previousFiles = Array.isArray(previous.files) ? (previous.files as string[]) : [];
  const source = {
    tool: "vscode-extension",
    toolVersion: opts.clientName?.slice(0, 40),
    repository: path.basename(tools.root),
    ...git,
    prompt: (opts.refresh?.mode === "extend" && typeof previous.prompt === "string"
      ? `${previous.prompt}\n+ ${opts.request}`
      : opts.request
    ).slice(0, 4000),
    // A refresh keeps the files the guide was first written from.
    files: [...new Set([...previousFiles, ...tools.filesSent])].sort().slice(0, 500),
  };
  const content = { ...frame, sections };
  try {
    if (opts.refresh) {
      try {
        const g = await opts.client.updateGuide(opts.refresh.guide.id, { content, source });
        return { ok: true, id: g.id, updatedExisting: true };
      } catch (e) {
        // Not allowed to edit this guide: keep the work as a new draft instead.
        if (!(e instanceof ServiceDesk4uApiError && e.statusCode === 403)) throw e;
        const guide = await opts.client.createGuide({
          projectId: opts.projectId,
          title: `${title} (${opts.refresh.mode === "extend" ? "extended" : "updated"})`.slice(0, 200),
          feature: feature ?? null,
          content,
          source,
        });
        return { ok: true, id: guide.id, updatedExisting: false };
      }
    }
    const guide = await opts.client.createGuide({ projectId: opts.projectId, title, feature: feature ?? null, content, source });
    return { ok: true, id: guide.id, updatedExisting: false };
  } catch (e) {
    if (e instanceof ServiceDesk4uApiError && e.statusCode === 422) {
      const problems = e.errors.length
        ? e.errors.map((x) => `${x.field.replace(/^body\.(content\.)?/, "")}: ${x.message}`)
        : [e.message];
      return { ok: false, problems };
    }
    throw e;
  }
}

// The guide as it is now, for the agent to update. A large guide is cut down
// to the sections with steps that may be outdated (and the outline of the rest).
function currentGuideText(g: GuideDetail, mode: "refresh" | "extend"): string {
  const full = JSON.stringify(g.content);
  if (full.length <= MAX_CURRENT_GUIDE_CHARS) return full;
  // Extending: only what is covered matters, so titles stand in for the steps.
  const affected = new Set(mode === "refresh" ? (g.drift?.affectedChecks ?? []) : []);
  const { sections, ...frame } = g.content;
  const cut = {
    ...frame,
    sections: sections.map((s) =>
      s.checks.some((c) => affected.has(c.id))
        ? s
        : { id: s.id, title: s.title, checks: s.checks.map((c) => ({ id: c.id, title: c.title })), note: "unchanged section, steps omitted" }
    ),
  };
  return JSON.stringify(cut).slice(0, MAX_CURRENT_GUIDE_CHARS);
}

// The branch and commit the guide was written from, read straight from .git
// (no git binary needed). Missing pieces are left out.
async function gitInfo(root: string): Promise<{ branch?: string; commitHash?: string }> {
  try {
    const head = (await fs.readFile(path.join(root, ".git", "HEAD"), "utf8")).trim();
    if (!head.startsWith("ref: ")) return /^[0-9a-f]{40}$/.test(head) ? { commitHash: head } : {};
    const ref = head.slice(5);
    const branch = ref.replace(/^refs\/heads\//, "");
    const loose = await fs.readFile(path.join(root, ".git", ref), "utf8").catch(() => "");
    let commitHash = loose.trim();
    if (!commitHash) {
      const packed = await fs.readFile(path.join(root, ".git", "packed-refs"), "utf8").catch(() => "");
      commitHash = packed.split("\n").find((l) => l.endsWith(` ${ref}`))?.split(" ")[0] ?? "";
    }
    return { branch: branch.slice(0, 200), ...(/^[0-9a-f]{40}$/.test(commitHash) ? { commitHash } : {}) };
  } catch {
    return {};
  }
}
