// infrastructure/github/githubClient.ts
// Reads the app's own repository on GitHub: the commits on its main branch, and
// what each one changed. The only file that talks to GitHub, and it never
// writes there.
//
// GITHUB_REPO says which repository; GITHUB_TOKEN opens it when it's private
// (config/env.js). The token needs a single permission: "Contents", read-only.
const { env } = require("../../config/env");

const API = "https://api.github.com";
const API_VERSION = "2026-03-10";
const TIMEOUT_MS = 15_000;

export interface GithubCommit {
  sha: string;
  // As it was written: the first line is the title.
  message: string;
  committedAt: string;
  // Its page on github.com.
  url: string;
  isMerge: boolean;
}

export interface GithubFile {
  path: string;
  // "added", "modified", "removed", "renamed"…
  status: string;
  // The change as a diff. GitHub leaves it out for binary and very large files.
  patch?: string;
}

// What went wrong, for whoever words the message:
//   token       — GitHub doesn't accept the token (mistyped, expired, revoked)
//   no_access   — the token is fine, but it may not read this
//   not_found   — no such repository, or a private one this token can't see
//   busy        — too many requests
//   unavailable — no answer, or not one that can be used
export type GithubProblem = "token" | "no_access" | "not_found" | "busy" | "unavailable";

export class GithubError extends Error {
  constructor(
    readonly problem: GithubProblem,
    detail: string
  ) {
    super(detail);
    this.name = "GithubError";
  }
}

function problemOf(res: Response, message: string): GithubProblem {
  if (res.status === 401) return "token";
  if (res.status === 404) return "not_found";
  // A 403 means "you may not", but also "not so fast".
  const tooFast = res.headers.get("x-ratelimit-remaining") === "0" || /rate limit|try again later/i.test(message);
  if (res.status === 429 || tooFast) return "busy";
  return res.status === 403 ? "no_access" : "unavailable";
}

async function get<T>(path: string): Promise<T> {
  const { repo, token } = env.github;
  let res: Response;
  let body: any;
  try {
    res = await fetch(`${API}/repos/${repo}/${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
        // GitHub turns away requests that don't name a client.
        "User-Agent": "node",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json();
  } catch (err) {
    // Never the error's own message: for a malformed token it quotes the header, token included.
    const { name, cause } = err as { name?: string; cause?: { code?: string } };
    throw new GithubError("unavailable", cause?.code ?? name ?? "no answer");
  }
  if (!res.ok) {
    const message = String(body?.message ?? "");
    throw new GithubError(problemOf(res, message), `${res.status} ${message}`);
  }
  return body as T;
}

interface ApiCommit {
  sha: string;
  html_url: string;
  parents: unknown[];
  commit: { message: string; committer: { date?: string } | null };
}

interface ApiFile {
  filename: string;
  status: string;
  patch?: string;
}

export const githubClient = {
  // At most `max` commits (100 or fewer), the most recent ones.
  async commitsSince(since: Date, max: number): Promise<GithubCommit[]> {
    // GitHub asks for whole seconds: 2026-12-25T10:05:00Z.
    const query = new URLSearchParams({ since: since.toISOString().replace(/\.\d+/, ""), per_page: String(max) });
    const commits = await get<ApiCommit[]>(`commits?${query}`);
    return commits.map((c) => ({
      sha: c.sha,
      message: c.commit.message,
      committedAt: c.commit.committer?.date ?? "",
      url: c.html_url,
      isMerge: c.parents.length > 1,
    }));
  },

  // The files one commit touched (the first 300, which is all GitHub sends at once).
  async filesOf(sha: string): Promise<GithubFile[]> {
    const { files = [] } = await get<{ files?: ApiFile[] }>(`commits/${sha}`);
    return files.map((f) => ({ path: f.filename, status: f.status, patch: f.patch }));
  },
};
