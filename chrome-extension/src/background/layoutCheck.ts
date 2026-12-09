// src/background/layoutCheck.ts
// Responsive layout check: shows the page you're on at several widths (by
// default 375, 768, 1024 and 1366 px; Settings can change them) without you
// resizing the window, looks for what breaks at each one, and opens
// layout.html with the results to review and file as bugs, the way the
// accessibility check does.
//
// The widths come from the debugger (Emulation.setDeviceMetricsOverride, the
// same thing DevTools' device toolbar uses), so the window itself doesn't
// change. With "phone" on in Settings, widths under PHONE_BELOW are emulated
// as a touch device that applies <meta name="viewport">. The browser shows its
// "started debugging this browser" bar while the debugger is attached; Cancel
// there stops it. The override is always cleared and the debugger detached,
// also on errors, and when the tab closes.
//
// The debugger is used three ways, one session per tab at a time:
//   - checkLayout: every width, then layout.html opens
//   - recheckLayout: one width again, from layout.html, updating the check
//   - showAtWidth: layout.html's "Show on page": the page at the problem's
//     width with the element outlined, until you switch tabs (or a minute)
//
// At each width, a scan runs in an isolated world (the page's own scripts
// can't see or change it) and finds:
//   - the page scrolling sideways, and the elements that stick out past the edge
//   - elements spilling out of their containers, and text cut off by overflow: hidden
//   - buttons, links and fields that are off-screen, cut off or covered
//   - interactive elements overlapping each other (each pair is its own problem)
//   - navigation menus with links cut off
//   - (phones) a page laid out wider than the phone, for want of a viewport tag
// and records, to compare across widths afterwards (compareWidths):
//   - short labels (buttons, links, tabs) that wrap at this width but not at the widest
//   - navigation menus that vanish with no menu button to open them
//   - landmarks, headings and controls that disappear at a width
// Intentional overlays (fixed and sticky headers, dialogs, tooltips, menus,
// popovers) are left out of the overlap and "covered" checks.
//
// Then the page is screenshotted from the top, a screen at a time, and
// stitched, with fixed and sticky elements hidden after the first screen so
// they don't repeat. Problems are outlined on that picture in layout.html.
import { STORE_PAGE } from "../shared/browser";
import { getItem, putItem } from "../shared/captureStore";
import { PHONE_BELOW, cleanLayoutWidths, getSettings } from "../shared/settings";
import type { A11yImpact, LayoutNode, LayoutProblem, LayoutProblemKind, LayoutRaw, LayoutScan, LayoutTracked, LayoutWidth } from "../shared/types";
import { browserDescription } from "./capture";

const MAX_NODES = 15; // per problem; the count of all of them is kept
const MAX_SCREENS = 8; // how far down the page hit-testing and the screenshot go, in screens
const MAX_SHOT_HEIGHT = 6000; // CSS px
const SETTLE_MS = 700; // after changing the width: media queries, resize handlers, transitions
const COMMAND_TIMEOUT_MS = 20_000;
const SHOW_FOR_MS = 60_000; // "Show on page" goes back to normal after this, if you haven't switched tabs
const ORDER: Record<A11yImpact, number> = { critical: 0, serious: 1, moderate: 2, minor: 3 };

export type LayoutReply = { ok: true; scanId: string } | { ok: false; error: string };

// ── What the in-page scan returns ───────────────────────────────────────────

interface RawProblem {
  key: string;
  kind: LayoutProblemKind;
  impact: A11yImpact;
  title: string;
  detail: string;
  nodes: LayoutNode[];
  nodeCount: number;
}

interface PageScan extends LayoutRaw {
  vw: number; // the layout viewport, CSS px
  vh: number;
  pageWidth: number;
  pageHeight: number;
  problems: RawProblem[];
}

// ── A debugger session on one tab ───────────────────────────────────────────

type Cdp = <T>(method: string, params?: object) => Promise<T>;
type EvalIn = <A, R>(fn: (arg: A) => R | Promise<R>, arg: A, cleanup?: boolean) => Promise<R>;

interface Session {
  tabId: number;
  windowId: number;
  purpose: "check" | "show";
  stop: string | null; // why it was stopped (the debugger detached, the tab closed)
  cdp: Cdp; // refuses once stopped
  raw: Cdp; // for putting things back, even once stopped
  evalIn: EvalIn;
  start: { x: number; y: number; vh: number };
  started: boolean; // start was read from the page, so the scroll position can be put back
  timer?: ReturnType<typeof setTimeout>;
}

const sessions = new Map<number, Session>();

chrome.debugger.onDetach.addListener((source, reason) => {
  const s = source.tabId === undefined ? undefined : sessions.get(source.tabId);
  if (s && !s.stop) s.stop = reason === "canceled_by_user" ? "The check was stopped from the debugging bar." : "The tab was closed or the page went away during the check.";
  if (s?.purpose === "show") {
    clearTimeout(s.timer);
    sessions.delete(s.tabId);
  }
});

export function layoutTabClosed(tabId: number): void {
  const s = sessions.get(tabId);
  if (s && !s.stop) s.stop = "The tab was closed during the check.";
  if (s?.purpose === "show") void stopShow(tabId);
}

// Switching to another tab in that window puts a shown page back to normal.
export function layoutTabActivated(tabId: number, windowId: number): void {
  for (const s of sessions.values()) if (s.purpose === "show" && s.windowId === windowId && s.tabId !== tabId) void stopShow(s.tabId);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const height = (vh: number) => Math.round(Math.min(1100, Math.max(500, vh || 800)));
const address = (url: string | undefined) => {
  try {
    const u = new URL(url ?? "");
    return `${u.origin}${u.pathname}`;
  } catch {
    return url ?? "";
  }
};

function withTimeout<T>(p: Promise<T>, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} took too long`)), COMMAND_TIMEOUT_MS))]);
}

function attachError(e: unknown): string {
  const text = message(e);
  if (/already attached/i.test(text)) return "Another tool is already debugging this tab (another extension, or an automated test). Close it and try again.";
  if (/cannot (access|attach)|chrome:\/\/|edge:\/\/|extensions? gallery|policy/i.test(text)) return "The browser doesn't let extensions check this page.";
  return `The check couldn't start: ${text}`;
}

