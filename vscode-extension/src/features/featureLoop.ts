// src/features/featureLoop.ts
// Runs the Feature Fit agent on one feature request: ask ServiceDesk4u for the
// next step, carry it out on this machine (read-only: list_dir / read_file /
// grep through RepoTools — no secrets, nothing outside the folder), repeat
// until the agent reports.
//
// Before the report is kept, what it claims is checked against the folder:
// paths that aren't there and request codes that aren't in the project are
// left out, with a warning, so the analysis only points at real things.
//
// No VS Code imports, so it can be tested with a fake API.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RepoTools, ToolError } from "../agent/tools";
import { ServiceDesk4uApiError } from "../api/servicedesk4uClient";
import type { FeatureAgentHistoryEntry, FeatureAgentStepReply, FeatureItem, FeatureReport, FitResult, ServiceDesk4uClient } from "../api/servicedesk4uClient";
import { computeFit, FIT_DIMENSIONS } from "./score";

const KEEP_FULL_OUTPUTS = 6;
const MAX_OUTPUT_CHARS = 12_000;
const MAX_REQUEST_CHARS = 850_000;
const STEP_RETRY_DELAYS_MS = [4_000, 12_000, 30_000];

export type FeatureAgentEvent =
  | { type: "start"; repository: string }
  | { type: "step"; n: number; maxSteps: number; action: string; target: string; thought: string }
  | { type: "retry"; attempt: number; of: number; waitSeconds: number; message: string }
  | { type: "done"; score: number | null };

export interface FeatureAgentOptions {
  client: Pick<ServiceDesk4uClient, "featureAgentStep">;
  root: string;
  feature: FeatureItem;
  maxSteps: number;
  previousReport?: string;
  instructions?: string;
  signal?: AbortSignal;
  onEvent?: (e: FeatureAgentEvent) => void;
}

// A related request the agent named, with its id once it's known to be real.
export interface RelatedRequest {
  id: string;
  code: string;
  title: string;
  relation: FeatureReport["related"][number]["relation"];
  why: string;
}

export interface FeatureRunResult {
  report: FeatureReport | null;
  related: RelatedRequest[];
  duplicateIds: string[];
  // A preview of the score from this machine's view of the votes; the
  // server's, when recorded, is the one that counts.
  fit: FitResult | null;
  warnings: string[];
  steps: number;
  creditsCharged: number;
  filesRead: string[];
  durationMs: number;
  stoppedBecause?: string;
}

const cap = (text: string) =>
  text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… output cut at ${MAX_OUTPUT_CHARS} characters.` : text;

const compact = (history: FeatureAgentHistoryEntry[], keep: number) =>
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

function targetOf(step: FeatureAgentStepReply["step"]): string {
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

// Leaves out what the folder doesn't back up: existing code that isn't
// there, "edit" files that don't exist, request codes not in the project.
export async function checkReport(
  root: string,
  report: FeatureReport,
  others: { id: string; referenceCode: string; title: string }[]
): Promise<{ report: FeatureReport; related: RelatedRequest[]; warnings: string[] }> {
  const warnings: string[] = [];
  const missing = new Set<string>();
  const keep = async (p: string) => {
    const ok = await exists(root, p);
    if (!ok) missing.add(p);
    return ok;
  };

  const existingSupport = [];
  for (const s of report.existingSupport) if (await keep(s.path)) existingSupport.push(s);
  const files = [];
  for (const f of report.files) if (f.change === "new" || (await keep(f.path))) files.push(f);
  const plan = [];
  for (const step of report.plan) {
    const kept = [];
    for (const f of step.files) {
      // A plan step may name a file it creates: keep it if the files list says "new".
      if (report.files.some((x) => x.path === f && x.change === "new") || (await keep(f))) kept.push(f);
    }
    plan.push({ ...step, files: kept });
  }
  if (missing.size) {
    warnings.push(
      `Left out ${missing.size} path${missing.size === 1 ? "" : "s"} the agent named that aren't in the repository: ${[...missing].slice(0, 5).join(", ")}${missing.size > 5 ? ", …" : ""}.`
    );
  }

  const byCode = new Map(others.map((o) => [o.referenceCode.toUpperCase(), o]));
  const related: RelatedRequest[] = [];
  const unknown: string[] = [];
  for (const r of report.related) {
    const match = byCode.get(r.code.toUpperCase());
    if (match) related.push({ id: match.id, code: match.referenceCode, title: match.title, relation: r.relation, why: r.why });
    else unknown.push(r.code);
  }
  if (unknown.length) warnings.push(`Left out related request${unknown.length === 1 ? "" : "s"} not in this project: ${unknown.join(", ")}.`);

  return {
    report: { ...report, existingSupport, files, plan, related: report.related.filter((r) => byCode.has(r.code.toUpperCase())) },
    related,
    warnings,
  };
}

