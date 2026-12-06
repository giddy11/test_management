// src/prompts/sources.ts — starts a prompt from what the extension already
// knows: a bug report (with the bug agent's earlier findings and failing
// tests, when there are any) or a feature request (with its Feature Fit
// analysis), so nobody retypes it.
import type { BugItem, FeatureItem, FeatureReport, FitResult } from "../api/servicedesk4uClient";
import type { AgentReport } from "../bugs/outcome";
import { fence, plural, trimmed } from "./format";
import type { Extra, PromptSource } from "./types";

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
