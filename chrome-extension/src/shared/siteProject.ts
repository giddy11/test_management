// src/shared/siteProject.ts
// Page awareness: which project a site belongs to, so the extension picks it
// for you (bug reports, runs, guides, feature requests), and which bugs are
// already open on the page you're on.
//
// The project is picked for you, in this order (sitePick):
//   1. "listed": a project that lists this site on its page in the web app.
//   2. "remembered": the project you last picked or filed in on this host
//      (staging.client.com), stored as projectFor:<host>, the key v1's report
//      page already used.
//   3. "history": the project this site's recent bugs were filed in.
// 1 and 3 come from the server (GET /projects/match, only the host is sent),
// kept for 10 minutes per host. An older server without it just leaves 2.
import { type Client, getClient } from "./api";
import type { BugItem, ProjectMatch } from "./types";

const key = (host: string) => `projectFor:${host}`;
const matchKey = (host: string) => `projectMatch:${host}`;
const MATCH_TTL = 10 * 60_000;

export type ProjectPickReason = "listed" | "remembered" | "history";
export interface SitePick {
  projectId: string;
  reason: ProjectPickReason;
}

// What each reason looks like next to the picker.
export const PICK_REASON: Record<ProjectPickReason, string> = {
  listed: "Picked because this site is listed for the project",
  remembered: "The project you last used on this site",
  history: "Picked because this site's bugs are filed there",
};

async function detect(host: string): Promise<ProjectMatch | null> {
  const k = matchKey(host);
  try {
    const cached = (await chrome.storage.session.get(k))[k] as (ProjectMatch & { at: number }) | undefined;
    if (cached && Date.now() - cached.at < MATCH_TTL) return cached;
  } catch {
    /* no session storage here (a content script): ask the server */
  }
  const client = await getClient();
  if (!client) return null;
  try {
    const m = await client.matchProject(host);
    const found: ProjectMatch = { projectId: m?.projectId ?? null, source: m?.projectId ? m.source : null };
    await chrome.storage.session.set({ [k]: { ...found, at: Date.now() } }).catch(() => undefined);
    return found;
  } catch {
    return null; // offline, or a server without /projects/match
  }
}

export async function sitePick(url: string | undefined): Promise<SitePick | null> {
  const host = siteHost(url);
  if (!host) return null;
  const [found, remembered] = await Promise.all([detect(host), chrome.storage.local.get(key(host)).then((r) => r[key(host)] as string | undefined)]);
  if (found?.source === "listed" && found.projectId) return { projectId: found.projectId, reason: "listed" };
  if (remembered) return { projectId: remembered, reason: "remembered" };
  if (found?.projectId) return { projectId: found.projectId, reason: "history" };
  return null;
}

export function siteHost(url: string | undefined): string | null {
  if (!url || !/^https?:/i.test(url)) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

// The project for this page, picked as above. null: nothing to go on.
export async function siteProject(url: string | undefined): Promise<string | null> {
  return (await sitePick(url))?.projectId ?? null;
}

export async function setSiteProject(url: string | undefined, projectId: string | null): Promise<void> {
  const host = siteHost(url);
  if (!host) return;
  if (projectId) await chrome.storage.local.set({ [key(host)]: projectId });
  else await chrome.storage.local.remove(key(host));
}

// What a bug filed from this page has in it: the address without the scheme,
// query or fragment ("staging.app.com/contacts"). The extension writes it into
// the bug's environment line and its "Page:" line, so the server's
// searchBy=page finds both. A trailing slash is dropped so /contacts and
// /contacts/ match.
export function pageSearchText(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return `${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

// Open bugs already reported on this page, newest first. [] when unknown.
export async function bugsOnPage(client: Client, projectId: string, url: string): Promise<BugItem[]> {
  const text = pageSearchText(url);
  if (!text) return [];
  return client.bugsOnPage(projectId, text);
}
