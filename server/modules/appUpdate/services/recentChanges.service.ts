// modules/appUpdate/services/recentChanges.service.ts
// What changed in the app in the last 24 hours, read from its own repository on
// GitHub, so the platform owner can announce what's new without having to write
// down first what that was. Nothing is stored.
import { githubClient, GithubError, type GithubCommit, type GithubProblem } from "../../../infrastructure/github/githubClient";
import { AppError } from "../../../shared/errors/AppError";
import { changedCode } from "../domain/changedCode";

const { env } = require("../../../config/env");

const WINDOW_MS = 24 * 60 * 60 * 1000;
// More than the busiest day so far (33). Past it, the oldest ones are left out.
const MAX_CHANGES = 50;

export interface RecentChange {
  sha: string;
  title: string;
  at: string;
  // The change's page on GitHub.
  url: string;
}

export interface RecentChangeDetails extends RecentChange {
  // What the developers wrote under the title, if anything.
  description: string;
  // The files it touched and the lines it changed in them (changedCode.ts).
  code: string;
}

// "Co-authored-by: Somebody <their@email>": people's names, and nothing about the change.
const SIGNATURES = /^[\w-]+-by:.*$/gim;

const titleOf = (c: GithubCommit) => c.message.split("\n", 1)[0].trim();

const toChange = (c: GithubCommit): RecentChange => ({ sha: c.sha, title: titleOf(c), at: c.committedAt, url: c.url });

// Only the platform owner sees these, and they're the one who can fix it.
function messageFor(problem: GithubProblem): string {
  const { repo, token } = env.github;
  switch (problem) {
    case "token":
      return "GitHub didn't accept GITHUB_TOKEN. It may have expired: create a new token and set it on the server.";
    case "no_access":
      return `GITHUB_TOKEN isn't allowed to read ${repo}. Give it the "Contents" permission, read-only.`;
    case "not_found":
      return token
        ? `GitHub can't find ${repo}, or GITHUB_TOKEN has no access to it. Check both on the server.`
        : `GitHub can't find ${repo}. If the repository is private, set GITHUB_TOKEN on the server.`;
    case "busy":
      return "GitHub is limiting requests right now. Try again in a few minutes.";
    default:
      return "GitHub didn't answer. Try again in a moment.";
  }
}

async function fromGithub<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    if (!(err instanceof GithubError)) throw err;
    console.warn(`[github] ${err.problem}: ${err.message}`);
    throw new AppError(messageFor(err.problem), 502);
  }
}

export class RecentChangesService {
  static Instance = new RecentChangesService();

  constructor(private readonly github: typeof githubClient = githubClient) {}

  // For the page, the newest first. connected: false = GITHUB_REPO isn't set.
  async list(): Promise<{ connected: boolean; changes: RecentChange[] }> {
    if (!env.github.repo) return { connected: false, changes: [] };
    return { connected: true, changes: (await this.commits()).map(toChange) };
  }

  // For the AI, the oldest first, so it reads them in the order they were made.
  async details(): Promise<RecentChangeDetails[]> {
    if (!env.github.repo) throw new AppError("GitHub isn't connected yet: set GITHUB_REPO on the server.", 503);
    const commits = (await this.commits()).reverse();
    const files = await fromGithub(Promise.all(commits.map((c) => this.github.filesOf(c.sha))));
    const code = changedCode(files);
    return commits.map((c, i) => ({
      ...toChange(c),
      description: c.message.split("\n").slice(1).join("\n").replace(SIGNATURES, "").trim(),
      code: code[i],
    }));
  }

  // The newest first. Merges are skipped: they only bring in other changes.
  private async commits(): Promise<GithubCommit[]> {
    const commits = await fromGithub(this.github.commitsSince(new Date(Date.now() - WINDOW_MS), MAX_CHANGES));
    return commits.filter((c) => !c.isMerge).sort((a, b) => b.committedAt.localeCompare(a.committedAt));
  }
}
