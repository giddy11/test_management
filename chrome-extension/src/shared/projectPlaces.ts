// src/shared/projectPlaces.ts
// Does a page belong to a project's websites? A copy of the matching half of
// server/modules/project/domain/projectPlaces.ts (keep them in step): a site is
// "host[:port]", or "*.example.com" for every subdomain; a site with no port
// matches any port. The server stores them normalised.
//
// Used to warn before something is filed in a project that lists other
// websites (siteWarning / confirmSite). Picking the project in the first place
// is siteProject.ts.
import type { Project } from "./types";

export function siteMatches(sites: readonly string[], address: string): boolean {
  let host: string;
  let port: string;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`);
    host = u.hostname.toLowerCase().replace(/\.$/, "");
    port = u.port;
  } catch {
    return false;
  }
  return sites.some((site) => {
    const wildcard = site.startsWith("*.");
    const m = (wildcard ? site.slice(2) : site).match(/^(.*?)(?::(\d+))?$/)!;
    const siteHost = m[1]!;
    if (m[2] && m[2] !== port) return false;
    return host === siteHost || (wildcard && host.endsWith(`.${siteHost}`));
  });
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.host : null;
  } catch {
    return null;
  }
}

// "NovaTech Portal is for app.novatech.com, not shop.example.com…" when the
// project lists its websites and this page isn't on one of them; else null.
export function siteWarning(project: Pick<Project, "name" | "sites"> | undefined, url: string | undefined): string | null {
  if (!project?.sites?.length || !url) return null;
  const host = hostOf(url);
  if (!host || siteMatches(project.sites, url)) return null;
  const listed = project.sites.slice(0, 3).join(", ") + (project.sites.length > 3 ? ` and ${project.sites.length - 3} more` : "");
  return `${project.name} is for ${listed}, not ${host}. Check that it's the right project.`;
}

// Asks before filing in a project that lists other websites. true = go ahead.
export function confirmSite(project: Pick<Project, "name" | "sites"> | undefined, url: string | undefined): boolean {
  const warning = siteWarning(project, url);
  return !warning || confirm(`${warning}\n\nFile it in ${project!.name} anyway?`);
}
