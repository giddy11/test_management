// src/background/logs.ts
// What the recorder saw on each tab: the last console errors, requests and
// steps. Kept in memory and mirrored to chrome.storage.session (memory-only,
// cleared when Chrome closes) so it survives the service worker being stopped
// between events and full page loads within the tab.
import type { PageLog, RecorderEvent } from "../shared/types";

const LIMITS = { console: 60, network: 120, steps: 40 } as const;
const MAX_AGE_MS = 20 * 60_000;
// Response copies are kept whole (redact.ts), but chrome.storage.session holds
// 10 MB for every tab together and the log is attached to reports. Past this
// much body text in one tab, the oldest copies are cut down to SHORT_BODY and
// marked cut, so the newest requests stay complete.
const BODY_BUDGET = 1_000_000;
const SHORT_BODY = 3000;
const key =(tabId: number) => `log:${tabId}`;

const memory = new Map<number, PageLog>();
const loading = new Map<number, Promise<PageLog>>();
const dirty = new Set<number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const empty = (): PageLog => ({ console: [], network: [], steps: [] });

function load(tabId: number): Promise<PageLog> {
  const inMemory = memory.get(tabId);
  if (inMemory) return Promise.resolve(inMemory);
  let pending = loading.get(tabId);
  if (!pending) {
    pending = chrome.storage.session.get(key(tabId)).then((stored) => {
      const log = memory.get(tabId) ?? (stored[key(tabId)] as PageLog | undefined) ?? empty();
      memory.set(tabId, log);
      loading.delete(tabId);
      return log;
    });
    loading.set(tabId, pending);
  }
  return pending;
}

export async function record(tabId: number, event: RecorderEvent): Promise<void> {
  const log = await load(tabId);
  if (event.kind === "console") {
    const { kind: _k, ...entry } = event;
    log.console.push(entry);
  } else if (event.kind === "network") {
    const { kind: _k, ...entry } = event;
    log.network.push(entry);
  } else if (event.kind === "step") {
    const { kind: _k, ...entry } = event;
    log.steps.push(entry);
  } else if (event.kind === "effects") {
    // What a click did, 1.5 s after it: onto its step.
    const step = [...log.steps].reverse().find((s) => s.t === event.t);
    if (!step) return;
    step.effects = event.effects;
  } else {
    return; // flow actions go to the flow being recorded, not the page log
  }
  prune(log);
  dirty.add(tabId);
  flushTimer ??= setTimeout(flush, 1000);
}

export async function read(tabId: number): Promise<PageLog> {
  const log = await load(tabId);
  prune(log);
  return structuredClone(log);
}

export async function forget(tabId: number): Promise<void> {
  await loading.get(tabId); // a read already under way would bring the old log back
  memory.delete(tabId);
  dirty.delete(tabId);
  await chrome.storage.session.remove(key(tabId));
}

function prune(log: PageLog): void {
  const oldest = Date.now() - MAX_AGE_MS;
  log.console = log.console.filter((e) => e.t >= oldest).slice(-LIMITS.console);
  log.network = log.network.filter((e) => e.t >= oldest).slice(-LIMITS.network);
  log.steps = log.steps.filter((e) => e.t >= oldest).slice(-LIMITS.steps);
  shortenOldBodies(log);
}

function shortenOldBodies(log: PageLog): void {
  let total = log.network.reduce((sum, e) => sum + (e.request?.length ?? 0) + (e.response?.length ?? 0), 0);
  for (const e of log.network) {
    if (total <= BODY_BUDGET) return;
    // Secrets were hidden before the copies were made (redact.ts), so cutting them is safe.
    if (e.response && e.response.length > SHORT_BODY) {
      total -= e.response.length - SHORT_BODY;
      e.response = e.response.slice(0, SHORT_BODY);
      e.responseCut = true;
    }
    if (e.request && e.request.length > SHORT_BODY) {
      total -= e.request.length - SHORT_BODY;
      e.request = e.request.slice(0, SHORT_BODY);
      e.requestCut = true;
    }
  }
}

async function flush(): Promise<void> {
  flushTimer = null;
  const items: Record<string, PageLog> = {};
  for (const tabId of dirty) {
    const log = memory.get(tabId);
    if (log) items[key(tabId)] = log;
  }
  dirty.clear();
  if (Object.keys(items).length) await chrome.storage.session.set(items).catch(() => undefined);
}

export const isFailedRequest = (status: number) => status === 0 || status >= 400;

// The latest console error's message, first line only (its stack is in the inspector).
export function lastError(log: PageLog): string | undefined {
  const latest = [...log.console].reverse().find((e) => e.level !== "warn");
  const line = latest?.message.split("\n")[0]?.replace(/^Uncaught\s+/, "").trim();
  return line ? (line.length > 200 ? `${line.slice(0, 199)}…` : line) : undefined;
}

export function counts(log: PageLog) {
  return {
    errors: log.console.filter((e) => e.level !== "warn").length,
    failedRequests: log.network.filter((e) => isFailedRequest(e.status)).length,
    steps: log.steps.length,
  };
}
