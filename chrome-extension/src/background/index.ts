// src/background/index.ts
// The service worker: routes messages from the pages and content scripts,
// and owns the right-click menu, the keyboard shortcut, the badge and the
// desktop notifications.
import { PENDING_SITE_KEY, type Message, type Replies, type SiteStatus } from "../shared/messages";
import { onAuthChanged } from "../shared/api";
import { openInspector } from "../shared/openInspector";
import { STORE_PAGE } from "../shared/browser";
import { saveDraft } from "../shared/captureStore";
import { EVERY_SITE, getSettings, onSettingsChanged, sitePattern } from "../shared/settings";
import { scanAccessibility } from "./a11y";
import { refreshBadge } from "./badge";
import { checkLayout, layoutTabActivated, layoutTabClosed, recheckLayout, showAtWidth } from "./layoutCheck";
import { capture, retake } from "./capture";
import { clickShotClicked, clickShotsStartup, syncClickShots } from "./clickShots";
import { onDraftChange } from "../shared/flowVideoDraft";
import { handleExternal, startWebSignIn } from "./connect";
import { TIMEBOX_ALARM, addNote, discardSession, endSession, manualShot, sessionPageLoaded, sessionRecorderEvent, sessionWindowClosed, startSession, timeboxReached } from "./explore";
import { addFlowCheck, discardFlow, flowEvent, flowTabClosed, isRecordingFlow, startFlow, stopFlow } from "./flow";
import { counts, forget, lastError, read, record } from "./logs";
import { NOTIFY_ALARM, notificationClicked, notificationClosed, pollNotifications } from "./notify";
import { appendChunk, clearAllReplays, clearReplay, replayInfo } from "./replayStore";
import { activeSites, disableSite, dropEverySiteIfRevoked, enableSite, isRecordingNow, syncContentScripts } from "./sites";
import { forSite, tabClosed } from "./tabSite";

const MENU_ROOT = "servicedesk4u";
const MENU_REPORT = "report-bug";
const MENU_REPORT_FULL = "report-bug-full";
const MENU_FEATURE = "feature-from-selection";
const MENU_IT = "it-from-selection";
const MENU_GUIDES = "open-guides";
const MENU_A11Y = "check-accessibility";
const MENU_LAYOUT = "check-layout";
const MENU_INSPECT = "inspect-requests";
const BADGE_ALARM = "my-work";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const all: chrome.contextMenus.ContextType[] = ["page", "selection", "image", "link"];
    chrome.contextMenus.create({ id: MENU_ROOT, title: "ServiceDesk4u", contexts: all });
    chrome.contextMenus.create({ id: MENU_REPORT, parentId: MENU_ROOT, title: "Report a bug on this page", contexts: all });
    chrome.contextMenus.create({ id: MENU_REPORT_FULL, parentId: MENU_ROOT, title: "Report a bug (whole page screenshot)", contexts: ["page", "selection"] });
    chrome.contextMenus.create({ id: "sep-1", parentId: MENU_ROOT, type: "separator", contexts: ["selection"] });
    chrome.contextMenus.create({ id: MENU_FEATURE, parentId: MENU_ROOT, title: "New feature request from “%s”", contexts: ["selection"] });
    chrome.contextMenus.create({ id: MENU_IT, parentId: MENU_ROOT, title: "New IT request from “%s”", contexts: ["selection"] });
    chrome.contextMenus.create({ id: "sep-2", parentId: MENU_ROOT, type: "separator", contexts: ["page"] });
    chrome.contextMenus.create({ id: MENU_INSPECT, parentId: MENU_ROOT, title: "Inspect this page's requests (developers)", contexts: ["page"] });
    chrome.contextMenus.create({ id: MENU_A11Y, parentId: MENU_ROOT, title: "Check accessibility of this page", contexts: ["page"] });
    chrome.contextMenus.create({ id: MENU_LAYOUT, parentId: MENU_ROOT, title: "Check layout at phone, tablet and laptop widths", contexts: ["page"] });
    chrome.contextMenus.create({ id: MENU_GUIDES, parentId: MENU_ROOT, title: "Open the side panel", contexts: ["page"] });
  });
  void setUp();
});