// Attaches, opens an isolated world and hides the scrollbars (overlay
// scrollbars, as on phones and Macs: 375 means 375 px for the page). Throws
// an Error whose message is meant for people.
async function openSession(tab: chrome.tabs.Tab, purpose: Session["purpose"]): Promise<Session> {
  const tabId = tab.id!;
  const existing = sessions.get(tabId);
  if (existing?.purpose === "show") await stopShow(tabId);
  else if (existing) throw new Error("This page is already being checked. Its results open in a new tab when it's done.");
  const target: chrome.debugger.Debuggee = { tabId };
  try {
    await withTimeout(chrome.debugger.attach(target, "1.3"), "Starting the check");
  } catch (e) {
    throw new Error(attachError(e));
  }
  const raw: Cdp = <T>(method: string, params?: object) => withTimeout(chrome.debugger.sendCommand(target, method, params) as Promise<T>, method);
  const s: Session = {
    tabId,
    windowId: tab.windowId,
    purpose,
    stop: null,
    raw,
    cdp: async <T>(method: string, params?: object) => {
      if (s.stop) throw new Error(s.stop);
      return raw<T>(method, params);
    },
    evalIn: async () => undefined as never,
    start: { x: 0, y: 0, vh: 800 },
    started: false,
  };
  sessions.set(tabId, s);
  let contextId: number | undefined;
  s.evalIn = async <A, R>(fn: (arg: A) => R | Promise<R>, arg: A, cleanup = false): Promise<R> => {
    const reply = await (cleanup ? s.raw : s.cdp)<{ result: { value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", {
      expression: `(${fn.toString()})(${JSON.stringify(arg)})`,
      ...(contextId === undefined ? {} : { contextId }),
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description?.split("\n")[0] ?? reply.exceptionDetails.text);
    return reply.result.value as R;
  };
  try {
    try {
      const { frameTree } = await s.cdp<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
      ({ executionContextId: contextId } = await s.cdp<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "ServiceDesk4u layout check" }));
    } catch (e) {
      if (s.stop) throw e;
      contextId = undefined; // the page's own world still works
    }
    s.start = await s.evalIn(() => ({ x: window.scrollX, y: window.scrollY, vh: window.innerHeight }), null);
    s.started = true;
    await s.cdp("Emulation.setScrollbarsHidden", { hidden: true }).catch((e: unknown) => {
      if (s.stop) throw e;
    });
  } catch (e) {
    await closeSession(s);
    throw new Error(s.stop ?? `The check couldn't start: ${message(e)}`);
  }
  return s;
}

// Puts the page back as it was, whatever happened, and detaches.
async function closeSession(s: Session): Promise<void> {
  clearTimeout(s.timer);
  await s.raw("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
  await s.raw("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => undefined);
  await s.raw("Emulation.setScrollbarsHidden", { hidden: false }).catch(() => undefined);
  if (s.started) {
    await sleep(150);
    await s.evalIn(scrollForShot, { x: s.start.x, y: s.start.y, hideFixed: false }, true).catch(() => undefined);
  }
  await chrome.debugger.detach({ tabId: s.tabId }).catch(() => undefined);
  if (sessions.get(s.tabId) === s) sessions.delete(s.tabId);
}

async function setWidth(s: Session, width: number, viewportHeight: number, phone: boolean): Promise<boolean> {
  const mobile = phone && width < PHONE_BELOW;
  await s.cdp("Emulation.setDeviceMetricsOverride", { width, height: viewportHeight, deviceScaleFactor: 1, mobile });
  await s.cdp("Emulation.setTouchEmulationEnabled", mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }).catch((e: unknown) => {
    if (s.stop) throw e;
  });
  await sleep(SETTLE_MS);
  return mobile;
}

// One width: emulate it, scan, screenshot. Problems found by comparing widths
// are added later (compareWidths).
async function checkWidth(s: Session, width: number, viewportHeight: number, phone: boolean): Promise<LayoutWidth> {
  const result: LayoutWidth = { width, height: viewportHeight, phone: phone && width < PHONE_BELOW, viewportWidth: width, pageWidth: width, pageHeight: viewportHeight, screenshot: null, shotWidth: 0, shotHeight: 0, problems: [], checkedAt: Date.now() };
  try {
    const mobile = await setWidth(s, width, viewportHeight, phone);
    const scan = await s.evalIn(scanPage, { maxNodes: MAX_NODES, maxScreens: MAX_SCREENS, width, phone: mobile });
    const { vw, pageWidth, pageHeight, problems, labels, components, componentsCut, navs, hasMenuButton } = scan;
    Object.assign(result, { viewportWidth: vw, pageWidth, pageHeight, raw: { labels, components, componentsCut, navs, hasMenuButton } });
    result.problems = problems.map((p) => ({ id: `${width}:${p.kind}:${p.key}`, kind: p.kind, width, impact: p.impact, title: p.title, detail: p.detail, nodes: p.nodes, nodeCount: p.nodeCount }));
    const shot = await stitch(s, scan).catch((e: unknown) => {
      if (s.stop) throw e;
      return null; // the problems are still worth having without the picture
    });
    if (shot) Object.assign(result, { screenshot: shot.blob, shotWidth: shot.width, shotHeight: shot.height });
  } catch (e) {
    if (s.stop) throw e;
    result.error = message(e);
  }
  return result;
}

function checkable(tab: chrome.tabs.Tab | undefined | null): string | null {
  if (tab?.id === undefined || !tab.url || !/^https?:|^file:/i.test(tab.url)) return "Open the page you want to check first.";
  if (STORE_PAGE.test(tab.url)) return "The browser doesn't let extensions check this page.";
  return null;
}

// ── Checking every width ────────────────────────────────────────────────────

export async function checkLayout(tab: chrome.tabs.Tab): Promise<LayoutReply> {
  const refused = checkable(tab);
  if (refused) return { ok: false, error: refused };
  const settings = await getSettings();
  const widths = cleanLayoutWidths(settings.layoutWidths);
  let s: Session;
  try {
    s = await openSession(tab, "check");
  } catch (e) {
    return { ok: false, error: message(e) };
  }
  const results: LayoutWidth[] = [];
  let failed: string | null = null;
  try {
    for (const width of widths) results.push(await checkWidth(s, width, height(s.start.vh), settings.layoutPhone));
  } catch (e) {
    failed = s.stop ?? message(e);
  } finally {
    await closeSession(s);
  }
  if (failed) return { ok: false, error: failed };
  if (!results.some((r) => !r.error)) return { ok: false, error: `The check didn't run: ${results[0]?.error ?? "no widths to check"}` };

  const scan: LayoutScan = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    tabId: tab.id!,
    url: tab.url!,
    title: tab.title ?? "",
    browser: await browserDescription(),
    phone: settings.layoutPhone,
    widths: results,
  };
  compareWidths(scan.widths);
  await putItem("layouts", scan);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`layout.html#${scan.id}`), index: (tab.index ?? 0) + 1, openerTabId: tab.id });
  return { ok: true, scanId: scan.id };
}

// ── Checking one width again, from the report ───────────────────────────────

