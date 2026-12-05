// src/background/sites.ts
// The sites the tester turned recording on for. Recording needs the site's
// host permission, which the popup asks Chrome for (Chrome shows its own
// prompt); the extension never asks for every site at once. For each such
// site two content scripts are registered to run at document_start, so the
// console errors and failed requests from page load onwards are there when a
// bug is reported.
import { BROWSER } from "../shared/browser";
import { DEFAULT_SETTINGS, endpointsOf, getSettings, sitePattern } from "../shared/settings";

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

export async function isRecording(url: string | undefined): Promise<boolean> {
  const pattern = url ? sitePattern(url) : null;
  return pattern ? (await activeSites()).includes(pattern) : false;
}

export async function enableSite(pattern: string, tabId?: number): Promise<{ ok: boolean; error?: string }> {
  if (!(await permitted(pattern))) return { ok: false, error: `${BROWSER} didn't give access to this site.` };
  const sites = await recordingSites();
  if (!sites.includes(pattern)) await chrome.storage.local.set({ [SITES_KEY]: [...sites, pattern] });
  await syncContentScripts();
  // Start on the open page now, so the tester needn't reload. (Errors from
  // before this moment are only caught after a reload.)
  if (tabId !== undefined) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/pageHook.js"], world: "MAIN" }).catch(() => undefined);
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/recorder.js"] }).catch(() => undefined);
  }
  return { ok: true };
}

export async function disableSite(pattern: string): Promise<void> {
  const sites = await recordingSites();
  await chrome.storage.local.set({ [SITES_KEY]: sites.filter((s) => s !== pattern) });
  // Give the permission back, unless the extension also needs that host to
  // reach ServiceDesk4u itself (a test server on localhost, say).
  const settings = await getSettings();
  const apiHosts = new Set(
    [endpointsOf({ ...settings, environment: "production" }).apiUrl, endpointsOf({ ...settings, environment: "test" }).apiUrl, DEFAULT_SETTINGS.apiUrl]
      .map(sitePattern)
      .filter(Boolean)
  );
  if (!apiHosts.has(pattern)) await chrome.permissions.remove({ origins: [pattern] }).catch(() => false);
  await syncContentScripts();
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
  const matches = await activeSites();
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [HOOK_ID, RECORDER_ID] });
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map((s) => s.id) });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([
    { id: HOOK_ID, matches, js: ["content/pageHook.js"], runAt: "document_start", world: "MAIN", allFrames: false, persistAcrossSessions: true },
    { id: RECORDER_ID, matches, js: ["content/recorder.js"], runAt: "document_start", allFrames: false, persistAcrossSessions: true },
  ]);
}
