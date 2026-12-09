// src/background/explore.ts
// Exploratory testing sessions: a charter, a timebox, and a timeline of what
// happened in the window you test in: your notes (note / bug / question /
// idea), the steps the recorder writes down, pages opened, console errors,
// failed requests and screenshots. Ending it opens session.html.
//
// The session lives in chrome.storage.local while it runs (so a browser
// restart doesn't lose it) and moves to IndexedDB when it ends. Screenshots
// go straight to IndexedDB. Automatic screenshots need Chrome's permission to
// capture any page, which the side panel asks for when you start.
import { BROWSER, BROWSER_PAGES, STORE_NAME } from "../shared/browser";
import { putItem } from "../shared/captureStore";
import { browserDescription } from "./capture";
import type { ExploreSession, RecorderEvent, SessionEvent, SessionEventKind, SessionNoteKind } from "../shared/types";
import { clickOutcome, fromPageLog, outcomeBadge } from "../../../client/src/lib/browserLog";
import { read as readLog } from "./logs";

export const SESSION_KEY = "explore:active";
export const TIMEBOX_ALARM = "explore:timebox";
const MAX_EVENTS = 600; // steps, pages, errors and requests; notes are always kept
const MAX_NOTES = 300;
const MAX_SHOTS = 80;
const AUTO_SHOT_GAP_MS = 15_000; // at most one automatic screenshot per 15 s for errors

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export async function activeSession(): Promise<ExploreSession | null> {
  return ((await chrome.storage.local.get(SESSION_KEY))[SESSION_KEY] as ExploreSession | undefined) ?? null;
}
const save = (s: ExploreSession | null) => (s ? chrome.storage.local.set({ [SESSION_KEY]: s }) : chrome.storage.local.remove(SESSION_KEY));

const NOTE_KINDS = new Set<SessionEventKind>(["note", "bug", "question", "idea", "start", "end"]);
function push(s: ExploreSession, kind: SessionEventKind, text: string, extra: Partial<SessionEvent> = {}): SessionEvent | null {
  const isNote = NOTE_KINDS.has(kind);
  const notes = s.events.filter((e) => NOTE_KINDS.has(e.kind)).length;
  if ((isNote && notes >= MAX_NOTES) || (!isNote && s.events.length - notes >= MAX_EVENTS)) {
    s.dropped++;
    return null;
  }
  const event: SessionEvent = { id: crypto.randomUUID(), t: Date.now(), kind, text: text.slice(0, 2000), ...extra };
  s.events.push(event);
  return event;
}

export interface StartSessionInput {
  charter: string;
  timeboxMin: number;
  projectId: string | null;
  autoShots: boolean;
  windowId: number;
}

export function startSession(input: StartSessionInput): Promise<{ ok: boolean; error?: string; sessionId?: string }> {
  return serial(async () => {
    if (await activeSession()) return { ok: false, error: "A session is already running. End it first." };
    const charter = input.charter.trim().slice(0, 1000);
    if (!charter) return { ok: false, error: "Write a charter: what you'll explore, and what you're looking for." };
    const timeboxMin = Math.min(240, Math.max(5, Math.round(input.timeboxMin) || 30));
    const autoShots = input.autoShots && (await canScreenshot());
    const s: ExploreSession = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      endedAt: null,
      charter,
      timeboxMin,
      projectId: input.projectId,
      windowId: input.windowId,
      autoShots,
      events: [],
      shotCount: 0,
      dropped: 0,
      browser: await browserDescription(),
    };
    push(s, "start", charter);
    await save(s);
    await chrome.alarms.create(TIMEBOX_ALARM, { when: s.createdAt + timeboxMin * 60_000 });
    if (autoShots) void serial(() => shotInto(s.id, "page"));
    return { ok: true, sessionId: s.id };
  });
}

export const canScreenshot = () => chrome.permissions.contains({ origins: ["<all_urls>"] }).catch(() => false);

// Takes a screenshot of the session window's visible tab and stores it.
// Must run inside serial().
async function shotInto(sessionId: string, why: "note" | "page" | "error" | "manual", attachTo?: string): Promise<boolean> {
  const s = await activeSession();
  if (!s || s.id !== sessionId || s.windowId === null || s.shotCount >= MAX_SHOTS) return false;
  let dataUrl: string;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(s.windowId, { format: "jpeg", quality: 60 });
  } catch {
    return false; // a chrome:// page, the window minimised, no permission
  }
  const [tab] = await chrome.tabs.query({ active: true, windowId: s.windowId });
  const id = crypto.randomUUID();
  await putItem("shots", { id, createdAt: Date.now(), sessionId, url: tab?.url ?? "", dataUrl });
  const fresh = await activeSession();
  if (!fresh || fresh.id !== sessionId) return false;
  fresh.shotCount++;
  const target = attachTo ? fresh.events.find((e) => e.id === attachTo) : undefined;
  if (target) target.shotId = id;
  else push(fresh, "shot", why === "manual" ? "Screenshot" : why === "error" ? "Screenshot after an error" : "Screenshot", { shotId: id, url: tab?.url });
  await save(fresh);
  return true;
}

