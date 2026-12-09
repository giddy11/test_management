// src/trace/openLocation.ts — "open this stack frame" links from ServiceDesk4u
// (FR-20261208-424, code-to-browser traceability). The web app's and the
// Chrome extension's log inspectors link each frame to
//   vscode://ServiceDeck4u.servicedesk4u-vscode/open?path=src/a.tsx&line=12&col=5&repo=github.com/acme/portal
// (built by vscodeOpenLink in client/src/lib/sourceMap.ts). bundle=1 means the
// browser couldn't map it: the path and line are still the bundle's, and the
// local build's source map (next to the bundle) is tried.
//
// This finds the file in the open folders. No VS Code imports (the handler is
// src/vscode/openLocation.ts). Any web page can open such a link, so it only
// ever opens a file inside an open folder, never a secrets file, and never
// one in a folder that holds credentials (the rules of src/agent/tools.ts).
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isSecretFile } from "../agent/tools";
import { normalizeRepository } from "../agent/projectPlaces";
import { originalPosition, parseSourceMap, sourcePath } from "./sourceMaps";

export interface OpenRequest {
  path: string; // "src/components/UserList.tsx", "/assets/index-3f2a.js", "C:/work/app/src/a.tsx"
  line: number; // 1-based
  column: number | null;
  bundle: boolean; // still the bundle's position
  repositories: string[]; // normalised: "github.com/acme/portal"
}

const SECRET_DIRS = new Set([".ssh", ".aws", ".gcloud", ".azure", ".kube", ".docker", ".gnupg", ".git"]);
const MAX_MAP_BYTES = 50 * 1024 * 1024;

const int = (v: string | null, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

/** The request in a link's path and query, or null when it isn't one. */
export function parseOpenUri(uriPath: string, query: string): OpenRequest | null {
  if (uriPath.replace(/\/+$/, "") !== "/open") return null;
  const q = new URLSearchParams(query);
  const file = (q.get("path") ?? "").trim().replace(/\\/g, "/");
  const line = int(q.get("line"), 10_000_000);
  if (!file || file.length > 500 || !line || /[\u0000-\u001F]/.test(file)) return null;
  const repositories = (q.get("repo") ?? "")
    .split(",")
    .map((r) => normalizeRepository(r))
    .filter((r): r is string => Boolean(r))
    .slice(0, 10);
  return { path: file, line, column: int(q.get("col"), 10_000_000), bundle: q.get("bundle") === "1", repositories };
}

/** "/src/a.tsx" → ["src", "a.tsx"]; ".." and "." are dropped, so a path can't climb out. */
export function pathSegments(p: string): string[] {
  return sourcePath(p)
    .split("/")
    .filter((s) => s && s !== "." && s !== "..");
}

const isAbsolutePath = (p: string) => /^[a-zA-Z]:\//.test(p) || (p.startsWith("/") && !p.startsWith("/@"));

/** The file if it exists, is inside root and is one that may be opened. */
export async function safeFile(root: string, abs: string): Promise<string | null> {
  let real: string;
  let realRoot: string;
  try {
    [real, realRoot] = await Promise.all([fs.realpath(abs), fs.realpath(root)]);
    if (!(await fs.stat(real)).isFile()) return null;
  } catch {
    return null;
  }
  if (real !== realRoot && !real.toLowerCase().startsWith((realRoot + path.sep).toLowerCase())) return null;
  const parts = path.relative(realRoot, real).split(path.sep);
  if (parts.some((p) => SECRET_DIRS.has(p)) || isSecretFile(path.basename(real))) return null;
  return real;
}

/**
 * Where the path is in the folders: an absolute path inside one of them, else
 * the longest tail of the path that exists in a folder ("app/src/a.tsx", then
 * "src/a.tsx", then "a.tsx"). All the matches at that length, for a pick.
 */
export async function findByPath(roots: readonly string[], wanted: string): Promise<string[]> {
  const raw = sourcePath(wanted);
  if (isAbsolutePath(raw) || isAbsolutePath(wanted)) {
    const abs = path.resolve(isAbsolutePath(raw) ? raw : wanted);
    for (const root of roots) {
      const ok = await safeFile(root, abs);
      if (ok) return [ok];
    }
  }
  const segments = pathSegments(wanted);
  for (let k = 0; k < segments.length; k++) {
    const tail = segments.slice(k);
    // Not a library file unless that's what was asked for.
    if (!segments.includes("node_modules") && tail.includes("node_modules")) continue;
    const found = (await Promise.all(roots.map((root) => safeFile(root, path.join(root, ...tail))))).filter((f): f is string => Boolean(f));
    if (found.length) return [...new Set(found)];
  }
  return [];
}

/** How many path segments two paths share at their end. */
export function sharedTail(a: string, b: string): number {
  const x = pathSegments(a).map((s) => s.toLowerCase());
  const y = pathSegments(b).map((s) => s.toLowerCase());
  let n = 0;
  while (n < x.length && n < y.length && x[x.length - 1 - n] === y[y.length - 1 - n]) n++;
  return n;
}

/** Of the files with the same name, those that share the most of the path's tail, best first. */
export function rankByTail(wanted: string, files: readonly string[]): string[] {
  const scored = files.map((f) => ({ f, n: sharedTail(wanted, f.replace(/\\/g, "/")) })).filter((s) => s.n >= 1);
  const best = Math.max(0, ...scored.map((s) => s.n));
  return scored.filter((s) => s.n === best).map((s) => s.f);
}

export interface Mapped {
  path: string; // absolute when the map's own source path exists, else the cleaned source path
  line: number;
  column: number;
}

/**
 * A bundle position through a local source map: the map file's sources are
 * relative to the map's own folder (plus its sourceRoot), so "../../src/a.tsx"
 * next to dist/assets/index.js.map is <root>/src/a.tsx.
 */
export async function mapThroughLocalMap(mapFile: string, line: number, column: number | null): Promise<Mapped | null> {
  try {
    const stat = await fs.stat(mapFile);
    if (stat.size > MAX_MAP_BYTES) return null;
    const map = parseSourceMap(await fs.readFile(mapFile, "utf8"));
    const pos = originalPosition(map, line, column ?? 1);
    if (!pos) return null;
    const local = pos.source.replace(/^webpack:\/\/[^/]*\//i, "").replace(/[?#].*$/, "");
    const candidate = /^[a-z][\w+.-]*:/i.test(local) ? null : path.resolve(path.dirname(mapFile), local);
    return { path: candidate ?? pos.path, line: pos.line, column: pos.column };
  } catch {
    return null;
  }
}

/** "assets/index-3f2a.js" → "index-3f2a.js.map": the local map to look for. */
export const mapNameFor = (bundlePath: string): string | null => {
  const name = pathSegments(bundlePath).pop() ?? "";
  return /\.(?:m|c)?js$/i.test(name) ? `${name}.map` : null;
};
