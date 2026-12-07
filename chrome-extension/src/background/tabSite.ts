// src/background/tabSite.ts
// A tab's log and replay belong to the site they were recorded on. With
// recording on for every site, a tab that visited a bank and then an app would
// otherwise carry the bank's pages into a report about the app. So when a tab
// moves to another site, what was kept for it is thrown away first. The one
// exception: both sites were turned on one by one, as when testing an app that
// signs in on its own second domain.
import { sitePattern } from "../shared/settings";
import { forget } from "./logs";
import { clearReplay } from "./replayStore";
import { recordingSites } from "./sites";

const key = (tabId: number) => `site:${tabId}`;
const queues = new Map<number, Promise<void>>();

// Runs `store` for something that came from `url` in this tab. One at a time per
// tab, so nothing from the old site can slip in after it has been cleared.
export function forSite(tabId: number, url: string | undefined, store: () => Promise<void> = async () => {}): Promise<void> {
  const run = async () => {
    await moveTo(tabId, url);
    await store();
  };
  const next = (queues.get(tabId) ?? Promise.resolve()).then(run, run);
  queues.set(tabId, next);
  return next;
}

async function moveTo(tabId: number, url: string | undefined): Promise<void> {
  const site = url ? sitePattern(url) : null;
  if (!site) return;
  const kept = (await chrome.storage.session.get(key(tabId)))[key(tabId)] as string | undefined;
  if (kept === site) return;
  if (kept) {
    const chosen = await recordingSites();
    if (!(chosen.includes(kept) && chosen.includes(site))) {
      await forget(tabId);
      await clearReplay(tabId).catch(() => undefined);
    }
  }
  await chrome.storage.session.set({ [key(tabId)]: site });
}

export async function tabClosed(tabId: number): Promise<void> {
  queues.delete(tabId);
  await chrome.storage.session.remove(key(tabId));
}