chrome.runtime.onStartup.addListener(() => void setUp());

async function setUp(): Promise<void> {
  // Replays belong to the browser session they were recorded in.
  await clearAllReplays().catch(() => undefined);
  await chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 5 });
  await chrome.alarms.create(NOTIFY_ALARM, { periodInMinutes: 1 });
  await syncContentScripts().catch(() => undefined);
  await clickShotsStartup().catch(() => undefined);
  await refreshBadge();
  await pollNotifications();
}

// The flow video being recorded: the page script that takes a screenshot at each
// click is on only while it is (background/clickShots.ts).
onDraftChange((draft) => void syncClickShots(draft));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === BADGE_ALARM) void refreshBadge();
  if (alarm.name === NOTIFY_ALARM) void pollNotifications();
  if (alarm.name === TIMEBOX_ALARM) void timeboxReached();
});

// Also fires on every token refresh, so this mustn't reset the notification
// cursor (sign-in does that, in api.ts and connect.ts).
onAuthChanged(() => {
  void refreshBadge();
  void pollNotifications();
});
onSettingsChanged(() => {
  void syncContentScripts().catch(() => undefined);
  // Replays turned off: what was kept goes too.
  void getSettings().then((s) => (s.replay ? undefined : clearAllReplays()), () => undefined);
});

chrome.notifications.onClicked.addListener((id) => {
  if (id.startsWith("explore:")) chrome.notifications.clear(id);
  else void notificationClicked(id);
});
chrome.notifications.onClosed.addListener((id) => void notificationClosed(id));

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "report-bug" && tab) void capture(tab);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  switch (info.menuItemId) {
    case MENU_REPORT:
      void capture(tab, { selectionText: info.selectionText ?? null });
      break;
    case MENU_REPORT_FULL:
      void capture(tab, { selectionText: info.selectionText ?? null, fullPage: true });
      break;
    case MENU_FEATURE:
    case MENU_IT:
      void openCreate(info.menuItemId === MENU_FEATURE ? "feature" : "it", info.selectionText ?? "", tab.url ?? "", tab.title ?? "");
      break;
    case MENU_INSPECT:
      if (tab.id !== undefined) void openInspector(tab.id);
      break;
    case MENU_A11Y:
      void scanAccessibility(tab);
      break;
    case MENU_LAYOUT:
      void checkLayout(tab);
      break;
    case MENU_GUIDES:
      // sidePanel.open must run straight from the click, before any await.
      void chrome.sidePanel.open({ windowId: tab.windowId });
      break;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void forget(tabId);
  void clearReplay(tabId).catch(() => undefined);
  void tabClosed(tabId);
  void flowTabClosed(tabId);
  layoutTabClosed(tabId);
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status === "complete") void sessionPageLoaded(tab);
});
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  void chrome.tabs.get(tabId).then(sessionPageLoaded, () => undefined);
  layoutTabActivated(tabId, windowId);
});
chrome.windows.onRemoved.addListener((windowId) => void sessionWindowClosed(windowId));
chrome.permissions.onAdded.addListener(async (added) => {
  const pending = (await chrome.storage.session.get(PENDING_SITE_KEY))[PENDING_SITE_KEY] as { pattern: string; tabId?: number } | undefined;
  if (pending && added.origins?.includes(pending.pattern)) {
    await chrome.storage.session.remove(PENDING_SITE_KEY);
    await enableSite(pending.pattern, pending.tabId);
  } else {
    await syncContentScripts();
  }
});
chrome.permissions.onRemoved.addListener(() => void dropEverySiteIfRevoked().then(syncContentScripts));

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  // Only the extension's own pages and its content scripts can send these;
  // web pages can only reach onMessageExternal (below).
  if (sender.id !== chrome.runtime.id) return false;
  handle(message, sender).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true; // answering asynchronously
});

// The web app's /connect-extension page (externally_connectable). Nothing
// else is accepted from outside.
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  handleExternal(message, sender).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});

