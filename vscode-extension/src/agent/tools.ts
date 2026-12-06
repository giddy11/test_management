// src/agent/tools.ts
// The agent's read-only tools, run on the developer's machine. This is the
// ONLY code that touches their files, so the safety rules live here, not in
// the prompt:
//   - nothing outside the repository root (no "..", no absolute paths, no
//     symlinks pointing out),
//   - secrets are never read: .env files, keys, certificates, credential files
//     and the like are refused even if the model asks for them by name,
//   - generated and vendored folders are skipped,
//   - every output is capped, so one call can't flood the request.
import { promises as fs } from "node:fs";
import * as path from "node:path";

export const READ_LINES = 300;
const MAX_LINE_CHARS = 400;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const GREP_MAX_MATCHES = 80;
const GREP_MAX_FILES = 5000;
const GREP_MAX_FILE_BYTES = 1024 * 1024;
const LIST_MAX_ENTRIES = 300;

// Folders that are never worth reading (and are often huge).
const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".nuxt", ".turbo", ".cache",
  ".parcel-cache", "vendor", "bin", "obj", ".vs", ".idea", "__pycache__", ".venv", "venv", "target",
  ".gradle", ".terraform", ".svelte-kit", ".angular", "Pods",
]);

// Folders that hold credentials.
const SECRET_DIRS = new Set([".ssh", ".aws", ".gcloud", ".azure", ".kube", ".docker", ".gnupg"]);

const SECRET_FILE_PATTERNS: RegExp[] = [
  /^\.env(\..+)?$/i, // .env, .env.local, .env.production …
  /\.env$/i, // production.env
  /^env\.ya?ml$/i, // deploy-time variables (e.g. gcloud --env-vars-file)
  /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|ppk|asc|gpg)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.(npmrc|yarnrc\.yml|pypirc|netrc|git-credentials|htpasswd|pgpass)$/i,
  /^(credentials|secrets?|service[-_]?account.*|.*[-_]key)\.(json|ya?ml|xml|txt)$/i,
  /^appsettings\.(production|staging)\.json$/i, // ASP.NET environment secrets
  /^(local\.settings|usersecrets)\.json$/i,
  /\.(tfstate|tfvars)$/i,
];

// Example/template files are documentation, not secrets.
const SAFE_EXAMPLE = /\.(example|sample|template|dist)(\.[a-z]+)?$/i;

const LOCK_FILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "composer.lock", "Cargo.lock", "poetry.lock"]);

export const isLockFile = (name: string): boolean => LOCK_FILES.has(name);

export function isSecretFile(name: string): boolean {
  if (SAFE_EXAMPLE.test(name)) return false;
  return SECRET_FILE_PATTERNS.some((re) => re.test(name));
}

export class ToolError extends Error {}

export class RepoTools {
  // Every file the agent read or searched, for the guide's "source" and for
  // showing the developer what was sent.
  readonly filesSent = new Set<string>();

  private constructor(readonly root: string) {}

