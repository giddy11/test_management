// src/background/capture.ts
// Taking a capture of the page being tested: a screenshot (what's visible, or
// the whole page), the browser and window details, what the recorder saw, and
// the session replay since recording was turned on. Saved in IndexedDB (see
// captureStore.ts) and opened in report.html#<id>.
//
// Screenshots need Chrome's activeTab grant (clicking the toolbar icon, the
// shortcut or the right-click menu; it lasts until the tab navigates) or the
// optional "all sites" access the tester can switch on in Settings so the
// side panel and the report page can take them too.
import { BROWSER } from "../shared/browser";
import type { CaptureReply, RetakeReply } from "../shared/messages";
import { saveCapture, getCapture, updateCapture } from "../shared/captureStore";
import type { Capture, EvidenceTarget, GuideContext, NetworkEntry, PageInfo, RunContext } from "../shared/types";
import type { ReplayChunk } from "../content/bridge";
import { read } from "./logs";
import { appendChunk, assemble } from "./replayStore";
import { isRecording } from "./sites";
import { forSite } from "./tabSite";

export interface CaptureOptions {
  guide?: GuideContext | null;
  run?: RunContext | null;
  evidenceFor?: EvidenceTarget | null;
  selectionText?: string | null;
  fullPage?: boolean;
}

export async function capture(tab: chrome.tabs.Tab, opts: CaptureOptions = {}): Promise<CaptureReply> {
  if (tab.id === undefined) return { ok: false, error: "No page to capture." };
  const url = tab.url ?? "";
  const capturable = /^https?:/i.test(url);

  // Nothing kept from a site this tab was on before comes into this report.
  if (capturable) await forSite(tab.id, url);

  // The replay first: it's the moments *before* the click that matter.
  const replayPromise = capturable ? replayFrom(tab.id, url) : Promise.resolve(null);
  const shot = capturable ? await screenshot(tab, Boolean(opts.fullPage)) : { dataUrl: null, fullPage: false, error: `${BROWSER} doesn't let extensions capture this kind of page.` };

  const [page, browser, recordedLog, recording, replay] = await Promise.all([
    capturable ? pageInfo(tab.id) : Promise.resolve(null),
    browserDescription(),
    read(tab.id),
    isRecording(url),
    replayPromise,
  ]);
  // Recording off for this site (or it found nothing yet): still attach what
  // failed, read from the page itself. Nobody should have to open the console.
  let log = recordedLog;
  let logFoundLater = false;
  if (capturable && !recordedLog.network.some((n) => n.status === 0 || n.status >= 400)) {
    const found = await failedRequestsOnPage(tab.id);
    if (found.length) {
      const seen = new Set(recordedLog.network.map((n) => `${n.method} ${n.url} ${n.status}`));
      const extra = found.filter((n) => !seen.has(`${n.method} ${n.url} ${n.status}`));
      log = { ...recordedLog, network: [...recordedLog.network, ...extra].sort((a, b) => a.t - b.t) };
      logFoundLater = !recording;
    }
  }

  const item: Capture = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    tabId: tab.id,
    url,
    title: tab.title ?? "",
    screenshot: shot.dataUrl,
    screenshotError: shot.error,
    fullPage: shot.fullPage,
    browser,
    page,
    log,
    recording,
    logFoundLater,
    guide: opts.guide ?? null,
    run: opts.run ?? null,
    evidenceFor: opts.evidenceFor ?? null,
    selectionText: opts.selectionText?.slice(0, 2000) ?? null,
    replay: replay?.json ?? null,
    replayInfo: replay ? { events: replay.events, seconds: replay.seconds } : null,
  };
  await saveCapture(item);

  await chrome.tabs.create({
    url: chrome.runtime.getURL(`report.html#${item.id}`),
    windowId: tab.windowId,
    index: tab.index + 1,
    openerTabId: tab.id,
  });
  return { ok: true, captureId: item.id };
}

// From the report page: take the screenshot again (visible part or whole
// page) from the tab the capture came from. That tab is brought to the front
// for a moment, because Chrome only screenshots the tab on show.
export async function retake(captureId: string, fullPage: boolean, reportTabId: number | undefined): Promise<RetakeReply> {
  const item = await getCapture(captureId);
  if (!item?.tabId) return { ok: false, error: "The page this capture came from isn't known any more." };
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(item.tabId);
  } catch {
    return { ok: false, error: "The tab you were testing in was closed." };
  }
  await chrome.tabs.update(tab.id!, { active: true });
  await sleep(350);
  const shot = await screenshot(tab, fullPage);
  if (reportTabId !== undefined) await chrome.tabs.update(reportTabId, { active: true }).catch(() => undefined);
  if (!shot.dataUrl) return { ok: false, error: shot.error ?? "Couldn't take the screenshot.", needsPermission: shot.needsPermission };
  await updateCapture(captureId, { screenshot: shot.dataUrl, screenshotError: null, fullPage: shot.fullPage });
  return { ok: true, fullPage: shot.fullPage, note: shot.note };
}