export function addNote(kind: SessionNoteKind, text: string, shot: boolean): Promise<{ ok: boolean; shot: boolean; error?: string }> {
  return serial(async () => {
    const s = await activeSession();
    if (!s) return { ok: false, shot: false, error: "No session is running." };
    const clean = text.trim();
    if (!clean) return { ok: false, shot: false, error: "Write the note first." };
    const [tab] = s.windowId !== null ? await chrome.tabs.query({ active: true, windowId: s.windowId }) : [];
    const event = push(s, kind, clean, { url: tab?.url });
    if (!event) return { ok: false, shot: false, error: `A session holds ${MAX_NOTES} notes.` };
    await save(s);
    const wantShot = shot || (s.autoShots && kind === "bug");
    const took = wantShot ? await shotInto(s.id, "note", event.id) : false;
    return { ok: true, shot: took };
  });
}

export function manualShot(): Promise<{ ok: boolean; error?: string }> {
  return serial(async () => {
    const s = await activeSession();
    if (!s) return { ok: false, error: "No session is running." };
    if (s.shotCount >= MAX_SHOTS) return { ok: false, error: `A session keeps ${MAX_SHOTS} screenshots.` };
    const ok = await shotInto(s.id, "manual");
    return ok ? { ok } : { ok, error: (await canScreenshot()) ? `${BROWSER} can't capture this page (a ${BROWSER_PAGES} or ${STORE_NAME} page, or the window is minimised).` : "Give the extension permission to capture pages (Start a session → automatic screenshots), or use the bug button." };
  });
}

let lastAutoShot = 0;

// From the recorder on any tab: kept when it's in the session's window.
export function sessionRecorderEvent(tab: chrome.tabs.Tab | undefined, event: RecorderEvent): Promise<void> {
  if (!tab || event.kind === "flow") return Promise.resolve();
  return serial(async () => {
    const s = await activeSession();
    if (!s || tab.windowId !== s.windowId) return;
    let kind: SessionEventKind | null = null;
    let text = "";
    if (event.kind === "effects") {
      // What a click did: onto its step, judged with the tab's requests and errors around it.
      const row = [...s.events].reverse().find((e) => e.kind === "step" && e.at === event.t);
      if (!row || tab.id === undefined) return;
      const log = fromPageLog(await readLog(tab.id));
      const step = log.steps.find((x) => x.t === event.t) ?? { t: event.t, text: row.text, effects: event.effects };
      const outcome = clickOutcome(log, step);
      if (!outcome.verdict) return;
      row.effect = { verdict: outcome.verdict, badge: outcomeBadge(outcome), facts: outcome.facts.map((f) => f.text) };
      await save(s);
      return;
    }
    if (event.kind === "step") {
      if (event.text.startsWith("Open ")) return; // pages come from tabs.onUpdated, with their title
      kind = "step";
      text = event.text;
    } else if (event.kind === "console" && event.level !== "warn") {
      kind = "error";
      text = event.message.replace(/\s*\n\s*/g, " ").slice(0, 500); // an error's stack frames on one line
    } else if (event.kind === "network" && (event.status === 0 || event.status >= 400)) {
      kind = "request";
      text = `${event.method} ${event.url} → ${event.status || event.error || "no response"}`;
    }
    if (!kind) return;
    const last = s.events.at(-1);
    if (last && last.kind === kind && last.text === text) return; // the same error in a loop
    push(s, kind, text, { url: tab.url, ...(event.kind === "step" ? { at: event.t } : {}) });
    await save(s);
    if (kind === "error" && s.autoShots && tab.active && Date.now() - lastAutoShot > AUTO_SHOT_GAP_MS) {
      lastAutoShot = Date.now();
      await shotInto(s.id, "error");
    }
  });
}

// A page finished loading in the session's window.
export function sessionPageLoaded(tab: chrome.tabs.Tab): Promise<void> {
  return serial(async () => {
    const s = await activeSession();
    if (!s || tab.windowId !== s.windowId || !tab.active || !tab.url || !/^https?:/i.test(tab.url)) return;
    const url = tab.url.split(/[?#]/)[0]!;
    const lastPage = [...s.events].reverse().find((e) => e.kind === "page");
    if (lastPage?.url === url) return;
    push(s, "page", tab.title ? `${tab.title}` : url, { url });
    await save(s);
    if (s.autoShots) {
      await new Promise((r) => setTimeout(r, 700)); // let it paint
      await shotInto(s.id, "page");
    }
  });
}

export function endSession(): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  return serial(async () => {
    const s = await activeSession();
    if (!s) return { ok: false, error: "No session is running." };
    s.endedAt = Date.now();
    push(s, "end", "Session ended");
    await putItem("sessions", s);
    await save(null);
    await chrome.alarms.clear(TIMEBOX_ALARM);
    await chrome.tabs.create({ url: chrome.runtime.getURL(`session.html#${s.id}`), ...(s.windowId !== null ? { windowId: s.windowId } : {}) }).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL(`session.html#${s.id}`) }));
    return { ok: true, sessionId: s.id };
  });
}

export function discardSession(): Promise<void> {
  return serial(async () => {
    await save(null);
    await chrome.alarms.clear(TIMEBOX_ALARM);
  });
}

export async function timeboxReached(): Promise<void> {
  const s = await activeSession();
  if (!s) return;
  chrome.notifications.create(`explore:${s.id}`, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon128.png"),
    title: `Time's up: ${s.timeboxMin} minutes`,
    message: `${s.charter.slice(0, 120)}\nWrap up and end the session from the side panel.`,
    priority: 1,
  });
}

// The session's window closed: end it so the timeline isn't lost.
export async function sessionWindowClosed(windowId: number): Promise<void> {
  const s = await activeSession();
  if (s && s.windowId === windowId) await endSession();
}
