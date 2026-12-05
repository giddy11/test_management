// modules/project/domain/projectPlaces.ts
// Where a project lives: the websites it runs on and the git repositories its
// code is in. The browser extension, the VS Code extension and the CLI use them
// to pick the right project, and to warn before something is filed in a
// project that doesn't list the site or repository it came from. The server
// uses the sites to keep "Run with AI" on the project's own websites.
//
// Stored normalised, so matching is a plain comparison:
//   site        host[:port], lower case, optionally "*." for every subdomain
//               ("app.example.com", "*.example.com", "localhost:3000"). A site
//               with no port matches any port on that host.
//   repository  host/path, lower case, without ".git" ("github.com/acme/portal"),
//               from any form of git remote (https, ssh, git@host:path).
//
// The VS Code extension (src/vscode/projectPlaces.ts) and the browser extension
// (src/shared/projectPlaces.ts) carry copies of the matching half: keep them in
// step with this file.

export const MAX_PROJECT_PLACES = 20;

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$|^\[[0-9a-f:.]+\]$/;
const IP = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// "https://App.Example.com/contacts" → "app.example.com". null if it isn't a
// web address.
export function normalizeSite(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  const wildcard = s.startsWith("*.");
  if (wildcard) s = s.slice(2);
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.replace(/\.$/, "");
  if (!HOST.test(host)) return null;
  // "*." needs a real domain under it: not "*.com", an IP or "*.localhost".
  if (wildcard && (!host.includes(".") || IP.test(host) || host.startsWith("["))) return null;
  return `${wildcard ? "*." : ""}${host}${u.port ? `:${u.port}` : ""}`;
}

// "git@github.com:Acme/Portal.git" or "https://github.com/acme/portal" →
// "github.com/acme/portal". null if it doesn't look like a repository.
export function normalizeRepository(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  let host: string;
  let path: string;
  const scp = s.match(/^[\w.-]+@([^:/\s]+):(?!\/\/)(.+)$/);
  if (scp) {
    host = scp[1]!;
    path = scp[2]!;
  } else {
    let u: URL;
    try {
      u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    } catch {
      return null;
    }
    if (!/^(https?|ssh|git|git\+ssh):$/.test(u.protocol)) return null;
    host = u.hostname;
    path = decodeURIComponent(u.pathname);
  }
  host = host.toLowerCase().replace(/\.$/, "");
  path = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
  if (!HOST.test(host) || (!host.includes(".") && host !== "localhost")) return null;
  // owner/repo at least (Azure DevOps and GitLab subgroups have more parts).
  if (path.split("/").filter(Boolean).length < 2 || /\s/.test(path)) return null;
  return `${host}/${path}`;
}

// Does this page address (or host[:port]) belong to one of the sites?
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
    const [siteHost, sitePort = ""] = splitPort(wildcard ? site.slice(2) : site);
    if (sitePort && sitePort !== port) return false;
    return host === siteHost || (wildcard && host.endsWith(`.${siteHost}`));
  });
}

// Is this git remote one of the repositories?
export function repositoryMatches(repositories: readonly string[], remote: string): boolean {
  const r = normalizeRepository(remote);
  return Boolean(r && repositories.includes(r));
}

function splitPort(hostPort: string): [string, string?] {
  const m = hostPort.match(/^(.*?)(?::(\d+))?$/)!;
  return [m[1]!, m[2]];
}