interface Shot {
  dataUrl: string | null;
  fullPage: boolean;
  error: string | null;
  needsPermission?: boolean;
  note?: string;
}

async function screenshot(tab: chrome.tabs.Tab, fullPage: boolean): Promise<Shot> {
  try {
    if (fullPage) return await fullPageScreenshot(tab);
    return { dataUrl: await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }), fullPage: false, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const needsPermission = /activeTab|all_urls|permission|Cannot access/i.test(message);
    return {
      dataUrl: null,
      fullPage: false,
      error: needsPermission ? `${BROWSER} only lets the extension screenshot a page right after you click its icon, use the shortcut or right-click the page.` : message,
      needsPermission,
    };
  }
}

// ── Full page: scroll, capture each screenful, stitch ────────────────────────

const MAX_CANVAS_PX = 16_000; // well inside Chrome's canvas limits
const CAPTURE_GAP_MS = 550; // Chrome allows two captureVisibleTab calls a second

async function fullPageScreenshot(tab: chrome.tabs.Tab): Promise<Shot> {
  const tabId = tab.id!;
  const [{ result: m } = { result: null }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const el = document.scrollingElement ?? document.documentElement;
      return { scrollHeight: el.scrollHeight, viewHeight: window.innerHeight, viewWidth: window.innerWidth, x: window.scrollX, y: window.scrollY, dpr: window.devicePixelRatio };
    },
  });
  if (!m) throw new Error("Couldn't measure the page.");
  if (m.scrollHeight <= m.viewHeight + 4) {
    const visible = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    return { dataUrl: visible, fullPage: false, error: null, note: "This page doesn't scroll (its content scrolls inside a panel), so the visible part was captured." };
  }

  const cssHeight = Math.min(m.scrollHeight, Math.floor(MAX_CANVAS_PX / m.dpr));
  const truncated = cssHeight < m.scrollHeight;
  let canvas: OffscreenCanvas | null = null;
  let ctx: OffscreenCanvasRenderingContext2D | null = null;
  let lastCapture = 0;

  try {
    for (let y = 0, i = 0; y < cssHeight; y += m.viewHeight, i++) {
      const [{ result: actualY } = { result: y }] = await chrome.scripting.executeScript({
        target: { tabId },
        args: [y, i > 0],
        func: (top: number, hideFixed: boolean) => {
          const w = window as Window & { __sd4uHidden?: [HTMLElement, string, string][] };
          window.scrollTo({ top, left: 0, behavior: "instant" as ScrollBehavior });
          // Fixed headers and floating buttons would repeat on every screenful:
          // keep them on the first one only.
          if (hideFixed && !w.__sd4uHidden) {
            w.__sd4uHidden = [];
            for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
              const position = getComputedStyle(el).position;
              if (position === "fixed" || position === "sticky") {
                w.__sd4uHidden.push([el, el.style.getPropertyValue("visibility"), el.style.getPropertyPriority("visibility")]);
                el.style.setProperty("visibility", "hidden", "important");
              }
            }
          }
          return window.scrollY;
        },
      });
      await sleep(Math.max(i === 0 ? 150 : 350, CAPTURE_GAP_MS - (Date.now() - lastCapture)));
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      lastCapture = Date.now();
      const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
      const scale = bitmap.width / m.viewWidth;
      if (!canvas) {
        canvas = new OffscreenCanvas(bitmap.width, Math.round(cssHeight * scale));
        ctx = canvas.getContext("2d");
      }
      ctx!.drawImage(bitmap, 0, Math.round((actualY ?? y) * scale));
      bitmap.close();
    }
  } finally {
    await chrome.scripting
      .executeScript({
        target: { tabId },
        args: [m.x, m.y],
        func: (x: number, y: number) => {
          const w = window as Window & { __sd4uHidden?: [HTMLElement, string, string][] };
          for (const [el, value, priority] of w.__sd4uHidden ?? []) {
            if (value) el.style.setProperty("visibility", value, priority);
            else el.style.removeProperty("visibility");
          }
          delete w.__sd4uHidden;
          window.scrollTo({ top: y, left: x, behavior: "instant" as ScrollBehavior });
        },
      })
      .catch(() => undefined);
  }

  const blob = await canvas!.convertToBlob({ type: "image/png" });
  return {
    dataUrl: await blobToDataUrl(blob),
    fullPage: true,
    error: null,
    note: truncated ? `The page is very long; the first ${cssHeight.toLocaleString()} pixels were captured.` : undefined,
  };
}