export async function recheckLayout(scanId: string, width: number, reportTabId?: number): Promise<{ ok: boolean; error?: string }> {
  const scan = await getItem<LayoutScan>("layouts", scanId).catch(() => undefined);
  if (!scan) return { ok: false, error: "This check has expired. Run it again from the extension's icon." };
  const tab = scan.tabId === null ? null : await chrome.tabs.get(scan.tabId).catch(() => null);
  if (!tab || address(tab.url) !== address(scan.url)) return { ok: false, error: "The page isn't open in its tab any more (or that tab went to another page). Open it and run a new check." };
  const refused = checkable(tab);
  if (refused) return { ok: false, error: refused };
  const old = scan.widths.find((w) => w.width === width);
  // The page has to be on screen to be drawn.
  await chrome.tabs.update(tab.id!, { active: true }).catch(() => undefined);
  let result: LayoutWidth | null = null;
  let failed: string | null = null;
  try {
    const s = await openSession(tab, "check");
    try {
      result = await checkWidth(s, width, old?.height ?? height(s.start.vh), scan.phone);
    } catch (e) {
      failed = s.stop ?? message(e);
    } finally {
      await closeSession(s);
    }
  } catch (e) {
    failed = message(e);
  }
  if (reportTabId !== undefined) await chrome.tabs.update(reportTabId, { active: true }).catch(() => undefined);
  if (failed || !result) return { ok: false, error: failed ?? "The check didn't run." };
  if (result.error) return { ok: false, error: `${width}px couldn't be checked: ${result.error}` };
  scan.widths = [...scan.widths.filter((w) => w.width !== width), result].sort((a, b) => a.width - b.width);
  compareWidths(scan.widths);
  await putItem("layouts", scan);
  return { ok: true };
}

// ── "Show on page" at the problem's width ───────────────────────────────────

export async function showAtWidth(tabId: number, width: number, phone: boolean, selector: string): Promise<{ ok: boolean; error?: string }> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const refused = checkable(tab);
  if (refused || !tab) return { ok: false, error: refused ?? "That page was closed." };
  await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  let s = sessions.get(tabId);
  if (s && s.purpose !== "show") return { ok: false, error: "That page is being checked right now. Try again when it's done." };
  try {
    s ??= await openSession(tab, "show");
    clearTimeout(s.timer);
    await setWidth(s, width, height(s.start.vh), phone);
    const found = await s.evalIn(highlight, { selector, width });
    if (found === "missing") {
      await stopShow(tabId);
      return { ok: false, error: `That element isn't on the page at ${width}px any more. The page may have changed since the check.` };
    }
    const shown = s;
    s.timer = setTimeout(() => void stopShow(shown.tabId), SHOW_FOR_MS);
    return found === "hidden" ? { ok: false, error: `The page is at ${width}px now, but that element is hidden there. The page may have changed since the check.` } : { ok: true };
  } catch (e) {
    await stopShow(tabId);
    return { ok: false, error: message(e) };
  }
}

async function stopShow(tabId: number): Promise<void> {
  const s = sessions.get(tabId);
  if (!s || s.purpose !== "show") return;
  sessions.delete(tabId);
  await s.evalIn(unhighlight, null, true).catch(() => undefined);
  await closeSession(s);
}

// Runs inside the page. Must be self-contained. Outlines the element at the
// emulated width, with a note saying how to go back.
function highlight(o: { selector: string; width: number }): "shown" | "hidden" | "missing" {
  const MARK = "data-sd4u-layout-show";
  for (const el of document.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
    const [outline, offset] = (el.getAttribute(MARK) ?? "|").split("|");
    el.style.outline = outline ?? "";
    el.style.outlineOffset = offset ?? "";
    el.removeAttribute(MARK);
  }
  let note = document.getElementById("sd4u-layout-show-note");
  if (!note) {
    note = document.createElement("div");
    note.id = "sd4u-layout-show-note";
    note.setAttribute("data-sd4u-agent", "");
    note.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:2147483647;pointer-events:none;background:#111827;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:6px 10px;border-radius:6px;box-shadow:0 2px 8px rgb(0 0 0/.3);max-width:calc(100% - 16px)";
    document.documentElement.append(note);
  }
  note.textContent = `ServiceDesk4u: this page at ${o.width}px wide. Switch tabs to go back.`;
  let el: HTMLElement | null = null;
  try {
    el = document.querySelector<HTMLElement>(o.selector);
  } catch {
    el = null;
  }
  if (!el) return "missing";
  el.setAttribute(MARK, `${el.style.outline}|${el.style.outlineOffset}`);
  el.style.setProperty("outline", "4px solid #e5322d", "important");
  el.style.setProperty("outline-offset", "2px", "important");
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  return r.width >= 1 && r.height >= 1 && el.checkVisibility() ? "shown" : "hidden";
}

function unhighlight(): void {
  const MARK = "data-sd4u-layout-show";
  for (const el of document.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
    const [outline, offset] = (el.getAttribute(MARK) ?? "|").split("|");
    el.style.outline = outline ?? "";
    el.style.outlineOffset = offset ?? "";
    el.removeAttribute(MARK);
  }
  document.getElementById("sd4u-layout-show-note")?.remove();
}

// ── The screenshot: a screen at a time from the top, stitched ───────────────

async function stitch(s: Session, scan: PageScan): Promise<{ blob: Blob; width: number; height: number }> {
  // Wider than the screen when the page scrolls sideways (up to twice as
  // wide), so what sticks out is in the picture too. In CSS px: a phone page
  // laid out wider than the phone is drawn at its layout size.
  const width = Math.round(Math.min(Math.max(scan.vw, scan.pageWidth), scan.vw * 2));
  const height = Math.round(Math.min(scan.pageHeight, MAX_SHOT_HEIGHT, scan.vh * MAX_SCREENS));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  let first = true;
  try {
    for (let y = 0; y < height; y += scan.vh) {
      for (let x = 0; x < width; x += scan.vw) {
        const at = await s.evalIn(scrollForShot, { x, y, hideFixed: !first });
        first = false;
        const { data } = await s.cdp<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 90 });
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        ctx.drawImage(bitmap, at.x, at.y, at.w, at.h);
        bitmap.close();
      }
    }
  } finally {
    await s.evalIn(scrollForShot, { x: 0, y: 0, hideFixed: false }, true).catch(() => undefined);
  }
  return { blob: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 }), width, height };
}

// Runs inside the page. Must be self-contained. Hides fixed and sticky
// elements (or shows them again), scrolls, and waits for the frame. Returns
// the part of the page on screen, in CSS px.
async function scrollForShot(o: { x: number; y: number; hideFixed: boolean }): Promise<{ x: number; y: number; w: number; h: number }> {
  const MARK = "data-sd4u-layout-hidden";
  const state = globalThis as unknown as { __sd4uHid?: boolean };
  if (o.hideFixed && !state.__sd4uHid) {
    state.__sd4uHid = true;
    for (const el of document.body?.querySelectorAll<HTMLElement>("*") ?? []) {
      const position = getComputedStyle(el).position;
      if (position !== "fixed" && position !== "sticky") continue;
      el.setAttribute(MARK, `${el.style.getPropertyValue("visibility")}|${el.style.getPropertyPriority("visibility")}`);
      el.style.setProperty("visibility", "hidden", "important");
    }
  } else if (!o.hideFixed) {
    state.__sd4uHid = false;
    for (const el of document.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
      const [value, priority] = (el.getAttribute(MARK) ?? "|").split("|");
      if (value) el.style.setProperty("visibility", value, priority ?? "");
      else el.style.removeProperty("visibility");
      el.removeAttribute(MARK);
    }
  }
  window.scrollTo({ left: o.x, top: o.y, behavior: "instant" });
  await new Promise<void>((resolve) => {
    let done = false;
    const end = () => {
      if (!done) (done = true), resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(end));
    setTimeout(end, 300);
  });
  const v = window.visualViewport;
  return v ? { x: v.pageLeft, y: v.pageTop, w: v.width, h: v.height } : { x: window.scrollX, y: window.scrollY, w: document.documentElement.clientWidth, h: window.innerHeight };
}

