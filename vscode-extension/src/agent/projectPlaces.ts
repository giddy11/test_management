// src/agent/projectPlaces.ts
// Picks the ServiceDesk4u project for a code folder from its git remotes, for
// the VS Code panels (src/vscode/projectPlaces.ts adds the "are you sure?"
// dialog) and the CLI. A project that lists one of the folder's repositories
// (on its page in the web app) is the one; otherwise the last one used.
//
// normalizeRepository is a copy of server/modules/project/domain/projectPlaces.ts
// (the browser extension carries the site half): keep them in step.
import { execFile } from "node:child_process";

export interface PlacedProject {
  id: string;
  name: string;
  // "github.com/acme/portal", normalised by the server. Empty or missing (an
  // older server) = not set, and nothing is checked.
  repositories?: string[];
}

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

// "git@github.com:Acme/Portal.git" → "github.com/acme/portal"; null if it isn't one.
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
  if (path.split("/").filter(Boolean).length < 2 || /\s/.test(path)) return null;
  return `${host}/${path}`;
}

// The folder's git remotes, normalised ([] if it isn't a git repository, or
// git isn't installed). Remembered per folder for this session.
const remotesCache = new Map<string, Promise<string[]>>();
export function gitRemotes(folder: string): Promise<string[]> {
  let found = remotesCache.get(folder);
  if (!found) {
    found = new Promise((resolve) => {
      execFile("git", ["remote", "-v"], { cwd: folder, timeout: 5000, windowsHide: true }, (err, stdout) => {
        if (err) return resolve([]);
        const urls = stdout
          .split(/\r?\n/)
          .map((line) => line.split(/\s+/)[1] ?? "")
          .map(normalizeRepository)
          .filter((r): r is string => Boolean(r));
        resolve([...new Set(urls)]);
      });
    });
    remotesCache.set(folder, found);
  }
  return found;
}

// The project that lists one of the folder's repositories, if any.
export async function projectForFolder(projects: readonly PlacedProject[], folder: string | undefined): Promise<PlacedProject | null> {
  if (!folder) return null;
  const remotes = await gitRemotes(folder);
  if (!remotes.length) return null;
  return projects.find((p) => (p.repositories ?? []).some((r) => remotes.includes(r))) ?? null;
}

// The project to start on: the one listing this repository, else the last one
// used, else the first.
export async function pickProject(projects: readonly PlacedProject[], folder: string | undefined, last: string | undefined): Promise<string> {
  const listed = await projectForFolder(projects, folder);
  if (listed) return listed.id;
  if (last && projects.some((p) => p.id === last)) return last;
  return projects[0]?.id ?? "";
}

// Why the project may be the wrong one for this folder; null if it's fine.
export async function repoWarning(project: PlacedProject | undefined, folder: string): Promise<string | null> {
  const listed = project?.repositories ?? [];
  if (!project || !listed.length) return null;
  const remotes = await gitRemotes(folder);
  if (remotes.some((r) => listed.includes(r))) return null;
  const here = remotes.length ? remotes.join(", ") : "a folder that isn't a git repository with a remote";
  return `${project.name} is for ${listed.slice(0, 3).join(", ")}${listed.length > 3 ? ` and ${listed.length - 3} more` : ""}, but this is ${here}.`;
}