// ── Replay, page details, browser ────────────────────────────────────────────

// Everything kept for the tab since recording was turned on (replayStore.ts):
// first the batch the page hasn't sent yet, then the whole stretch.
async function replayFrom(tabId: number, url: string): Promise<{ json: string; events: number; seconds: number } | null> {
  // Only for a site that's being recorded: a tab that has moved on to another
  // site doesn't take the earlier site's replay with it.
  if (!(await isRecording(url))) return null;
  try {
    const reply = (await Promise.race([chrome.tabs.sendMessage(tabId, { type: "replay:get" }), sleep(5000).then(() => null)])) as { chunk: ReplayChunk | null } | null;
    if (reply?.chunk) await appendChunk(tabId, reply.chunk);
  } catch {
    /* no recorder on this page (it was open before recording was turned on): what was stored still counts */
  }
  const kept = await assemble(tabId).catch(() => null);
  return kept && kept.events > 1 ? kept : null;
}

// The requests on the page that came back with an error (4xx/5xx), from the
// browser's own timing records: works on any page the extension may touch
// (activeTab after a click on the icon, the shortcut or the right-click menu),
// with no recording set up beforehand. Only status codes the browser exposes
// are seen (a cross-site request without Timing-Allow-Origin reports 0, so
// those are skipped); response bodies and console errors aren't available.
async function failedRequestsOnPage(tabId: number): Promise<NetworkEntry[]> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: () => {
        type Timing = PerformanceResourceTiming & { responseStatus?: number };
        const entries = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")] as Timing[];
        // The timing records don't say the method: name the kind of request instead.
        const kind = (e: Timing) => (e.initiatorType === "fetch" ? "FETCH" : e.initiatorType === "xmlhttprequest" ? "XHR" : "GET");
        return entries
          .filter((e) => (e.responseStatus ?? 0) >= 400)
          .slice(-30)
          .map((e) => {
            let url = e.name;
            try {
              const u = new URL(e.name);
              url = `${u.origin}${u.pathname}`;
            } catch {
              /* keep as is */
            }
            return { t: Math.round(performance.timeOrigin + e.startTime), method: kind(e), url, status: e.responseStatus ?? 0, ms: Math.round(e.duration) };
          });
      },
    });
    return (result?.result as NetworkEntry[] | undefined) ?? [];
  } catch {
    return [];
  }
}

async function pageInfo(tabId: number): Promise<PageInfo | null> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        viewport: { width: window.innerWidth, height: window.innerHeight },
        screen: { width: window.screen.width, height: window.screen.height },
        devicePixelRatio: window.devicePixelRatio,
        language: navigator.language,
      }),
    });
    return (result?.result as PageInfo | undefined) ?? null;
  } catch {
    return null;
  }
}

interface UADataValues {
  platform?: string;
  platformVersion?: string;
  fullVersionList?: { brand: string; version: string }[];
}

// "Chrome 131 · Windows 11"
export async function browserDescription(): Promise<string> {
  const uaData = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<UADataValues>; platform: string } }).userAgentData;
  const values: UADataValues = (await uaData?.getHighEntropyValues(["platformVersion", "fullVersionList"]).catch(() => null)) ?? {};
  const platform = values.platform ?? uaData?.platform ?? "";

  const brands = values.fullVersionList ?? [];
  const known = ["Microsoft Edge", "Opera", "Brave", "Vivaldi", "Google Chrome", "Chromium"];
  const brand = known.map((name) => brands.find((b) => b.brand === name)).find(Boolean);
  const name = brand ? brand.brand.replace("Google ", "").replace("Microsoft ", "") : "Chrome";
  const version = brand?.version.split(".")[0] ?? navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? "";

  const major = Number(values.platformVersion?.split(".")[0] ?? 0);
  const os =
    platform === "Windows"
      ? major >= 13
        ? "Windows 11"
        : "Windows 10"
      : platform === "macOS"
        ? `macOS ${values.platformVersion?.split(".").slice(0, 2).join(".") ?? ""}`.trim()
        : platform || "Unknown OS";
  return `${name} ${version} · ${os}`.replace(/\s+/g, " ").trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