// ── Comparing the widths ────────────────────────────────────────────────────

// Works out the problems that need more than one width (wrapping, menus and
// parts that disappear) again from scratch, so it can run after one width is
// checked again. Then sorts each width's problems, worst first.
function compareWidths(results: LayoutWidth[]): void {
  for (const r of results) r.problems = r.problems.filter((p) => !p.compared);
  const done = results.filter((r) => r.raw && !r.error).map((r) => r.width); // ascending
  const raw = (w: number) => results.find((r) => r.width === w)!.raw!;
  const add = (w: number, p: Omit<LayoutProblem, "width" | "compared">) => results.find((r) => r.width === w)!.problems.push({ ...p, width: w, compared: true });
  const node = (t: LayoutTracked, note: string): LayoutNode => ({ selector: t.selector, label: t.label, html: t.html, note, rect: t.rect });
  const nodeList = (nodes: LayoutNode[]) => nodes.slice(0, MAX_NODES);

  if (done.length >= 2) {
    const widest = done[done.length - 1]!;

    // Short labels that fit on one line at the widest width but wrap here.
    const wide = new Map(raw(widest).labels.map((l) => [l.key, l]));
    for (const w of done.slice(0, -1)) {
      const wrapped = raw(w).labels.filter((l) => l.lines >= 2 && wide.get(l.key)?.lines === 1);
      if (!wrapped.length) continue;
      add(w, {
        id: `${w}:wrap`,
        kind: "wrap",
        impact: "minor",
        title: `${wrapped.length} button, link or tab label${wrapped.length === 1 ? " wraps" : "s wrap"} onto more lines`,
        detail: `On one line at ${widest}px, wrapped at ${w}px. Check they still read well and the buttons didn't grow out of shape or push others down.`,
        nodes: nodeList(wrapped.map((l) => node(l, `${l.lines} lines at ${w}px, 1 line at ${widest}px`))),
        nodeCount: wrapped.length,
      });
    }

    // Navigation that's gone as the page got narrower, with no menu button
    // to bring it back. (A phone-only menu hidden on wide screens is fine.)
    const navKeys = new Set(done.flatMap((w) => raw(w).navs.filter((n) => n.shown).map((n) => n.key)));
    for (const key of navKeys) {
      for (const w of done) {
        const here = raw(w).navs.find((n) => n.key === key);
        if (here?.shown || raw(w).hasMenuButton) continue;
        // Outline it where it can be seen: the nearest wider width that shows it.
        const ref = done.find((x) => x > w && raw(x).navs.some((n) => n.key === key && n.shown));
        const seen = ref === undefined ? undefined : raw(ref).navs.find((n) => n.key === key);
        if (!seen || ref === undefined) continue;
        add(w, {
          id: `${w}:nav-gone:${key}`,
          kind: "nav",
          impact: "critical",
          title: `${seen.label} disappears, with no menu button to open it`,
          detail: `At ${w}px this menu is hidden and there's no visible button to open it, so people can't get to the other pages. It shows at ${ref}px (outlined on that width's screenshot).`,
          nodes: [node(seen, `Visible at ${ref}px, hidden at ${w}px`)],
          nodeCount: 1,
          shotOf: ref,
        });
      }
    }

    // Components that vanish when the page gets narrower: reported at the
    // width they go, outlined on the next wider one where they still show.
    for (let i = 0; i < done.length - 1; i++) {
      const w = done[i]!;
      const wider = done[i + 1]!;
      const scan = raw(w);
      const was = raw(wider);
      const here = new Map(scan.components.map((c) => [c.key, c]));
      const shownHere = (key: string) => here.get(key)?.shown ?? scan.componentsCut;
      const gone = was.components.filter((c) => c.shown && !shownHere(c.key));
      const goneKeys = new Set(gone.map((c) => c.key));
      const outermost = gone.filter((c) => {
        for (let p = c.parent; p; p = was.components.find((x) => x.key === p)?.parent ?? null) if (goneKeys.has(p)) return false;
        return true;
      });
      if (!outermost.length) continue;
      // Shown again at a narrower width: a gap between two breakpoints, more likely a mistake.
      const comesBack = (key: string) => done.slice(0, i).some((x) => raw(x).components.some((c) => c.key === key && c.shown));
      const groups: [LayoutTracked[], boolean][] = [
        [outermost.filter((c) => comesBack(c.key)), true],
        [outermost.filter((c) => !comesBack(c.key)), false],
      ];
      for (const [list, isGap] of groups) {
        if (!list.length) continue;
        add(w, {
          id: `${w}:missing${isGap ? "-gap" : ""}`,
          kind: "missing",
          impact: isGap ? "moderate" : "minor",
          title: isGap ? `${list.length} part${list.length === 1 ? "" : "s"} of the page vanish${list.length === 1 ? "es" : ""} at ${w}px only` : `${list.length} part${list.length === 1 ? "" : "s"} of the page disappear${list.length === 1 ? "s" : ""} from ${w}px down`,
          detail: isGap
            ? `Shown at ${wider}px and at narrower widths, but not at ${w}px. That's usually a gap between two CSS breakpoints. Outlined on the ${wider}px screenshot, where they still show.`
            : `Shown at ${wider}px but hidden at ${w}px and narrower. Check that's on purpose and people on smaller screens can still do what these were for. Outlined on the ${wider}px screenshot.`,
          nodes: nodeList(list.map((c) => node(c, `Visible at ${wider}px, hidden at ${w}px`))),
          nodeCount: list.length,
          shotOf: wider,
        });
      }
    }
  }
  for (const r of results) r.problems.sort((a, b) => ORDER[a.impact] - ORDER[b.impact] || b.nodeCount - a.nodeCount);
}

// ── The scan, inside the page ───────────────────────────────────────────────