  static async open(root: string): Promise<RepoTools> {
    const real = await fs.realpath(path.resolve(root));
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) throw new ToolError(`${root} is not a folder`);
    return new RepoTools(real);
  }

  // Resolves a repository-relative path, refusing anything outside the root
  // or inside a secrets folder.
  private async resolve(rel: string): Promise<{ abs: string; rel: string }> {
    const clean = (rel || ".").replace(/\\/g, "/").trim();
    if (path.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) throw new ToolError("Use a path relative to the repository root.");
    const joined = path.resolve(this.root, clean);
    let real: string;
    try {
      real = await fs.realpath(joined);
    } catch {
      throw new ToolError(`Not found: ${clean}`);
    }
    if (real !== this.root && !real.startsWith(this.root + path.sep)) {
      throw new ToolError("That path is outside the repository.");
    }
    const relative = path.relative(this.root, real).split(path.sep).join("/");
    const parts = relative ? relative.split("/") : [];
    if (parts.some((p) => SECRET_DIRS.has(p))) throw new ToolError("That folder holds credentials and is not readable.");
    return { abs: real, rel: relative || "." };
  }

  async listDir(rel: string): Promise<string> {
    const { abs, rel: shown } = await this.resolve(rel);
    const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => {
      throw new ToolError(`Not a folder: ${shown}`);
    });
    const lines = entries
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      .map((e) => {
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name)) return `${e.name}/ (skipped: generated or dependencies)`;
          if (SECRET_DIRS.has(e.name)) return `${e.name}/ (not readable: credentials)`;
          return `${e.name}/`;
        }
        if (isSecretFile(e.name)) return `${e.name} (not readable: may hold secrets)`;
        return e.name;
      });
    const shownLines = lines.slice(0, LIST_MAX_ENTRIES);
    if (lines.length > shownLines.length) shownLines.push(`… and ${lines.length - shownLines.length} more`);
    return `${shown}/\n${shownLines.join("\n") || "(empty)"}`;
  }

  async readFile(rel: string, startLine: number): Promise<string> {
    const { abs, rel: shown } = await this.resolve(rel);
    const name = path.basename(abs);
    if (isSecretFile(name)) throw new ToolError(`${shown} may hold secrets and is not readable.`);
    const stat = await fs.stat(abs);
    if (stat.isDirectory()) throw new ToolError(`${shown} is a folder — use list_dir.`);
    if (stat.size > MAX_FILE_BYTES) throw new ToolError(`${shown} is too large to read (${Math.round(stat.size / 1024)} KB).`);
    if (LOCK_FILES.has(name)) throw new ToolError(`${shown} is a lock file — not useful for a testing guide.`);
    const buf = await fs.readFile(abs);
    if (buf.subarray(0, 8000).includes(0)) throw new ToolError(`${shown} is a binary file.`);

    const lines = buf.toString("utf8").split(/\r?\n/);
    const from = Math.max(1, Math.floor(startLine) || 1);
    if (from > lines.length) return `${shown} has only ${lines.length} lines.`;
    const to = Math.min(lines.length, from + READ_LINES - 1);
    this.filesSent.add(shown);
    const width = String(to).length;
    const body = lines
      .slice(from - 1, to)
      .map((l, i) => `${String(from + i).padStart(width)}| ${l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) + " …" : l}`)
      .join("\n");
    const more = to < lines.length ? `\n… ${lines.length - to} more lines (read_file with startLine ${to + 1})` : "";
    return `${shown} (lines ${from}-${to} of ${lines.length})\n${body}${more}`;
  }

  async grep(rel: string, pattern: string): Promise<string> {
    let re: RegExp;
    try {
      re = new RegExp(pattern, "i");
    } catch (e) {
      throw new ToolError(`Invalid regular expression: ${e instanceof Error ? e.message : pattern}`);
    }
    const { abs, rel: shownRoot } = await this.resolve(rel);
    const matches: string[] = [];
    const filesWithMatches = new Set<string>();
    let scanned = 0;

    const walk = async (dir: string): Promise<void> => {
      if (matches.length >= GREP_MAX_MATCHES || scanned >= GREP_MAX_FILES) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (matches.length >= GREP_MAX_MATCHES || scanned >= GREP_MAX_FILES) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name) && !SECRET_DIRS.has(e.name)) await walk(full);
          continue;
        }
        if (!e.isFile() || isSecretFile(e.name) || LOCK_FILES.has(e.name)) continue;
        scanned++;
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > GREP_MAX_FILE_BYTES) continue;
        const buf = await fs.readFile(full).catch(() => null);
        if (!buf || buf.subarray(0, 8000).includes(0)) continue;
        const relFile = path.relative(this.root, full).split(path.sep).join("/");
        const lines = buf.toString("utf8").split(/\r?\n/);
        for (let i = 0; i < lines.length && matches.length < GREP_MAX_MATCHES; i++) {
          if (re.test(lines[i])) {
            const text = lines[i].trim();
            matches.push(`${relFile}:${i + 1}: ${text.length > 300 ? text.slice(0, 300) + " …" : text}`);
            filesWithMatches.add(relFile);
          }
        }
      }
    };

    const stat = await fs.stat(abs);
    if (stat.isDirectory()) {
      await walk(abs);
    } else {
      if (isSecretFile(path.basename(abs))) throw new ToolError(`${shownRoot} may hold secrets and is not readable.`);
      const lines = (await fs.readFile(abs, "utf8")).split(/\r?\n/);
      lines.forEach((l, i) => {
        if (matches.length < GREP_MAX_MATCHES && re.test(l)) {
          matches.push(`${shownRoot}:${i + 1}: ${l.trim().slice(0, 300)}`);
          filesWithMatches.add(shownRoot);
        }
      });
    }
    filesWithMatches.forEach((f) => this.filesSent.add(f));
    if (!matches.length) return `No matches for /${pattern}/ in ${shownRoot}.`;
    const capped = matches.length >= GREP_MAX_MATCHES ? `\n… stopped at ${GREP_MAX_MATCHES} matches — narrow the path or pattern.` : "";
    return `${matches.join("\n")}${capped}`;
  }

  // Two levels of the repository, for the agent's first look.
  async overview(maxChars = 20_000): Promise<string> {
    const lines: string[] = [];
    const top = await fs.readdir(this.root, { withFileTypes: true });
    for (const e of top.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || SECRET_DIRS.has(e.name)) continue;
        const children = await fs.readdir(path.join(this.root, e.name), { withFileTypes: true }).catch(() => []);
        const names = children
          .filter((c) => !(c.isDirectory() && (SKIP_DIRS.has(c.name) || SECRET_DIRS.has(c.name))) && !isSecretFile(c.name))
          .map((c) => (c.isDirectory() ? `${c.name}/` : c.name))
          .slice(0, 60);
        lines.push(`${e.name}/  ${names.join("  ")}`);
      } else if (!isSecretFile(e.name)) {
        lines.push(e.name);
      }
    }
    const text = lines.join("\n");
    return text.length > maxChars ? text.slice(0, maxChars) + "\n…" : text;
  }
}
