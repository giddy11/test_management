// src/agent/drift.ts
// "Has the code changed since these guides were written?" For each generated
// guide of a project that came from this repository: compare its commit with
// the code now, and tell ServiceDesk4u which files changed. The server works
// out which steps point at them (shown on the guide as "may be outdated").
import * as path from "node:path";
import type { GuideListItem, ServiceDesk4uClient } from "../api/servicedesk4uClient";
import { changedFilesSince, GitError, head } from "./git";

export interface DriftResult {
  guide: GuideListItem;
  // Changed files that matter to the guide and steps that may be outdated,
  // or why the guide couldn't be checked.
  changedFiles: string[];
  affectedChecks: string[];
  error?: string;
}

export async function checkDrift(client: ServiceDesk4uClient, root: string, projectId: string): Promise<DriftResult[]> {
  const repo = path.basename(path.resolve(root));
  const now = await head(root).catch((e) => {
    throw new GitError(`Couldn't read git in ${repo}: ${e instanceof Error ? e.message : String(e)}`);
  });
  const guides = (await client.listGuides(projectId)).filter(
    (g) => g.sourceCommit && (!g.sourceRepository || g.sourceRepository === repo)
  );
  const results: DriftResult[] = [];
  for (const guide of guides) {
    try {
      const changed = guide.sourceCommit === now.commit ? [] : await changedFilesSince(root, guide.sourceCommit!);
      const updated = await client.reportDrift(guide.id, {
        headCommit: now.commit,
        branch: now.branch ?? undefined,
        changedFiles: changed.slice(0, 5000),
      });
      results.push({
        guide: { ...guide, drift: updated.drift },
        changedFiles: updated.drift?.changedFiles ?? [],
        affectedChecks: updated.drift?.affectedChecks ?? [],
      });
    } catch (e) {
      results.push({ guide, changedFiles: [], affectedChecks: [], error: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}
