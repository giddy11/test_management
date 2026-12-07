// src/background/sites.ts
// The sites the tester turned recording on for. Recording needs the site's
// host permission, which the popup asks Chrome for (Chrome shows its own
// prompt); the extension never asks for every site at once. For each such
// site two content scripts are registered to run at document_start, so the
// console errors and failed requests from page load onwards are there when a
// bug is reported.
import { BROWSER } from "../shared/browser";
import { DEFAULT_SETTINGS, EVERY_SITE, endpointsOf, getSettings, sitePattern } from "../shared/settings";
import { forget } from "./logs";
import { clearReplay } from "./replayStore";

const SITES_KEY = "recordingSites";
const HOOK_ID = "servicedesk4u-page-hook";
const RECORDER_ID = "servicedesk4u-recorder";

export async function recordingSites(): Promise<string[]> {
  return ((await chrome.storage.local.get(SITES_KEY))[SITES_KEY] as string[] | undefined) ?? [];
}

// Covered by a grant for that site, or by "all sites" if the tester gave it.
const permitted = (pattern: string) => chrome.permissions.contains({ origins: [pattern] }).catch(() => false);

// Sites that are both turned on and still permitted (the user can take the
// permission away in chrome://extensions at any time).
export async function activeSites(): Promise<string[]> {
  const sites = await recordingSites();
  const ok = await Promise.all(sites.map(permitted));
  return sites.filter((_, i) => ok[i]);
}

// On for this site, or for every site.
const covers = (sites: string[], pattern: string) => sites.includes(pattern) || sites.includes(EVERY_SITE);

export async function isRecording(url: string | undefined): Promise<boolean> {
  const pattern = url ? sitePattern(url) : null;
  return pattern ? covers(await activeSites(), pattern) : false;
}

export async function recordingEverywhere(): Promise<boolean> {
  return (await activeSites()).includes(EVERY_SITE);
}

// The same, for what arrives many times a second from the pages. A page that
// was open when its site was turned off keeps its scripts until it's reloaded,
// so what it sends is checked here and dropped.
let recent: { at: number; sites: string[] } | null = null;
export async function isRecordingNow(url: string | undefined): Promise<boolean> {
  const pattern = url ? sitePattern(url) : null;
  if (!pattern) return false;
  if (!recent || Date.now() - recent.at > 3000) recent = { at: Date.now(), sites: await activeSites() };
  return covers(recent.sites, pattern);
}

export async function enableSite(pattern: string, tabId?: number): Promise<{ ok: boolean; error?: string }> {
  if (!(await permitted(pattern))) return { ok: false, error: `${BROWSER} didn't give access to this site.` };
  const sites = await recordingSites();
  if (!sites.includes(pattern)) await chrome.storage.local.set({ [SITES_KEY]: [...sites, pattern] });
  recent = null;
  await syncContentScripts();
  // Start on the open page now, so the tester needn't reload. (Errors from
  // before this moment are only caught after a reload.)
  if (tabId !== undefined) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/pageHook.js"], world: "MAIN" }).catch(() => undefined);
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/recorder.js"] }).catch(() => undefined);
  }
  // Other open tabs of the site still run what they had when it was last turned
  // off: have them start a fresh replay too.
  await syncReplay(await chrome.tabs.query({ url: pattern }).catch(() => []), true);
  return { ok: true };
}

// Tells the recorder in each tab to stop its replay or begin a new one. A tab
// that has no recorder (it was open before recording was first turned on) just
// doesn't answer.
async function syncReplay(tabs: chrome.tabs.Tab[], on: boolean): Promise<void> {
  await Promise.all(tabs.map((tab) => (tab.id === undefined ? undefined : chrome.tabs.sendMessage(tab.id, { type: "replay:sync", on }).catch(() => undefined))));
}

export async function disableSite(pattern: string): Promise<void> {
  // Turning a site off starts the next recording from nothing: what this
  // site's tabs kept (the log and the replay) goes now, while the extension
  // still has the permission to find those tabs.
  const open = await chrome.tabs.query({ url: pattern }).catch(() => []);
  await Promise.all(open.flatMap((tab) => (tab.id === undefined ? [] : [forget(tab.id), clearReplay(tab.id).catch(() => undefined)])));
  await syncReplay(open, false);
  const sites = await recordingSites();
  await chrome.storage.local.set({ [SITES_KEY]: sites.filter((s) => s !== pattern) });
  recent = null;
  // Give the permission back, unless the extension also needs that host to
  // reach ServiceDesk4u itself (a test server on localhost, say). "All sites"
  // stays: it also lets screenshots work on any page, which has its own switch
  // in Settings.
  const settings = await getSettings();
  const apiHosts = new Set(
    [endpointsOf({ ...settings, environment: "production" }).apiUrl, endpointsOf({ ...settings, environment: "test" }).apiUrl, DEFAULT_SETTINGS.apiUrl]
      .map(sitePattern)
      .filter(Boolean)
  );
  if (pattern !== EVERY_SITE && !apiHosts.has(pattern)) await chrome.permissions.remove({ origins: [pattern] }).catch(() => false);
  await syncContentScripts();
}

// "All sites" access was taken away: forget the every-site choice too, so that
// granting it again later (for screenshots) doesn't quietly resume recording.
export async function dropEverySiteIfRevoked(): Promise<void> {
  const sites = await recordingSites();
  if (!sites.includes(EVERY_SITE) || (await permitted(EVERY_SITE))) return;
  await chrome.storage.local.set({ [SITES_KEY]: sites.filter((s) => s !== EVERY_SITE) });
  recent = null;
}

// Makes the registered content scripts match the active sites. Runs one at a
// time: the popup and permissions.onAdded can both ask at once, and two
// overlapping register calls fail on the duplicate script ids.
let syncing: Promise<void> = Promise.resolve();
export function syncContentScripts(): Promise<void> {
  syncing = syncing.then(syncNow, syncNow);
  return syncing;
}

async function syncNow(): Promise<void> {
  const sites = await activeSites();
  const matches = sites.includes(EVERY_SITE) ? ["https://*/*", "http://*/*"] : sites;
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [HOOK_ID, RECORDER_ID] });
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map((s) => s.id) });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([
    { id: HOOK_ID, matches, js: ["content/pageHook.js"], runAt: "document_start", world: "MAIN", allFrames: false, persistAcrossSessions: true },
    { id: RECORDER_ID, matches, js: ["content/recorder.js"], runAt: "document_start", allFrames: false, persistAcrossSessions: true },
  ]);
}
