// src/shared/siteProject.ts
// Page awareness: which project a site belongs to, so the extension picks it
// for you (bug reports, runs, guides, feature requests), and which bugs are
// already open on the page you're on.
//
// The project is remembered per host (staging.client.com), learned when you
// file something from a site and changeable from the popup. Stored as
// projectFor:<host>, the key v1's report page already used.
import type { Client } from "./api";
import type { BugItem } from "./types";

const key = (host: string) => `projectFor:${host}`;

export function siteHost(url: string | undefined): string | null {
  if (!url || !/^https?:/i.test(url)) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export async function siteProject(url: string | undefined): Promise<string | null> {
  const host = siteHost(url);
  if (!host) return null;
  return ((await chrome.storage.local.get(key(host)))[key(host)] as string | undefined) ?? null;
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
