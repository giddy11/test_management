// src/background/notify.ts
// Desktop notifications: the same notifications as the bell in the web app
// (a bug sent back to you, an SLA about to breach, an approval waiting), shown
// by Chrome even when no ServiceDesk4u tab is open.
//
// Polled once a minute from an alarm (a service worker can't hold a socket
// open). Only notifications newer than the last one seen are shown, and the
// first poll after install or sign-in only records where to start, so nobody
// gets a burst of old ones.
import type { AppNotification } from "../shared/types";
import { getClient } from "../shared/api";
import { endpoints, getSettings } from "../shared/settings";

export const NOTIFY_ALARM = "notifications";
const MAX_SHOWN = 3;
const seenKey = (apiUrl: string) => `notifySeen:${apiUrl}`;
const clickKey = (id: string) => `notif:${id}`;

// Ones that shouldn't disappear on their own: someone is waiting on you.
const URGENT = new Set(["sla_escalated", "sla_breached", "sla_warning", "service_request_approval"]);

export async function pollNotifications(): Promise<void> {
  const [settings, client, { apiUrl, appUrl }] = await Promise.all([getSettings(), getClient(), endpoints()]);
  if (!settings.notifications || !client) return;

  let items: AppNotification[];
  try {
    items = await client.notifications(20);
  } catch {
    return; // offline, or the server is waking up: try again next minute
  }
  const seen = (await chrome.storage.local.get(seenKey(apiUrl)))[seenKey(apiUrl)] as string | undefined;
  const newest = items.reduce((max, n) => (n.createdAt > max ? n.createdAt : max), seen ?? "");
  if (newest) await chrome.storage.local.set({ [seenKey(apiUrl)]: newest });
  if (!seen) return; // first look: just remember where we are

  const fresh = items.filter((n) => !n.read && n.createdAt > seen).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!fresh.length) return;

  // Chrome stacks notifications; more than a few at once is noise. Show the
  // latest ones and roll the rest into one.
  const shown = fresh.slice(-MAX_SHOWN);
  const rest = fresh.length - shown.length;
  for (const n of shown) {
    const id = `sd4u-${n.id}`;
    await chrome.storage.session.set({ [clickKey(id)]: { url: appUrl + linkFor(n), notificationId: n.id, apiUrl } });
    chrome.notifications.create(id, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: n.title.slice(0, 120),
      message: (n.body ?? "").slice(0, 300),
      contextMessage: "ServiceDesk4u",
      priority: URGENT.has(n.type) ? 2 : 0,
      requireInteraction: URGENT.has(n.type),
      silent: false,
    });
  }
  if (rest > 0) {
    const id = `sd4u-more-${Date.now()}`;
    await chrome.storage.session.set({ [clickKey(id)]: { url: `${appUrl}/dashboard`, notificationId: null, apiUrl } });
    chrome.notifications.create(id, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: `${rest} more notification${rest === 1 ? "" : "s"}`,
      message: "Open ServiceDesk4u to see them all.",
      contextMessage: "ServiceDesk4u",
    });
  }
}

// Start counting from now, e.g. after sign-in or switching environments.
export async function resetNotificationCursor(): Promise<void> {
  const { apiUrl } = await endpoints();
  await chrome.storage.local.remove(seenKey(apiUrl));
}

export async function notificationClicked(id: string): Promise<void> {
  const target = (await chrome.storage.session.get(clickKey(id)))[clickKey(id)] as { url: string; notificationId: string | null; apiUrl: string } | undefined;
  chrome.notifications.clear(id);
  if (!target) return;
  await chrome.storage.session.remove(clickKey(id));
  const tab = await chrome.tabs.create({ url: target.url });
  if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  if (target.notificationId) {
    const client = await getClient();
    if (client?.apiUrl === target.apiUrl) await client.markNotificationRead(target.notificationId).catch(() => undefined);
  }
}

export async function notificationClosed(id: string): Promise<void> {
  await chrome.storage.session.remove(clickKey(id));
}

// The same rules as the bell in the web app (NotificationBell.tsx linkFor).
function linkFor(n: AppNotification): string {
  const d = (n.data ?? {}) as Record<string, string | boolean | undefined>;
  if (typeof d.link === "string" && d.link.startsWith("/")) return d.link;
  if (n.type === "support_chat_message") return "/support-inbox";
  if (d.serviceRequestId) return `/requests/${d.serviceRequestId}`;
  if (d.support) return "/support";
  if (d.caseId && d.projectId && d.suiteId) return `/projects/${d.projectId}/suites/${d.suiteId}/cases/${d.caseId}`;
  if (d.runId && d.projectId) return `/projects/${d.projectId}/runs/${d.runId}`;
  if (d.requestId && d.projectId) return `/projects/${d.projectId}/feature-requests/${d.requestId}`;
  if (d.bugId && d.projectId) return `/projects/${d.projectId}/bugs/${d.bugId}`;
  if (d.feedbackId && d.projectId) return `/projects/${d.projectId}?tab=feedback`;
  if (d.projectId) return `/projects/${d.projectId}`;
  return "/dashboard";
}
