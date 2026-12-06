// src/prompts/sources.ts — starts a prompt from what the extension already
// knows: a bug report (with the bug agent's earlier findings and failing
// tests, when there are any), a feature request (with its Feature Fit
// analysis) or a customer ticket (with the ticket agent's diagnosis), so nobody
// retypes it. The helpers at the top pick those earlier findings out of the
// rows ServiceDesk4u keeps, so the bug and feature views and the generator's own
// "Link existing" picker read them the same way.
import type { BugItem, FeatureItem, FeatureReport, FitResult, KnownTicket, TicketItem, TicketReport } from "../api/servicedesk4uClient";
import type { AgentReport } from "../bugs/outcome";
import { renderFields } from "./build";
import { fence, plural, trimmed } from "./format";
import { COUNT_KEY } from "./template";
import { CATEGORIES } from "./templates";
import type { CategoryId, Extra, PromptSource } from "./types";

export interface FailedTest {
  name: string;
  message: string;
  file: string | null;
  line: number | null;
}

export interface BugSourceInput {
  bug: BugItem;
  investigation?: AgentReport | null; // what the bug agent found, when it has run
  failures?: FailedTest[]; // tests that failed for this bug
}

const where = (path: string, line: number | null) => `${path}${line ? `:${line}` : ""}`;
const dedupe = (xs: string[]) => [...new Set(xs.filter(Boolean))];

// ── Earlier findings, from the rows ServiceDesk4u keeps ──────────────────────

// What a recorded bug check holds (src/vscode/bugPanel.ts writes it).
export interface StoredBugReport {
  agent?: AgentReport | null;
  runs?: { failures?: { name: string; message: string; file: string | null; line: number | null }[] }[];
}

// The newest report with something to say, and the newest failing tests. The
// reports come newest first.
export function bugFindings(stored: StoredBugReport[]): { investigation: AgentReport | null; failures: FailedTest[] } {
  const investigation = stored.map((r) => r.agent).find((a): a is AgentReport => Boolean(a && (a.rootCause || a.summary || a.files?.length))) ?? null;
  const failures = stored.map((r) => (r.runs ?? []).flatMap((x) => (x.failures ?? []).map((f) => ({ name: f.name, message: f.message, file: f.file, line: f.line })))).find((f) => f.length) ?? [];
  return { investigation, failures };
}

// The newest Feature Fit analysis (rows come newest first).
export function featureAnalysis(rows: { report: { agent?: FeatureReport; fit?: FitResult } }[]): { agent: FeatureReport; fit: FitResult | null } | null {
  const row = rows.find((r) => r.report?.agent);
  return row ? { agent: row.report.agent!, fit: row.report.fit ?? null } : null;
}

export interface TicketDiagnosis {
  agent: TicketReport;
  matched: (KnownTicket & { why?: string })[];
}

// The newest ticket diagnosis (rows come newest first), with the bugs and
// feature requests it matched and why.
export function ticketDiagnosis(rows: { report: { agent?: TicketReport; matched?: KnownTicket[] } }[]): TicketDiagnosis | null {
  const row = rows.find((r) => r.report?.agent);
  if (!row) return null;
  const agent = row.report.agent!;
  const why = new Map((agent.matches ?? []).map((m) => [m.code.toUpperCase(), m.why]));
  return { agent, matched: (row.report.matched ?? []).map((k) => ({ ...k, why: why.get(k.referenceCode.toUpperCase()) ?? "" })) };
}