export async function runFeatureAgent(opts: FeatureAgentOptions): Promise<FeatureRunResult> {
  const started = Date.now();
  const maxSteps = Math.min(50, Math.max(5, opts.maxSteps));
  const tools = await RepoTools.open(opts.root);
  const root = tools.root;
  const tree = await tools.overview();
  opts.onEvent?.({ type: "start", repository: path.basename(root) });

  const history: FeatureAgentHistoryEntry[] = [];
  let others: { id: string; referenceCode: string; title: string }[] = [];
  let report: FeatureReport | null = null;
  let creditsCharged = 0;
  let stoppedBecause: string | undefined;
  let steps = 0;
  const cancelled = () => new ServiceDesk4uApiError("Cancelled", 0);

  for (let n = 1; n <= maxSteps; n++) {
    if (opts.signal?.aborted) throw cancelled();
    let keep = KEEP_FULL_OUTPUTS;
    const bodyFor = (k: number) => ({
      featureRequestId: opts.feature.id,
      repository: { name: path.basename(root), tree },
      history: compact(history, k),
      previousReport: (opts.previousReport ?? "").slice(0, 20_000),
      instructions: opts.instructions?.trim() ?? "",
      maxSteps,
    });
    let body = bodyFor(keep);
    while (JSON.stringify(body).length > MAX_REQUEST_CHARS && keep > 0) body = bodyFor(--keep);

    let reply: FeatureAgentStepReply | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        reply = await opts.client.featureAgentStep(body, opts.signal);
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
    if (reply.otherRequests) others = reply.otherRequests;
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
          if (reply.part?.ok) report = reply.part.data as FeatureReport;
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
  let related: RelatedRequest[] = [];
  if (report) {
    const checked = await checkReport(root, report, others);
    report = checked.report;
    related = checked.related;
    warnings.push(...checked.warnings);
  }
  if (!report && !stoppedBecause) stoppedBecause = `Ran out of steps (${maxSteps}) before the report.`;
  if (stoppedBecause) warnings.unshift(`Stopped early: ${stoppedBecause}`);

  const duplicateIds = related.filter((r) => r.relation === "duplicate").map((r) => r.id);
  const fit = report
    ? computeFit(
        Object.fromEntries(FIT_DIMENSIONS.map((d) => [d, report!.ratings[d].score])) as Record<(typeof FIT_DIMENSIONS)[number], number>,
        { votes: opts.feature.upvoteCount ?? 0, comments: opts.feature.commentCount ?? 0, duplicates: duplicateIds.length }
      )
    : null;
  opts.onEvent?.({ type: "done", score: fit?.score ?? null });
  return {
    report,
    related,
    duplicateIds,
    fit,
    warnings,
    steps,
    creditsCharged,
    filesRead: [...tools.filesSent].sort(),
    durationMs: Date.now() - started,
    stoppedBecause,
  };
}

// The analysis as a Markdown brief a developer can work from (opened in an
// editor from the panel).
export function toMarkdown(feature: FeatureItem, report: FeatureReport, fit: FitResult | null, related: RelatedRequest[]): string {
  const lines: string[] = [];
  const list = (items: string[]) => items.map((i) => `- ${i}`);
  lines.push(`# ${feature.referenceCode}: ${feature.title}`, "");
  if (fit) lines.push(`**Feature Fit: ${fit.score}/100** · ${report.size} · ${report.estimate || "no estimate"}`, "");
  lines.push(`> ${report.headline}`, "", report.summary, "");
  if (report.userStory) lines.push("## User story", "", report.userStory, "");
  lines.push("## Ratings", "", "| | Score | Why |", "|---|---|---|");
  for (const d of FIT_DIMENSIONS) lines.push(`| ${d} | ${report.ratings[d].score}/5 | ${report.ratings[d].reason.replace(/\|/g, "\\|").replace(/\n/g, " ")} |`);
  lines.push("");
  if (report.acceptanceCriteria.length) lines.push("## Acceptance criteria", "", ...report.acceptanceCriteria.map((c) => `- [ ] ${c}`), "");
  if (report.existingSupport.length)
    lines.push("## Already in the code", "", ...list(report.existingSupport.map((s) => `\`${s.path}${s.line ? `:${s.line}` : ""}\` — ${s.what}`)), "");
  if (report.plan.length)
    lines.push("## Plan", "", ...report.plan.map((p, i) => `${i + 1}. ${p.step}${p.files.length ? ` (${p.files.map((f) => `\`${f}\``).join(", ")})` : ""}`), "");
  if (report.files.length) lines.push("## Files", "", ...list(report.files.map((f) => `${f.change === "new" ? "New" : "Change"} \`${f.path}\` — ${f.why}`)), "");
  if (report.risks.length) lines.push("## Risks", "", ...list(report.risks), "");
  if (report.openQuestions.length) lines.push("## Questions for the requester", "", ...list(report.openQuestions), "");
  if (related.length) lines.push("## Related requests", "", ...list(related.map((r) => `${r.code} (${r.relation.replace("_", " ")}): ${r.title} — ${r.why}`)), "");
  if (report.alternatives.length) lines.push("## Cheaper alternatives", "", ...list(report.alternatives), "");
  if (report.wow) lines.push("## Make it delightful", "", report.wow, "");
  return lines.join("\n");
}
