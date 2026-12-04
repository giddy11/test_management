// src/agent/git.ts
// What changed in the repository since a guide was written. Uses the git
// command line (read-only commands only); a folder without git, or a commit
// the clone doesn't have, is reported as an error the caller shows.
import { execFile } from "node:child_process";

export class GitError extends Error {}

function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: root, maxBuffer: 16 * 1024 * 1024, timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) reject(new GitError((stderr || err.message).trim().split("\n")[0]));
      else resolve(stdout);
    });
  });
}

export async function head(root: string): Promise<{ commit: string; branch: string | null }> {
  const commit = (await git(root, ["rev-parse", "HEAD"])).trim();
  const branch = (await git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  return { commit, branch: branch && branch !== "HEAD" ? branch : null };
}

// Files changed between `base` and HEAD, plus uncommitted changes to tracked
// files — what a tester running this code would see. Paths use "/".
export async function changedFilesSince(root: string, base: string): Promise<string[]> {
  if (!/^[0-9a-f]{7,64}$/i.test(base)) throw new GitError(`"${base}" is not a commit`);
  await git(root, ["cat-file", "-e", `${base}^{commit}`]).catch(() => {
    throw new GitError(`This clone doesn't have commit ${base.slice(0, 8)}. Fetch more history (git fetch --unshallow) and try again.`);
  });
  const committed = await git(root, ["diff", "--name-only", "--no-renames", base, "HEAD"]);
  const working = await git(root, ["diff", "--name-only", "--no-renames", "HEAD"]).catch(() => "");
  const files = new Set(
    `${committed}\n${working}`
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
  );
  return [...files].sort();
}