async function handle(message: Message, sender: chrome.runtime.MessageSender): Promise<Replies[Message["type"]]> {
  switch (message.type) {
    case "recorder:event":
      if (sender.tab?.id === undefined) return;
      if (message.event.kind === "flow") await flowEvent(sender.tab.id, message.event.action);
      else if (await isRecordingNow(sender.tab.url)) {
        const tabId = sender.tab.id;
        await forSite(tabId, sender.url ?? sender.tab.url, () => record(tabId, message.event));
        void sessionRecorderEvent(sender.tab, message.event);
      }
      return;
    case "clickshot:click":
      return clickShotClicked(sender, message.click);
    case "replay:chunk":
      // A page still open from before its site was turned off sends these too.
      if (sender.tab?.id !== undefined && (await isRecordingNow(sender.tab.url))) {
        const tabId = sender.tab.id;
        await forSite(tabId, sender.url ?? sender.tab.url, () => appendChunk(tabId, message.chunk));
      }
      return;
    case "capture": {
      const tab = message.tabId !== undefined ? await chrome.tabs.get(message.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) return { ok: false, error: "No page to capture." };
      return capture(tab, { guide: message.guide ?? null, run: message.run ?? null, evidenceFor: message.evidenceFor ?? null, fullPage: message.fullPage ?? false });
    }
    case "capture:retake":
      return retake(message.captureId, message.fullPage, sender.tab?.id);
    case "site:status":
      return siteStatus(message.tabId);
    case "log:clear":
      await forget(message.tabId);
      return;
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
    case "auth:web":
      return startWebSignIn();
    case "create:open":
      await openCreate(message.kind, message.selection ?? "", message.url ?? "", message.title ?? "");
      return;
    case "a11y:scan": {
      const tab = message.tabId !== undefined ? await chrome.tabs.get(message.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) return { ok: false, error: "No page to check." };
      return scanAccessibility(tab);
    }
    case "layout:check": {
      const tab = message.tabId !== undefined ? await chrome.tabs.get(message.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) return { ok: false, error: "No page to check." };
      return checkLayout(tab);
    }
    case "layout:recheck":
      return recheckLayout(message.scanId, message.width, sender.tab?.id);
    case "layout:show":
      return showAtWidth(message.tabId, message.width, message.phone, message.selector);
    case "flow:start": {
      const tab = message.tabId !== undefined ? await chrome.tabs.get(message.tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
      if (!tab) return { ok: false, error: "No page to record on." };
      return startFlow(tab);
    }
    case "flow:stop":
      return stopFlow();
    case "flow:discard":
      return discardFlow();
    case "flow:check":
      return addFlowCheck(message.kind, message.value);
    case "flow:query":
      return { on: await isRecordingFlow(sender.tab?.id) };
    case "explore:start":
      return startSession(message);
    case "explore:note":
      return addNote(message.kind, message.text, message.shot ?? false);
    case "explore:shot":
      return manualShot();
    case "explore:end":
      return endSession();
    case "explore:discard":
      return discardSession();
  }
}

async function openCreate(kind: "feature" | "it", selection: string, url: string, title: string): Promise<void> {
  const id = crypto.randomUUID();
  await saveDraft({ id, kind, selection: selection.slice(0, 4000), url, title, createdAt: Date.now() });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`create.html#${id}`) });
}

async function siteStatus(tabId: number): Promise<SiteStatus> {
  const tab = await chrome.tabs.get(tabId);
  const pattern = tab.url ? sitePattern(tab.url) : null;
  const restricted = !pattern || STORE_PAGE.test(tab.url ?? "");
  if (restricted) return { pattern: null, enabled: false, everywhere: false, counts: { errors: 0, failedRequests: 0, steps: 0 }, replay: false, replaySeconds: 0 };
  const [sites, settings] = await Promise.all([activeSites(), getSettings()]);
  const everywhere = sites.includes(EVERY_SITE);
  const enabled = everywhere || sites.includes(pattern);
  const replay = enabled && settings.replay;
  const kept = replay ? await replayInfo(tabId).catch(() => null) : null;
  const log = await read(tabId);
  return { pattern, enabled, everywhere, counts: counts(log), lastError: lastError(log), replay, replaySeconds: kept?.seconds ?? 0 };
}
