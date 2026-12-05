// src/background/index.ts
// The service worker: routes messages from the pages and content scripts,
// and owns the right-click menu, the keyboard shortcut and the badge.
import { PENDING_SITE_KEY, type Message, type Replies, type SiteStatus } from "../shared/messages";
import { onAuthChanged } from "../shared/api";
import { sitePattern } from "../shared/settings";
import { refreshBadge } from "./badge";
import { capture } from "./capture";
import { counts, forget, read, record } from "./logs";
import { activeSites, disableSite, enableSite, syncContentScripts } from "./sites";

const MENU_REPORT = "report-bug";
const MENU_GUIDES = "open-guides";
const ALARM = "my-work";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_REPORT, title: "Report a bug on this page", contexts: ["page", "selection", "image", "link"] });
    chrome.contextMenus.create({ id: MENU_GUIDES, title: "Open testing guides", contexts: ["page"] });
  });
  void setUp();
});

chrome.runtime.onStartup.addListener(() => void setUp());

async function setUp(): Promise<void> {
  await chrome.alarms.create(ALARM, { periodInMinutes: 5 });
  await syncContentScripts().catch(() => undefined);
  await refreshBadge();
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) void refreshBadge();
});

onAuthChanged(() => void refreshBadge());

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "report-bug" && tab) void capture(tab);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === MENU_REPORT) void capture(tab, { selectionText: info.selectionText ?? null });
  // sidePanel.open must run straight from the click, before any await.
  if (info.menuItemId === MENU_GUIDES) void chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.tabs.onRemoved.addListener((tabId) => void forget(tabId));
chrome.permissions.onAdded.addListener(async (added) => {
  const pending = (await chrome.storage.session.get(PENDING_SITE_KEY))[PENDING_SITE_KEY] as { pattern: string; tabId?: number } | undefined;
  if (pending && added.origins?.includes(pending.pattern)) {
    await chrome.storage.session.remove(PENDING_SITE_KEY);
    await enableSite(pending.pattern, pending.tabId);
  } else {
    await syncContentScripts();
  }
});
chrome.permissions.onRemoved.addListener(() => void syncContentScripts());

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  // Only the extension's own pages and its content scripts can send these;
  // web pages can't reach chrome.runtime.onMessage without externally_connectable.
  if (sender.id !== chrome.runtime.id) return false;
  handle(message, sender).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true; // answering asynchronously
});

async function handle(message: Message, sender: chrome.runtime.MessageSender): Promise<Replies[Message["type"]]> {
  switch (message.type) {
    case "recorder:event":
      if (sender.tab?.id !== undefined) await record(sender.tab.id, message.event);
      return;
    case "capture": {
      const tab = message.tabId !== undefined ? await chrome.tabs.get(message.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) return { ok: false, error: "No page to capture." };
      return capture(tab, { guide: message.guide ?? null });
    }
    case "site:status":
      return siteStatus(message.tabId);
    case "site:enable":
      return enableSite(message.pattern, message.tabId);
    case "site:disable":
      await disableSite(message.pattern);
      return { ok: true };
    case "sites:list":
      return activeSites();
    case "badge:refresh":
      await refreshBadge();
      return;
  }
}

async function siteStatus(tabId: number): Promise<SiteStatus> {
  const tab = await chrome.tabs.get(tabId);
  const pattern = tab.url ? sitePattern(tab.url) : null;
  const restricted = !pattern || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com)\//.test(tab.url ?? "");
  if (restricted) return { pattern: null, enabled: false, counts: { errors: 0, failedRequests: 0, steps: 0 } };
  const enabled = (await activeSites()).includes(pattern);
  return { pattern, enabled, counts: counts(await read(tabId)) };
}