// Runs inside the page (an isolated world). Must be self-contained: it's sent
// as text.
async function scanPage(opts: { maxNodes: number; maxScreens: number; width: number; phone: boolean }): Promise<PageScan> {
  const de = document.documentElement;
  const body = document.body ?? de;
  const frame = () =>
    new Promise<void>((resolve) => {
      let done = false;
      const end = () => {
        if (!done) (done = true), resolve();
      };
      requestAnimationFrame(() => requestAnimationFrame(end));
      setTimeout(end, 300);
    });
  const scrollTo = (left: number, top: number) => window.scrollTo({ left, top, behavior: "instant" });

  const vw = de.clientWidth;
  const vh = window.innerHeight;
  // Scroll down once so lazy images and sections load, and measure after.
  const firstHeight = Math.max(de.scrollHeight, body.scrollHeight);
  for (let y = vh; y < Math.min(firstHeight, vh * opts.maxScreens); y += vh) {
    scrollTo(0, y);
    await frame();
  }
  scrollTo(0, 0);
  await frame();
  await new Promise((r) => setTimeout(r, 150));

  const pageWidth = Math.max(de.scrollWidth, body.scrollWidth);
  const pageHeight = Math.max(de.scrollHeight, body.scrollHeight);
  const problems: RawProblem[] = [];

  // ── 0. (Phones) laid out wider than the phone: no usable viewport tag ──
  if (opts.phone && vw > opts.width + 1) {
    const meta = document.querySelector<HTMLMetaElement>("meta[name='viewport' i]");
    problems.push({
      key: "viewport",
      kind: "viewport",
      impact: "serious",
      title: meta ? `The page is laid out ${vw}px wide on a ${opts.width}px phone` : `No mobile viewport tag: the page is laid out ${vw}px wide on a ${opts.width}px phone`,
      detail: `${meta ? `Its viewport tag (${(meta.content || "empty").slice(0, 120)}) doesn't fit the page to the screen` : "Without a viewport tag, phones lay the page out for a desktop"}, then shrink all of it to fit, so text is tiny and buttons are hard to tap. Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the page's <head>. The other problems at this width are measured on the shrunk page.`,
      nodes: [],
      nodeCount: 0,
    });
  }

  // ── Helpers ──
  const styles = new Map<Element, CSSStyleDeclaration>();
  const cs = (el: Element) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };
  const rects = new Map<Element, DOMRect>();
  const rectOf = (el: Element) => {
    let r = rects.get(el);
    if (!r) rects.set(el, (r = el.getBoundingClientRect()));
    return r;
  };
  const box = (el: Element) => {
    const r = rectOf(el);
    return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const shownMemo = new Map<Element, boolean>();
  const isShown = (el: Element) => {
    let v = shownMemo.get(el);
    if (v === undefined) {
      const r = rectOf(el);
      v = r.width >= 2 && r.height >= 2 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      shownMemo.set(el, v);
    }
    return v;
  };
  const upward = (test: (el: Element) => boolean) => {
    const memo = new Map<Element, boolean>();
    const f = (el: Element | null): boolean => {
      if (!el || el === de || el === body) return false;
      let v = memo.get(el);
      if (v === undefined) memo.set(el, (v = test(el) || f(el.parentElement)));
      return v;
    };
    return f;
  };
  const OVERLAY = "dialog, [role='dialog'], [role='alertdialog'], [aria-modal='true'], [role='tooltip'], [role='menu'], [role='listbox'], [popover], [data-sd4u-agent]";
  const INTERACTIVE =
    "a[href], button, input:not([type='hidden']), select, textarea, summary, [role='button'], [role='link'], [role='tab'], [role='menuitem'], [role='checkbox'], [role='radio'], [role='switch'], [role='combobox'], [contenteditable='true'], [contenteditable='']";
  const NAV = "nav, [role='navigation']";
  const COMPONENT =
    "header, footer, main, aside, form, [role='banner'], [role='main'], [role='contentinfo'], [role='complementary'], [role='search'], [role='form'], h1, h2, button, input:not([type='hidden']), select, textarea";
  const inOverlay = upward((el) => {
    const p = cs(el).position;
    return p === "fixed" || p === "sticky" || el.matches(OVERLAY);
  });
  const inPopup = upward((el) => el.matches(OVERLAY));
  const inFixed = upward((el) => cs(el).position === "fixed");
  const inNav = upward((el) => el.matches(NAV));
  const clipsX = upward((el) => cs(el).overflowX !== "visible");
  const scrolls = upward((el) => ["auto", "scroll"].includes(cs(el).overflowX));
  const ours = (el: Element) => Boolean(el.closest("[data-sd4u-agent]"));
  const hiddenFromPeople = (el: Element) => Boolean(el.closest("[aria-hidden='true'], [inert]"));
  const viewportClipsX = (() => {
    const clip = (v: string) => v === "hidden" || v === "clip";
    return clip(cs(de).overflowX) || (cs(de).overflowX === "visible" && clip(cs(body).overflowX));
  })();

  const goodId = (id: string) => /^[A-Za-z][\w-]*$/.test(id) && !/\d{3,}|[0-9a-f]{8,}/i.test(id);
  const selectors = new Map<Element, string>();
  const sel = (el: Element): string => {
    const known = selectors.get(el);
    if (known) return known;
    const parts: string[] = [];
    for (let cur: Element | null = el; cur && cur !== de; cur = cur.parentElement) {
      const node: Element = cur;
      if (goodId(node.id) && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.localName;
      const same = node.parentElement ? Array.from(node.parentElement.children).filter((c) => c.localName === node.localName) : [];
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      parts.unshift(part);
      if (node === body) break;
    }
    const s = parts.join(" > ");
    selectors.set(el, s);
    return s;
  };
  const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const big = (el: Element) => el.getElementsByTagName("*").length > 30;
  const nameOf = (el: Element): string => {
    const labelledBy = el.getAttribute("aria-labelledby");
    const name =
      squash(el.getAttribute("aria-label")) ||
      (labelledBy ? squash(labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ")) : "") ||
      (big(el) ? squash(el.querySelector("h1, h2, h3")?.textContent) : squash((el as HTMLElement).innerText ?? el.textContent)) ||
      squash(el.getAttribute("title")) ||
      squash(el.getAttribute("alt")) ||
      squash(el.getAttribute("placeholder")) ||
      (el instanceof HTMLInputElement && ["button", "submit", "reset"].includes(el.type) ? squash(el.value) : "") ||
      squash(el.querySelector("img[alt]")?.getAttribute("alt"));
    return name.length > 50 ? `${name.slice(0, 49)}…` : name;
  };
  const KIND: Record<string, string> = { a: "link", button: "button", input: "field", select: "dropdown", textarea: "text box", nav: "menu", header: "header", footer: "footer", main: "main content", aside: "sidebar", form: "form", h1: "heading", h2: "heading", summary: "toggle", img: "image", table: "table", label: "label", th: "column heading" };
  const labelOf = (el: Element) => {
    const role = el.getAttribute("role");
    const kind = (role && role !== "presentation" && role !== "none" ? role : null) ?? KIND[el.localName] ?? `<${el.localName}>`;
    const name = nameOf(el);
    return name ? `${kind} “${name}”` : el.id ? `${kind} #${el.id}` : kind;
  };
  const htmlOf = (el: Element) => {
    const attrs = Array.from(el.attributes)
      .slice(0, 6)
      .map((a) => ` ${a.name}="${a.value.length > 60 ? `${a.value.slice(0, 59)}…` : a.value}"`)
      .join("");
    const text = big(el) ? "…" : squash(el.textContent).slice(0, 80);
    return `<${el.localName}${attrs}>${text}</${el.localName}>`.slice(0, 300);
  };
  const nodeOf = (el: Element, note: string): LayoutNode => ({ selector: sel(el), label: labelOf(el), html: htmlOf(el), note, rect: box(el) });
  const px = (n: number) => `${Math.round(n)}px`;
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  // How much of it isn't cut off by ancestors with overflow: hidden, and by which.
  const visibleFraction = (el: Element): { f: number; by: Element | null } => {
    const r = rectOf(el);
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
    let by: Element | null = null;
    for (let a = el.parentElement; a && a !== body && a !== de; a = a.parentElement) {
      const s = cs(a);
      const cx = s.overflowX === "hidden" || s.overflowX === "clip";
      const cy = s.overflowY === "hidden" || s.overflowY === "clip";
      if (!cx && !cy) continue;
      const ar = rectOf(a);
      const before = Math.max(0, rr - l) * Math.max(0, b - t);
      if (cx) [l, rr] = [Math.max(l, ar.left), Math.min(rr, ar.right)];
      if (cy) [t, b] = [Math.max(t, ar.top), Math.min(b, ar.bottom)];
      if (!by && Math.max(0, rr - l) * Math.max(0, b - t) < before - 1) by = a;
    }
    const area = r.width * r.height;
    return { f: area ? (Math.max(0, rr - l) * Math.max(0, b - t)) / area : 1, by };
  };
  // Inside something that's entirely off-screen sideways: a closed drawer, on purpose.
  const offCanvas = (el: Element) => {
    for (let a = el.parentElement; a && a !== body && a !== de; a = a.parentElement) {
      const r = rectOf(a);
      if (r.width >= 1 && (r.right <= 0 || r.left >= Math.max(vw, pageWidth))) return true;
    }
    return false;
  };

  // ── What to look at ──
  const SKIP = new Set(["script", "style", "link", "meta", "noscript", "template", "br", "wbr", "option", "optgroup", "source", "track", "param", "title", "head"]);
  const elements = [body, ...Array.from(body.querySelectorAll("*")).slice(0, 15000)].filter(
    (el) => !SKIP.has(el.localName) && !(el instanceof SVGElement && el.localName !== "svg") && !ours(el)
  );
  const live = elements.filter((el) => {
    const r = rectOf(el);
    return r.width >= 1 && r.height >= 1;
  });
  const controls = live.filter((el) => el.matches(INTERACTIVE) && isShown(el) && !hiddenFromPeople(el)).slice(0, 1500);

  // ── 1. Sideways scrolling, and what sticks out ──
  const culprits: Element[] = [];
  for (const el of live) {
    const r = rectOf(el);
    if (r.right <= vw + 1) continue;
    // Entirely past the edge of a page that hides overflow: a closed drawer, on purpose.
    if (viewportClipsX && r.left >= vw) continue;
    if (inFixed(el) || clipsX(el.parentElement) || !isShown(el)) continue;
    let p = el.parentElement;
    while (p && p !== body && p !== de && rectOf(p).width < 1) p = p.parentElement;
    if (p && p !== de && el !== body && rectOf(p).right > vw + 1) continue; // its container sticks out too: that one's listed
    culprits.push(el);
  }
  culprits.sort((a, b) => rectOf(b).right - rectOf(a).right);
  const reach = Math.max(viewportClipsX ? vw : pageWidth, ...culprits.map((el) => rectOf(el).right));
  if (reach > vw + 1) {
    const why = (el: Element) => {
      const s = cs(el);
      const r = rectOf(el);
      const bits = [`reaches ${px(r.right)}, ${px(r.right - vw)} past the ${px(vw)} screen`];
      if (s.minWidth.endsWith("px") && parseFloat(s.minWidth) > vw) bits.push(`min-width: ${s.minWidth}`);
      if (s.whiteSpace === "nowrap" || s.whiteSpace === "pre") bits.push(`its text doesn't wrap (white-space: ${s.whiteSpace})`);
      if (["img", "video", "iframe", "canvas", "embed", "object"].includes(el.localName)) bits.push(`a ${el.localName} wider than the screen`);
      if (s.display === "table" || el.localName === "table") bits.push("a table that can't get any narrower");
      if (s.position === "absolute") bits.push("positioned absolutely");
      return cap(bits.join("; "));
    };
    problems.push({
      key: "page",
      kind: "hscroll",
      impact: "serious",
      title: viewportClipsX ? `Content is cut off at the right edge (${px(reach)} of content in ${px(vw)})` : `The page scrolls sideways (${px(reach)} wide in a ${px(vw)} screen)`,
      detail: viewportClipsX
        ? `Content reaches ${px(reach)} but the page hides anything past ${px(vw)} (overflow-x: hidden on <html> or <body>), so people can't scroll to it.${culprits.length ? " These elements stick out past the right edge." : ""}`
        : `People have to scroll sideways to see the whole page.${culprits.length ? " These elements stick out past the right edge; the dashed line on the screenshot is the edge of the screen." : " The extension couldn't tell which element causes it (it may be inside a frame or shadow DOM)."}`,
      nodes: culprits.slice(0, opts.maxNodes).map((el) => nodeOf(el, why(el))),
      nodeCount: culprits.length,
    });
  }

  // ── 2. Elements spilling out of their containers ──
  const spill: LayoutNode[] = [];
  const spilled: Element[] = [];
  let spillCount = 0;
  for (const el of live) {
    if (el === body) continue;
    const s = cs(el);
    if (s.position === "absolute" || s.position === "fixed" || s.float !== "none" || s.display === "inline" || s.display === "contents") continue;
    if ([s.marginLeft, s.marginRight, s.marginTop, s.marginBottom].some((m) => m.startsWith("-"))) continue; // pulled out on purpose
    let p = el.parentElement;
    while (p && p !== body && p !== de && (rectOf(p).width < 1 || ["inline", "contents"].includes(cs(p).display))) p = p.parentElement;
    if (!p || p === body || p === de) continue;
    const ps = cs(p);
    const r = rectOf(el);
    const pr = rectOf(p);
    const sides: [string, number][] = [
      ["right", ps.overflowX === "visible" ? r.right - pr.right : 0],
      ["left", ps.overflowX === "visible" ? pr.left - r.left : 0],
      ["bottom", ps.overflowY === "visible" ? r.bottom - pr.bottom : 0],
    ];
    const [side, by] = sides.sort((a, b) => b[1] - a[1])[0]!;
    if (by <= 2) continue;
    if (!isShown(el) || hiddenFromPeople(el) || culprits.some((c) => c === el || c.contains(el)) || spilled.some((x) => x.contains(el))) continue;
    spillCount++;
    if (spilled.length < 40) spilled.push(el);
    if (spill.length < opts.maxNodes) spill.push(nodeOf(el, `Sticks out of ${labelOf(p)} (${sel(p)}) by ${px(by)} at the ${side}`));
  }
  if (spillCount) {
    problems.push({
      key: "spill",
      kind: "overflow",
      impact: "moderate",
      title: `${spillCount} element${spillCount === 1 ? " spills" : "s spill"} out of ${spillCount === 1 ? "its container" : "their containers"}`,
      detail: "Each one is bigger than the box it's in, so it runs over the box's edge and onto whatever is next to it.",
      nodes: spill,
      nodeCount: spillCount,
    });
  }

  // ── 3. Text cut off by overflow: hidden (without an ellipsis) ──
  const cut: LayoutNode[] = [];
  let cutCount = 0;
  const range = document.createRange();
  for (const el of live) {
    const s = cs(el);
    const cx = s.overflowX === "hidden" || s.overflowX === "clip";
    const cy = s.overflowY === "hidden" || s.overflowY === "clip";
    if ((!cx && !cy) || s.textOverflow === "ellipsis" || (s.webkitLineClamp && s.webkitLineClamp !== "none")) continue;
    const texts = Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim().length > 1);
    if (!texts.length || !isShown(el) || hiddenFromPeople(el)) continue;
    const r = rectOf(el);
    const inner = { left: r.left + el.clientLeft, top: r.top + el.clientTop, right: r.left + el.clientLeft + el.clientWidth, bottom: r.top + el.clientTop + el.clientHeight };
    let hidden = 0;
    for (const t of texts) {
      range.selectNodeContents(t);
      for (const tr of range.getClientRects()) {
        if (cx) hidden = Math.max(hidden, tr.right - inner.right, inner.left - tr.left);
        if (cy) hidden = Math.max(hidden, tr.bottom - inner.bottom);
      }
    }
    if (hidden <= 1) continue;
    cutCount++;
    if (cut.length < opts.maxNodes) cut.push(nodeOf(el, `${px(hidden)} of its text is hidden (overflow: hidden, no ellipsis)`));
  }
  if (cutCount) {
    problems.push({
      key: "cut-text",
      kind: "clipped-text",
      impact: "moderate",
      title: `Text is cut off in ${cutCount} place${cutCount === 1 ? "" : "s"}`,
      detail: "The text doesn't fit its box and the rest is hidden, with nothing to show it's been cut (no “…”).",
      nodes: cut,
      nodeCount: cutCount,
    });
  }

  // ── 4. Overlapping interactive elements (each pair its own problem) ──
  const overlapItems = controls
    .filter((el) => !inOverlay(el) && cs(el).pointerEvents !== "none" && visibleFraction(el).f > 0)
    .map((el) => ({ el, r: rectOf(el) }))
    .sort((a, b) => a.r.left - b.r.left);
  const pairs: { a: Element; b: Element; w: number; h: number; x: number; y: number; top: Element | null }[] = [];
  let pairCount = 0;
  for (let i = 0; i < overlapItems.length; i++) {
    const a = overlapItems[i]!;
    for (let j = i + 1; j < overlapItems.length && overlapItems[j]!.r.left < a.r.right; j++) {
      const b = overlapItems[j]!;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w < 3 || h < 3) continue;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (w * h < 0.15 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) continue;
      pairCount++;
      if (pairs.length < 30) pairs.push({ a: a.el, b: b.el, w, h, x: Math.max(a.r.left, b.r.left) + w / 2 + window.scrollX, y: Math.max(a.r.top, b.r.top) + h / 2 + window.scrollY, top: null });
    }
  }

  // ── 5. Hit-testing, a screen at a time: what's covered, and which of a pair is on top ──
  const covered = new Map<Element, Element>();
  type Probe = { x: number; y: number; used?: boolean; done: (top: Element | null) => void };
  const probes: Probe[] = [];
  for (const el of controls) {
    if (inOverlay(el) || inNav(el)) continue;
    const b = box(el);
    probes.push({
      x: b.x + b.w / 2,
      y: b.y + b.h / 2,
      done: (top) => {
        if (!top || el.contains(top) || top.contains(el) || ours(top) || inOverlay(top)) return;
        if (top.closest("label") && (top.closest("label") as HTMLLabelElement).control === el) return;
        if (top.closest(INTERACTIVE)) return; // another control: the overlap check reports that
        covered.set(el, top);
      },
    });
  }
  for (const pair of pairs) probes.push({ x: pair.x, y: pair.y, done: (top) => void (pair.top = top) });
  probes.sort((p, q) => p.y - q.y);
  const limit = Math.min(pageHeight, vh * opts.maxScreens);
  for (let y = 0; y < limit && probes.some((p) => !p.used); y += vh) {
    scrollTo(0, y);
    const sy = window.scrollY;
    for (const p of probes) {
      if (p.used || p.y < sy || p.y >= sy + vh || p.x < 0 || p.x >= vw) continue;
      p.used = true;
      p.done(document.elementFromPoint(p.x, p.y - sy));
    }
  }
  scrollTo(0, 0);
  rects.clear(); // positions are page-relative again from here

  for (const pair of pairs) {
    const onTop = pair.top ? (pair.a.contains(pair.top) ? pair.a : pair.b.contains(pair.top) ? pair.b : null) : null;
    const under = onTop === pair.a ? pair.b : onTop === pair.b ? pair.a : null;
    const size = `${px(pair.w)} × ${px(pair.h)}`;
    problems.push({
      key: `${sel(pair.a)}|${sel(pair.b)}`,
      kind: "overlap",
      impact: "serious",
      title: `${cap(labelOf(pair.a))} and ${labelOf(pair.b)} overlap`,
      detail: `Two controls sit on top of each other (${size}), so a tap or click there can hit the wrong one.${onTop && under ? ` ${cap(labelOf(onTop))} is on top: ${labelOf(under)} can only be clicked around it.` : ""}`,
      nodes: [nodeOf(pair.a, `Overlaps ${labelOf(pair.b)} by ${size}`), nodeOf(pair.b, `Overlaps ${labelOf(pair.a)} by ${size}`)],
      nodeCount: 2,
    });
  }
  if (pairCount > pairs.length) {
    problems.push({ key: "more-overlaps", kind: "overlap", impact: "serious", title: `…and ${pairCount - pairs.length} more overlapping pairs`, detail: "Only the first 30 pairs are listed. Fix those and check again.", nodes: [], nodeCount: 0 });
  }

  // ── 6. Controls that can't be reached: off-screen, cut off or covered ──
  const unreachable: LayoutNode[] = [];
  let unreachableCount = 0;
  for (const el of controls) {
    if (inNav(el) || inPopup(el) || offCanvas(el)) continue;
    const r = rectOf(el);
    const offLeft = Math.max(0, -r.left - window.scrollX);
    const offRight = Math.max(0, r.right + window.scrollX - vw);
    let note = "";
    if (offLeft / r.width >= 0.25) note = r.right <= 0 ? "Entirely off the left edge of the screen, where you can't scroll" : `${px(offLeft)} of it is off the left edge of the screen, where you can't scroll`;
    else if (offRight / r.width >= 0.25)
      note = inFixed(el)
        ? "Fixed in place past the right edge of the screen, so scrolling doesn't bring it into view"
        : viewportClipsX
          ? "Past the right edge of the screen, and the page can't scroll sideways"
          : "Past the right edge of the screen: you have to scroll sideways to find it";
    else {
      const { f, by } = visibleFraction(el);
      if (f > 0.01 && f < 0.75 && by) note = `Only ${Math.round(f * 100)}% of it shows: ${labelOf(by)} (${sel(by)}) cuts it off with overflow: hidden`;
      else {
        const top = covered.get(el);
        if (top) note = `Covered by ${labelOf(top)} (${sel(top)}), so it can't be clicked`;
      }
    }
    if (!note) continue;
    unreachableCount++;
    if (unreachable.length < opts.maxNodes) unreachable.push(nodeOf(el, note));
  }
  if (unreachableCount) {
    problems.push({
      key: "unreachable",
      kind: "unreachable",
      impact: "serious",
      title: `${unreachableCount} button${unreachableCount === 1 ? ", link or field is" : "s, links or fields are"} hard or impossible to reach`,
      detail: "Off the screen, partly cut off, or covered by something else, so people can't see or click them.",
      nodes: unreachable,
      nodeCount: unreachableCount,
    });
  }

  // ── 7. Navigation menus ──
  const onScreen = (el: Element) => {
    const r = rectOf(el);
    return r.right > 0 && r.left < vw && r.bottom > 0;
  };
  const TOGGLE_NAME = /\bmenu\b|navigation|☰|≡/i;
  const TOGGLE_CLASS = /hamburger|burger|menu-?toggle|nav-?toggle|navbar-toggler|menu-?(button|btn|icon|trigger)|toggle-?(menu|nav)/i;
  const hasMenuButton = controls.some((c) => {
    if (inPopup(c) || !onScreen(c)) return false;
    const controlsId = c.getAttribute("aria-controls");
    const target = controlsId ? document.getElementById(controlsId) : null;
    if (target && (target.matches(NAV) || target.querySelector(NAV) || target.closest(NAV))) return true;
    const cls = typeof c.className === "string" ? c.className : "";
    return TOGGLE_NAME.test(`${nameOf(c)} ${c.getAttribute("aria-label") ?? ""}`) || TOGGLE_CLASS.test(`${cls} ${c.id}`);
  });
  const navEls = Array.from(document.querySelectorAll(NAV))
    .filter((n) => !ours(n) && !n.parentElement?.closest(NAV))
    .slice(0, 6);
  const navs: PageScan["navs"] = [];
  for (const nav of navEls) {
    const links = Array.from(nav.querySelectorAll(INTERACTIVE)).filter((l) => isShown(l) && !hiddenFromPeople(l));
    const shown = isShown(nav) && onScreen(nav) && !offCanvas(nav) && links.some(onScreen);
    const navName = nameOf(nav);
    const label = navName ? `The “${navName}” menu` : nav.closest("header, [role='banner']") ? "The header menu" : nav.closest("footer, [role='contentinfo']") ? "The footer menu" : "A navigation menu";
    navs.push({ key: sel(nav), selector: sel(nav), label, html: htmlOf(nav), rect: box(nav), shown });
    if (!shown) continue;
    // A row of links that scrolls (overflow: auto) is fine; ones hidden for good aren't.
    const cutLinks = links
      .filter((l) => !scrolls(l.parentElement) && !offCanvas(l))
      .map((l) => {
        const r = rectOf(l);
        if (r.left < -1) return { l, note: "Off the left edge of the screen, where you can't scroll" };
        if (r.right > vw + 1) return { l, note: viewportClipsX || inFixed(l) ? "Off the right edge of the screen, and scrolling doesn't bring it into view" : "Past the right edge: you have to scroll sideways to find it" };
        const { f, by } = visibleFraction(l);
        return f < 0.75 && by ? { l, note: f <= 0.01 ? `Hidden by ${labelOf(by)} (${sel(by)}), which cuts it off` : `Only ${Math.round(f * 100)}% of it shows: ${labelOf(by)} cuts it off` } : null;
      })
      .filter((x): x is { l: Element; note: string } => Boolean(x));
    if (!cutLinks.length) continue;
    problems.push({
      key: `nav:${sel(nav)}`,
      kind: "nav",
      impact: "serious",
      title: `${label} doesn't fit: ${cutLinks.length} of ${links.length} link${links.length === 1 ? " is" : "s are"} cut off`,
      detail: "Some of the menu's links are off the screen or hidden by the menu's own box, and there's no way to scroll to them.",
      nodes: cutLinks.slice(0, opts.maxNodes).map(({ l, note }) => nodeOf(l, note)),
      nodeCount: cutLinks.length,
    });
  }

  // ── 8. What to compare across widths ──
  const lineCount = (el: Element): number => {
    const mids: number[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent ?? "").trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) mids.push(r.top + r.height / 2);
    }
    mids.sort((a, b) => a - b);
    const gap = (parseFloat(cs(el).fontSize) || 16) * 0.6;
    let lines = 0;
    let last = -Infinity;
    for (const m of mids) if (m - last > gap) (lines++, (last = m));
    return lines;
  };
  const labels: PageScan["labels"] = [];
  for (const el of live) {
    if (labels.length >= 600) break;
    if (!(el.matches(INTERACTIVE) || el.matches("th, label, [role='tab']")) || el.matches("input, select, textarea") || !isShown(el)) continue;
    const text = squash(el.textContent);
    if (text.length < 2 || text.length > 40) continue;
    labels.push({ key: sel(el), selector: sel(el), label: labelOf(el), html: htmlOf(el), rect: box(el), lines: lineCount(el) });
  }
  const componentEls = elements.filter((el) => el.matches(COMPONENT) && !inNav(el) && !inPopup(el) && !hiddenFromPeople(el));
  const components: PageScan["components"] = componentEls.slice(0, 500).map((el) => {
    const parent = el.parentElement?.closest(COMPONENT) ?? null;
    return { key: sel(el), selector: sel(el), label: labelOf(el), html: htmlOf(el), rect: box(el), shown: isShown(el) && !offCanvas(el), parent: parent ? sel(parent) : null };
  });

  return { vw, vh, pageWidth, pageHeight, problems, labels, components, componentsCut: componentEls.length > 500, navs, hasMenuButton };
}
