// src/background/badge.ts
// The toolbar badge: how many open items are assigned to the signed-in person
// (tickets, bugs, feature requests, IT requests and testing guides), from
// GET /my-work/summary. Refreshed every few minutes and after sign-in.
import { getClient } from "../shared/api";
import { endpoints } from "../shared/settings";

export async function refreshBadge(): Promise<void> {
  const [{ environment }, client] = await Promise.all([endpoints(), getClient()]);
  const env = environment === "test" ? " (TEST)" : "";
  if (!client) {
    await chrome.action.setBadgeText({ text: "" });
    await chrome.action.setTitle({ title: `ServiceDesk4u${env} — signed out` });
    return;
  }
  try {
    const summary = await client.myWorkSummary();
    const open = summary.assigned.reduce((n, k) => n + k.open, 0);
    await chrome.action.setBadgeBackgroundColor({ color: environment === "test" ? "#C2410C" : "#1F52D6" });
    await chrome.action.setBadgeTextColor({ color: "#FFFFFF" });
    await chrome.action.setBadgeText({ text: open > 99 ? "99+" : open > 0 ? String(open) : "" });
    await chrome.action.setTitle({ title: `ServiceDesk4u${env} — ${open} open item${open === 1 ? "" : "s"} assigned to you` });
  } catch {
    // Offline or the server is waking up: keep the last count.
  }
}
