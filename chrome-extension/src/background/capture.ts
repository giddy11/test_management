// src/background/capture.ts
// Taking a capture of the page being tested: a screenshot of what's visible,
// the browser and window details, and what the recorder saw. It's saved in
// chrome.storage.session and opened in report.html#<id>, where the tester
// marks up the screenshot and writes the bug.
//
// The screenshot needs Chrome's activeTab grant, which comes from clicking
// the toolbar icon, the keyboard shortcut or the right-click menu. A capture
// started from the side panel may not have it; then the report page offers
// to take the screenshot another way.
import type { CaptureReply } from "../shared/messages";
import type { Capture, GuideContext, PageInfo } from "../shared/types";
import { read } from "./logs";
import { isRecording } from "./sites";

const INDEX_KEY = "captures";
const KEEP = 3; // screenshots are big; storage.session holds 10 MB in all

export async function capture(tab: chrome.tabs.Tab, opts: { guide?: GuideContext | null; selectionText?: string | null } = {}): Promise<CaptureReply> {
  if (tab.id === undefined) return { ok: false, error: "No page to capture." };
  const url = tab.url ?? "";
  const capturable = /^https?:/i.test(url);

  let screenshot: string | null = null;
  let screenshotError: string | null = null;
  if (capturable) {
    try {
      screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    } catch (e) {
      screenshotError = e instanceof Error ? e.message : String(e);
    }
  } else {
    screenshotError = "Chrome doesn't let extensions capture this kind of page.";
  }

  const [page, browser, log, recording] = await Promise.all([
    capturable ? pageInfo(tab.id) : Promise.resolve(null),
    browserDescription(),
    read(tab.id),
    isRecording(url),
  ]);

  const item: Capture = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    tabId: tab.id,
    url,
    title: tab.title ?? "",
    screenshot,
    screenshotError,
    browser,
    page,
    log,
    recording,
    guide: opts.guide ?? null,
    selectionText: opts.selectionText?.slice(0, 2000) ?? null,
  };

  try {
    await save(item);
  } catch {
    // Too big for session storage (a very large screen): keep the rest.
    await save({ ...item, screenshot: null, screenshotError: "The screenshot was too large to keep." });
  }

  await chrome.tabs.create({
    url: chrome.runtime.getURL(`report.html#${item.id}`),
    windowId: tab.windowId,
    index: tab.index + 1,
    openerTabId: tab.id,
  });
  return { ok: true, captureId: item.id };
}

async function save(item: Capture): Promise<void> {
  const index = ((await chrome.storage.session.get(INDEX_KEY))[INDEX_KEY] as string[] | undefined) ?? [];
  const next = [...index.filter((id) => id !== item.id), item.id];
  const dropped = next.slice(0, Math.max(0, next.length - KEEP));
  if (dropped.length) await chrome.storage.session.remove(dropped.map((id) => `capture:${id}`));
  await chrome.storage.session.set({ [`capture:${item.id}`]: item, [INDEX_KEY]: next.slice(-KEEP) });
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
    return null; // no access to the page (no activeTab grant from the side panel)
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
