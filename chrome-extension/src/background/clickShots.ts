// src/background/clickShots.ts
// A screenshot at every click while a flow video is recorded, for the guide
// that sits beside the video (Scribe-style: each step is what was clicked and a
// picture of the page when it was).
//
// The recording tab sets the draft (shared/flowVideoDraft.ts) to "recording";
// this watches that. While a draft with `wantShots` is recording, a small
// content script (content/clickShot.ts) is on every page, and each press of
// the mouse comes here as a message. Only the background may take the picture
// (chrome.tabs.captureVisibleTab), and Chrome allows two a second, so they go
// one at a time with a gap, and a burst of clicks is thinned rather than made
// to pile up. Each picture is shrunk and kept in shared/clickShotStore.ts until
// the video is saved to the project and they go up with it.
//
// Limits, all by design: clicks in the page's top frame only (not inside
// iframes); only pages the extension may run on (http and https, with "all
// sites" access: the side panel asks for it when the box is ticked); clicks
// in the tab being looked at, which is what captureVisibleTab can see.
import { MAX_SHOTS_PER_RECORDING, countShots, pruneShots, putShot } from "../shared/clickShotStore";
import { type FlowVideoDraft, getDraft } from "../shared/flowVideoDraft";
import type { ClickShotInput } from "../shared/messages";
import { EVERY_SITE } from "../shared/settings";

const SCRIPT_ID = "sd4u-clickshot";
const SCRIPT_FILE = "content/clickShot.js";
const MATCHES = ["https://*/*", "http://*/*"];

// Chrome lets an extension take two screenshots a second; a little under that.
const GAP_MS = 550;
// A burst of clicks: the first few get their picture, the rest are skipped.
const MAX_WAITING = 3;
// Pictures are shrunk to this wide, and kept as JPEG: a few hundred KB at most.
const MAX_WIDTH = 1280;
const JPEG_QUALITY = 0.72;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Switching the content script on and off ──────────────────────────────────

let syncing: Promise<void> = Promise.resolve();

// Make the page script match the draft: on for a recording that wants shots,
// off otherwise. Safe to call as often as the draft changes.
export function syncClickShots(draft: FlowVideoDraft | null): Promise<void> {
  const wanted = Boolean(draft && draft.state === "recording" && draft.wantShots);
  syncing = syncing.then(() => apply(wanted), () => apply(wanted));
  return syncing;
}

async function apply(wanted: boolean): Promise<void> {
  try {
    const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })).length > 0;
    if (!wanted) {
      if (registered) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
      return;
    }
    // Without "all sites" access there is nothing to take pictures with: the
    // side panel asked for it before starting, so this is a revoked permission.
    if (!(await chrome.permissions.contains({ origins: [EVERY_SITE] }))) return;
    if (!registered) {
      await chrome.scripting.registerContentScripts([{ id: SCRIPT_ID, matches: MATCHES, js: [SCRIPT_FILE], runAt: "document_start", allFrames: false, persistAcrossSessions: false }]);
    }
    // Pages already open don't get a registered script until they load again.
    const tabs = await chrome.tabs.query({ url: MATCHES });
    await Promise.all(
      tabs.map((t) => (t.id === undefined ? undefined : chrome.scripting.executeScript({ target: { tabId: t.id }, files: [SCRIPT_FILE] }).catch(() => undefined)))
    );
  } catch {
    // The recording goes on without pictures; the panel says how many there are.
  }
}

// When the browser starts: a recording that was never saved left its pictures
// behind, and nothing is recording now.
export async function clickShotsStartup(): Promise<void> {
  const draft = await getDraft();
  await pruneShots(draft ? [draft.id] : []).catch(() => undefined);
  await syncClickShots(draft);
}

// ── A click ──────────────────────────────────────────────────────────────────

interface Job {
  draftId: string;
  tab: chrome.tabs.Tab;
  click: ClickShotInput;
}

const waiting: Job[] = [];
let working = false;
let lastTakenAt = 0;

// What the page's script is told: whether to go on listening.
export async function clickShotClicked(sender: chrome.runtime.MessageSender, click: ClickShotInput): Promise<{ active: boolean }> {
  const draft = await getDraft();
  if (!draft || draft.state !== "recording" || !draft.wantShots || draft.startedAt === undefined) return { active: false };
  const tab = sender.tab;
  if (!tab || tab.id === undefined || sender.frameId !== 0) return { active: true };
  if (waiting.length < MAX_WAITING) {
    waiting.push({ draftId: draft.id, tab, click });
    void pump();
  }
  return { active: true };
}

async function pump(): Promise<void> {
  if (working) return;
  working = true;
  try {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const wait = lastTakenAt + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastTakenAt = Date.now();
      await take(job).catch(() => undefined); // one picture failing doesn't stop the rest
    }
  } finally {
    working = false;
  }
}

async function take({ draftId, tab, click }: Job): Promise<void> {
  const draft = await getDraft();
  // Stopped, or another recording, while this waited.
  if (!draft || draft.id !== draftId || draft.state !== "recording" || draft.startedAt === undefined) return;
  if ((await countShots(draftId)) >= MAX_SHOTS_PER_RECORDING) return;
  // The window shows one tab; if the click was in another, it isn't what's on screen now.
  const now = await chrome.tabs.get(tab.id!);
  if (!now.active) return;

  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 85 });
  const { blob, width, height } = await shrink(dataUrl);
  const fraction = (n: number, of: number) => (of > 0 ? Math.min(1, Math.max(0, n / of)) : null);
  await putShot({
    id: crypto.randomUUID(),
    draftId,
    atMs: Math.max(0, Math.round(click.t - draft.startedAt)),
    x: fraction(click.x, click.vw),
    y: fraction(click.y, click.vh),
    label: click.label.slice(0, 200),
    pageUrl: click.url.slice(0, 2000),
    width,
    height,
    blob,
  });
}

// A screenshot of a 4K or high-density screen is several MB: this makes it a
// picture that is readable in a guide and small enough to send.
async function shrink(dataUrl: string): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  try {
    const scale = Math.min(1, MAX_WIDTH / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas to shrink the screenshot with.");
    ctx.drawImage(bitmap, 0, 0, width, height);
    return { blob: await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY }), width, height };
  } finally {
    bitmap.close();
  }
}
