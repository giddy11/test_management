// src/report/agentPrompt.ts
// Prompt Studio on the report page (FR-20261208-422): an agent prompt built
// from what the tester wrote (title, expected, actual, steps, evidence, where to
// start) and what the capture holds (the page, its viewport, the failed
// requests and console errors, already redacted). The prompt itself is the
// shared one in client/src/lib/agentPrompt.ts.
import {
  buildAgentPrompt,
  consoleEvidence,
  requestEvidence,
  type PromptEvidence,
  type PromptKind,
} from "../../../client/src/lib/agentPrompt";
import { fromPageLog, groupConsole, isFailed, SLOW_MS, splitUrl, type BrowserLog } from "../../../client/src/lib/browserLog";
import type { Capture } from "../shared/types";
import { pageAddress } from "./logText";

export interface ReportFields {
  title: string;
  description: string;
  rough: string;
  steps: string[];
  expected: string;
  actual: string;
  evidence: string[];
  investigation: string[];
}

const captureLog = (c: Capture): BrowserLog => fromPageLog(c.log, { page: c.url ? pageAddress(c.url) : "", title: c.title, browser: c.browser });
const errorGroups = (log: BrowserLog) => groupConsole(log.console).filter((g) => g.first.level !== "warn");
const slowest = (log: BrowserLog) => [...log.network].sort((a, b) => b.ms - a.ms)[0];

/** The kinds that fit the capture, the best first: a failed request, an error, else a visual problem. */
export function reportPromptKinds(c: Capture): PromptKind[] {
  const log = captureLog(c);
  const first: PromptKind[] = [];
  if (log.network.some(isFailed)) first.push("failed_request");
  if (errorGroups(log).length) first.push("console_error");
  const all: PromptKind[] = [...first, "responsive_layout", "css_conflict", "broken_interaction", "failed_request", "console_error", "performance", "regression_test"];
  return [...new Set(all)];
}

export function reportAgentPrompt(kind: PromptKind, c: Capture, f: ReportFields): string {
  const log = captureLog(c);
  const failed = log.network.filter(isFailed);
  const groups = errorGroups(log);
  const slow = slowest(log);

  // The part of the log the kind is about; the rest is context.
  let base: PromptEvidence = {};
  if ((kind === "failed_request" || kind === "regression_test") && failed.length) base = requestEvidence(log, failed[failed.length - 1]!);
  else if (kind === "performance" && slow && slow.ms >= SLOW_MS) base = requestEvidence(log, slow);
  else if ((kind === "console_error" || kind === "regression_test") && groups.length) base = consoleEvidence(log, groups[0]!);
  else
    base = {
      consoleErrors: groups.slice(0, 8).map((g) => `${g.first.level}: ${g.first.message.split("\n")[0]}${g.count > 1 ? ` (×${g.count})` : ""}`.slice(0, 600)),
      otherRequests: failed.slice(-10).map((r) => `${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"} (${r.ms} ms)`),
    };

  const notes = [f.rough.trim(), f.description.trim()].filter(Boolean).filter((t, i, all) => all.indexOf(t) === i).join("\n\n");
  return buildAgentPrompt({
    kind,
    title: f.title,
    expected: f.expected,
    actual: f.actual,
    notes: notes.slice(0, 3000),
    evidence: {
      ...base,
      ...(log.page ? { page: log.page } : {}),
      ...(c.browser ? { browser: c.browser } : {}),
      ...(c.page ? { viewport: { width: Math.round(c.page.viewport.width), height: Math.round(c.page.viewport.height) } } : {}),
      // What the tester wrote wins over the recorded clicks.
      ...(f.steps.length ? { steps: f.steps } : {}),
      ...(f.evidence.length ? { observations: f.evidence } : {}),
      ...(f.investigation.length ? { leads: f.investigation } : {}),
    },
  });
}