// The first error or stack trace in a piece of text, if there is one.
export function extractError(text: string): string {
  const all = trimmed(text).split("\n");
  // "TypeError: …", "Error: …", "java.lang.NullPointerException: …", a Python traceback, a Go panic.
  const start = all.findIndex((l) => /(\b(?:[A-Z]\w*)?(?:Error|Exception)\s*:|\bTraceback \(most recent|\bpanic:|\bUncaught\b|\bFATAL\b)/.test(l));
  if (start < 0) return "";
  const out = [all[start]];
  for (const l of all.slice(start + 1, start + 16)) {
    if (/^\s+(at |File ")|^\s*\.\.\.|^\s+\S+\.\w+:\d+/.test(l) || /^Caused by:/.test(l)) out.push(l);
    else break;
  }
  return out.join("\n").trim();
}

export function bugSource({ bug, investigation, failures = [] }: BugSourceInput): PromptSource {
  const error = extractError(`${bug.actualBehavior ?? ""}\n${bug.description}`) || (failures[0] ? `${failures[0].name}\n${failures[0].message}`.trim() : "");
  const meta = [`Reference: ${bug.referenceCode}`, `Severity: ${bug.severity}`, `Priority: ${bug.priority}`, `Status: ${bug.status}`, bug.environment ? `Environment: ${bug.environment}` : ""].filter(Boolean);
  const extras: Extra[] = [{ heading: "Bug report (ServiceDesk4u)", body: meta.map((m) => `- ${m}`).join("\n") }];

  const files: string[] = [];
  if (investigation) {
    const a = investigation;
    files.push(...a.files.map((f) => f.path));
    const body: string[] = [`> Found by the ServiceDesk4u bug agent earlier. Check it against the current code before relying on it.`];
    if (a.summary) body.push(`**Summary:** ${a.summary}`);
    if (a.reproduction === "confirmed") body.push(`**Reproduced:** yes, by a failing test${a.reproductionDetail ? `. ${a.reproductionDetail}` : ""}`);
    else if (a.reproduction === "suspected") body.push(`**Reproduced:** no, only suspected${a.reproductionDetail ? `. ${a.reproductionDetail}` : ""}`);
    if (a.rootCause) body.push(`**Suspected root cause:** ${a.rootCause}`);
    if (a.files.length) body.push(`**Relevant code:**\n${a.files.map((f) => `- \`${where(f.path, f.line)}\`${f.why ? ` — ${f.why}` : ""}`).join("\n")}`);
    if (a.flow.length) body.push(`**Execution flow:**\n${a.flow.map((s, i) => `${i + 1}. ${s}`).join("\n")}`);
    if (a.recommendedFix) body.push(`**Recommended fix:** ${a.recommendedFix}`);
    if (a.sideEffects.length) body.push(`**Possible side effects:**\n${a.sideEffects.map((s) => `- ${s}`).join("\n")}`);
    if (a.regressionTests.length) body.push(`**Tests that check this bug:**\n${a.regressionTests.map((t) => `- \`${t.path}\`${t.name ? ` — ${t.name}` : ""}`).join("\n")}`);
    extras.push({ heading: "Earlier investigation (ServiceDesk4u bug agent)", body: body.join("\n\n") });
  }
  if (failures.length) {
    files.push(...failures.map((f) => f.file ?? ""));
    extras.push({
      heading: "Failing tests",
      body: failures
        .slice(0, 5)
        .map((f) => `**${f.name}**${f.file ? ` (\`${where(f.file, f.line)}\`)` : ""}${f.message ? `\n\n${fence(f.message.split("\n").slice(0, 8).join("\n"))}` : ""}`)
        .join("\n\n"),
    });
  }

  return {
    label: bug.referenceCode,
    category: "bug_fix",
    values: {
      title: `${bug.referenceCode}: ${bug.title}`,
      description: bug.description,
      steps: (bug.stepsToReproduce ?? []).join("\n"),
      expected: bug.expectedBehavior ?? "",
      actual: bug.actualBehavior ?? "",
      error,
      // Where to start: the file the bug agent found, if it found one.
      area: investigation?.files[0]?.path ?? "",
    },
    extras,
    relatedFiles: dedupe(files),
  };
}

export interface FeatureSourceInput {
  feature: FeatureItem;
  analysis?: { agent: FeatureReport; fit: FitResult | null } | null;
}

export function featureSource({ feature, analysis }: FeatureSourceInput): PromptSource {
  const a = analysis?.agent ?? null;
  const demand = `${plural(feature.upvoteCount, "upvote")} and ${plural(feature.commentCount, "comment")} on the request${feature.category ? ` (category: ${feature.category})` : ""}.`;
  const meta = [`Reference: ${feature.referenceCode}`, `Status: ${feature.status}`, feature.category ? `Category: ${feature.category}` : "", feature.module ? `Module: ${feature.module}` : "", `Demand: ${demand}`].filter(Boolean);
  const extras: Extra[] = [{ heading: "Feature request (ServiceDesk4u)", body: meta.map((m) => `- ${m}`).join("\n") }];
  if (feature.adminResponse) extras[0].body += `\n\n**Team response:** ${feature.adminResponse}`;
  if (feature.referenceLinks?.length) extras[0].body += `\n\n**Reference links:**\n${feature.referenceLinks.map((l) => `- ${l}`).join("\n")}`;

  const files: string[] = [];
  if (a) {
    files.push(...a.existingSupport.map((s) => s.path), ...a.files.filter((f) => f.change === "edit").map((f) => f.path));
    const body: string[] = [`> Worked out by the ServiceDesk4u Feature Fit agent from this codebase. Check it against the current code before relying on it.`];
    if (a.headline) body.push(`**Verdict:** ${a.headline}`);
    if (a.estimate) body.push(`**Size:** ${a.size}, about ${a.estimate}`);
    if (a.existingSupport.length) body.push(`**What already exists:**\n${a.existingSupport.map((s) => `- \`${where(s.path, s.line)}\` — ${s.what}`).join("\n")}`);
    if (a.plan.length) body.push(`**Suggested plan:**\n${a.plan.map((p, i) => `${i + 1}. ${p.step}${p.files.length ? ` (${p.files.map((f) => `\`${f}\``).join(", ")})` : ""}`).join("\n")}`);
    if (a.files.length) body.push(`**Files likely to change:**\n${a.files.map((f) => `- \`${f.path}\` (${f.change === "new" ? "new" : "edit"}) — ${f.why}`).join("\n")}`);
    if (a.risks.length) body.push(`**Risks:**\n${a.risks.map((r) => `- ${r}`).join("\n")}`);
    if (a.openQuestions.length) body.push(`**Open questions** (the requester can't be asked from here: pick the most reasonable answer, say which, and carry on):\n${a.openQuestions.map((q) => `- ${q}`).join("\n")}`);
    if (a.related.length) body.push(`**Related requests:**\n${a.related.map((r) => `- ${r.code} (${r.relation.replace("_", " ")}): ${r.why}`).join("\n")}`);
    if (a.wow) body.push(`**An idea to make it better:** ${a.wow}`);
    extras.push({ heading: "Feature Fit analysis (ServiceDesk4u)", body: body.join("\n\n") });
  }

  return {
    label: feature.referenceCode,
    category: "new_feature",
    values: {
      name: `${feature.referenceCode}: ${feature.title}`,
      description: feature.description,
      business: a?.userStory ?? "",
      expected: "",
      module: feature.module ?? "",
      criteria: (a?.acceptanceCriteria ?? []).join("\n"),
    },
    extras,
    relatedFiles: dedupe(files),
  };
}

// ── A customer ticket ────────────────────────────────────────────────────────

export interface TicketSourceInput {
  ticket: TicketItem;
  diagnosis?: TicketDiagnosis | null;
}

const TICKET_TYPE: Record<string, string> = { bug: "a bug", feature_request: "a feature request", complaint: "a complaint" };
const DIAGNOSIS_TEXT: Record<string, string> = {
  bug: "A bug in the code",
  works_as_designed: "Works as designed",
  configuration: "A setup or data problem",
  feature_gap: "A missing feature",
  needs_info: "Needs more information",
};

// What to do about a ticket that isn't clearly a bug or a feature: the task for
// the Custom Task form, by what the ticket agent concluded (if it ran).
const CUSTOM_TASK: Record<string, string> = {
  works_as_designed: "The earlier diagnosis says the product works as designed here. Check that against the code. If it does, say so plainly and explain why; if the behaviour is confusing, propose the smallest change that makes it clear.",
  configuration: "The earlier diagnosis says this is a setup or data problem, not a code bug. Check that against the code and say what would have to change in the setup or data. Change code only if it should handle this case better.",
  needs_info: "The ticket doesn't say enough to act on. Find what the code does in this area and list exactly what is missing from the report. Don't change code until that is clear.",
  none: "Work out whether this is a bug in the code, a setup or data problem, or the product working as designed, and say which. Change code only if it is a bug.",
};

// A customer's ticket, with what the ticket agent found in the code when it has
// been diagnosed. The customer's name and contact details are never included
// (the ticket agent doesn't get them either), and neither is the reply drafted
// for the customer: it is no use for the code.
export function ticketSource({ ticket, diagnosis }: TicketSourceInput): PromptSource {
  const d = diagnosis?.agent ?? null;
  const category: CategoryId =
    d?.diagnosis === "bug" ? "bug_fix" : d?.diagnosis === "feature_gap" ? "new_feature" : ticket.type === "feature_request" ? "new_feature" : ticket.type === "bug" ? "bug_fix" : "custom";

  const draft = category === "bug_fix" ? d?.bugDraft : category === "new_feature" ? d?.featureDraft : null;
  const title = draft?.title || ticket.title;
  const description = draft?.description || ticket.description;

  const meta = [`Reference: ${ticket.ticketCode}`, `Filed by the customer as ${TICKET_TYPE[ticket.type] ?? ticket.type}`, `Status: ${ticket.status}`, ticket.severity ? `Severity: ${ticket.severity}` : ""].filter(Boolean);
  let head = meta.map((m) => `- ${m}`).join("\n");
  // The values hold the agent's cleaned-up wording when there is one: keep the customer's own words too.
  if (description !== ticket.description) head += `\n\n**What the customer wrote:**\n\n${fence(ticket.description)}`;
  if (ticket.reopenReason) head += `\n\n**Reopened.** The customer said: ${ticket.reopenReason}`;
  if (ticket.adminResponse) head += `\n\n**The team's response so far:** ${ticket.adminResponse}`;
  if (ticket.attachments.length) head += `\n\n${plural(ticket.attachments.length, "screenshot or file")} attached in ServiceDesk4u (not included here).`;
  const extras: Extra[] = [{ heading: "Customer ticket (ServiceDesk4u)", body: head }];

  const files: string[] = [];
  if (d) {
    files.push(...d.evidence.map((e) => e.path));
    const body: string[] = [`> Worked out by the ServiceDesk4u ticket agent from this codebase. Check it against the current code before relying on it.`];
    body.push(`**Diagnosis:** ${DIAGNOSIS_TEXT[d.diagnosis] ?? d.diagnosis} (${d.confidence} confidence)`);
    if (d.headline) body.push(`**In short:** ${d.headline}`);
    if (d.summary) body.push(d.summary);
    if (d.cause) body.push(`**Cause:** ${d.cause}`);
    if (d.evidence.length) body.push(`**Evidence in the code:**\n${d.evidence.map((e) => `- \`${where(e.path, e.line)}\`${e.what ? ` — ${e.what}` : ""}`).join("\n")}`);
    if (d.workaround) body.push(`**Workaround for the customer:** ${d.workaround}`);
    if (d.missingInfo.length) body.push(`**Missing from the ticket:**\n${d.missingInfo.map((m) => `- ${m}`).join("\n")}`);
    const tracked = diagnosis?.matched ?? [];
    if (tracked.length) body.push(`**Already tracked in ServiceDesk4u:**\n${tracked.map((k) => `- ${k.referenceCode} (${k.type === "bug" ? "bug" : "feature request"}, ${k.status}): ${k.title}${k.why ? ` — ${k.why}` : ""}`).join("\n")}`);
    extras.push({ heading: "Ticket diagnosis (ServiceDesk4u ticket agent)", body: body.join("\n\n") });
  }

  const label = ticket.ticketCode;
  const values: Record<string, string> =
    category === "bug_fix"
      ? {
          title: `${label}: ${title}`,
          description,
          steps: (d?.bugDraft?.stepsToReproduce ?? []).join("\n"),
          expected: d?.bugDraft?.expectedBehavior ?? "",
          actual: d?.bugDraft?.actualBehavior ?? "",
          error: extractError(ticket.description),
          area: d?.evidence[0]?.path ?? "",
        }
      : category === "new_feature"
        ? { name: `${label}: ${title}`, description, business: `A customer asked for this in ${label}.`, expected: "", module: "", criteria: "" }
        : {
            title: `${label}: ${title}`,
            instructions: `${description}\n\n${CUSTOM_TASK[d?.diagnosis ?? "none"] ?? CUSTOM_TASK.none}`,
            context: "",
          };

  return { label, category, values, extras, relatedFiles: dedupe(files) };
}

// ── Several at once ──────────────────────────────────────────────────────────

// The most that go into one prompt: more makes a prompt too long to be useful.
export const MAX_COMBINED = 10;

const codesLabel = (codes: string[]) => (codes.length <= 3 ? codes.join(", ") : `${codes.slice(0, 3).join(", ")} and ${codes.length - 3} more`);

// One prompt for several bugs, features or tickets. Each keeps its own details,
// and what the agents found about it, under its own headings in the Context, and
// the form says which items there are. Bugs together become a Bug Fix, features
// a New Feature, and anything mixed (a bug and a feature, say) a Custom Task that
// works through them one at a time. One source is returned unchanged.
export function combineSources(sources: PromptSource[]): PromptSource {
  if (sources.length === 1) return sources[0];
  if (!sources.length) throw new Error("Pick at least one.");
  const n = sources.length;
  const codes = sources.map((s) => s.label);
  const categories = new Set(sources.map((s) => s.category));
  const category: CategoryId = categories.size === 1 && !categories.has("custom") ? [...categories][0] : "custom";
  const list = sources.map((s) => `- ${s.values.title || s.values.name || s.label}`).join("\n");

  const extras: Extra[] = [];
  for (const s of sources) {
    // The form's own fields for each item (description, steps, expected …): the form can only hold one set.
    const details = renderFields(CATEGORIES[s.category], s.values);
    if (details.length) extras.push({ heading: `${s.label} · Details`, body: details.join("\n\n") });
    for (const e of s.extras) extras.push({ heading: `${s.label} · ${e.heading}`, body: e.body });
  }

  const count = String(n);
  const values: Record<string, string> =
    category === "bug_fix"
      ? { [COUNT_KEY]: count, title: codes.join(", "), description: `The bugs to fix (the details of each are under Context):\n${list}`, steps: "", expected: "", actual: "", error: "", area: "" }
      : category === "new_feature"
        ? { [COUNT_KEY]: count, name: codes.join(", "), description: `The features to build (the details of each are under Context):\n${list}`, business: "", expected: "", module: "", criteria: "" }
        : {
            [COUNT_KEY]: count,
            title: `${n} items: ${codes.join(", ")}`,
            instructions: `Work through these ${n} items one at a time (the details of each are under Context):\n${list}\n\nFor each one, work out what is needed (a bug fix, a new feature or another change), do it, and report what you did for it separately.`,
            context: "",
          };

  return {
    label: codesLabel(codes),
    category,
    values,
    extras,
    relatedFiles: dedupe(sources.flatMap((s) => s.relatedFiles)),
    notes: sources.flatMap((s) => (s.notes ?? []).map((note) => `${s.label}: ${note}`)),
  };
}
