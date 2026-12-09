// src/report/logText.ts
// The browser log attached to a bug (browser-log.txt), the environment line,
// and the short version of the log the AI reads.
import { clickOutcome, effectsText, fromPageLog, outcomeWord, traceText } from "../../../client/src/lib/browserLog";
import type { Capture, NetworkEntry } from "../shared/types";

const isFailed = (n: NetworkEntry) => n.status === 0 || n.status >= 400;
const time = (t: number) => new Date(t).toISOString().slice(11, 23);

export function pageAddress(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split(/[?#]/)[0] ?? "";
  }
}

// "Chrome 131 · Windows 11 · 1280×720 viewport · screen 1920×1080 @1.5x · en-GB · staging.app.com/contacts"
export function environmentLine(c: Capture): string {
  const parts = [c.browser];
  if (c.page) {
    parts.push(`${c.page.viewport.width}×${c.page.viewport.height} viewport`);
    parts.push(`screen ${c.page.screen.width}×${c.page.screen.height} @${Math.round(c.page.devicePixelRatio * 100) / 100}x`);
    parts.push(c.page.language);
  }
  const address = pageAddress(c.url).replace(/^https?:\/\//, "");
  if (address) parts.push(address);
  const line = parts.filter(Boolean).join(" · ");
  return line.length > 255 ? `${line.slice(0, 254)}…` : line;
}

export function logCounts(c: Capture) {
  return {
    errors: c.log.console.filter((e) => e.level !== "warn").length,
    warnings: c.log.console.filter((e) => e.level === "warn").length,
    failedRequests: c.log.network.filter(isFailed).length,
    requests: c.log.network.length,
    steps: c.log.steps.length,
  };
}

export function hasLog(c: Capture): boolean {
  return c.log.console.length + c.log.network.length + c.log.steps.length > 0;
}

export function logText(c: Capture): string {
  const lines: string[] = [
    "ServiceDesk4u browser log",
    `Page:     ${pageAddress(c.url)}`,
    `Title:    ${c.title}`,
    `Captured: ${new Date(c.createdAt).toISOString()}`,
    `Browser:  ${environmentLine(c)}`,
    "",
    "Times are UTC. Addresses have their query strings removed. Headers and cookies are never recorded.",
    ...(c.log.network.some((n) => n.request || n.response)
      ? ["Under a request, → is what the page sent and ↳ what the server answered: short copies, with passwords, tokens, card numbers and the like hidden."]
      : []),
    "",
    `== Console errors and warnings (${c.log.console.length}) ==`,
  ];
  for (const e of c.log.console) lines.push(`[${time(e.t)}] ${e.level.toUpperCase().padEnd(9)} ${e.message}`);
  if (!c.log.console.length) lines.push("(none)");

  lines.push("", `== Requests (${c.log.network.length}; failed ones marked ✗) ==`);
  for (const n of c.log.network) {
    lines.push(`[${time(n.t)}] ${isFailed(n) ? "✗" : " "} ${n.method.padEnd(6)} ${String(n.status || "—").padEnd(4)} ${n.url}  (${n.ms} ms)${n.error ? `  ${n.error}` : ""}`);
    if (n.request) lines.push(`             → ${n.request}${n.requestCut ? " …(cut)" : ""}`);
    if (n.response) lines.push(`             ↳ ${n.response}${n.responseCut ? " …(cut)" : ""}`);
  }
  if (!c.log.network.length) lines.push("(none)");

  lines.push("", `== What the tester did (${c.log.steps.length}) ==`);
  const full = fromPageLog(c.log);
  for (const s of c.log.steps) {
    lines.push(`[${time(s.t)}] ${s.text}`);
    // A click in a React or Vue app: the handler, where the element is written and the components around it.
    if (s.trace) lines.push(`             ↪ ${traceText(s.trace)}`);
    // What a click did (FR-20261208-417): the verdict, then what the extension saw.
    if (s.effects) lines.push(`             ⇒ ${effectsText(s.effects, outcomeWord(clickOutcome(full, s)))}`);
  }
  if (!c.log.steps.length) lines.push("(none)");
  return lines.join("\n");
}

// The errors and failed requests, briefly, for the AI's "what went wrong".
export function logSummaryForAi(c: Capture, max = 1400): string {
  const errors = c.log.console.filter((e) => e.level !== "warn").slice(-6).map((e) => `- ${e.level}: ${e.message.replace(/\s*\n\s*/g, " ").slice(0, 200)}`); // stack frames on one line, as a list item
  const failed = c.log.network.filter(isFailed).slice(-6).map((n) => `- ${n.method} ${n.url.replace(/^https?:\/\/[^/]+/, "")} → ${n.status || "no response"}`);
  if (!errors.length && !failed.length) return "";
  const text = [errors.length ? `Console errors:\n${errors.join("\n")}` : "", failed.length ? `Failed requests:\n${failed.join("\n")}` : ""].filter(Boolean).join("\n");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// What the browser log says, for the AI, including when nothing failed: the
// extension collects it by itself, so the AI never has to ask the reporter to
// open the developer tools.
export function browserLogForAi(c: Capture, max = 1400): string {
  if (!/^https?:/i.test(c.url)) return "";
  const how = c.recording ? "recorded automatically by the extension" : "read from the page automatically by the extension when the report was made; console errors weren't recorded";
  const summary = logSummaryForAi(c, max);
  if (summary) return `Browser log (${how}):
${summary}`;
  return c.recording
    ? "Browser log (recorded automatically by the extension): no console errors and no failed requests."
    : "Browser log (read from the page automatically by the extension): no failed requests. Console errors weren't recorded.";
}

// The recorded steps as "Steps to reproduce" lines: the last ones from the
// page the bug was found on and just before it.
export function recordedSteps(c: Capture, max = 15): string[] {
  const recent = c.log.steps.filter((s) => s.t >= c.createdAt - 10 * 60_000);
  const lines: string[] = [];
  for (const s of recent) if (lines[lines.length - 1] !== s.text) lines.push(s.text);
  return lines.slice(-max);
}
