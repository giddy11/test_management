// lib/bugAgentPrompt.ts — Prompt Studio prompts for a bug (FR-20261208-422):
// the bug report and, if the VS Code bug agent recorded the fix, its changed
// files, branch, commit, root cause and side effects. Used by BugAgentPrompts.
import { buildAgentPrompt, type FixDetails, type PromptKind } from "@/lib/agentPrompt"
import type { Bug } from "@/types/bug.types"
import type { BugCheck } from "@/types/bugCheck.types"

// A fix has been made (for a reopened bug, one that didn't hold): "Review the fix" comes first.
export const FIXED_STATUSES = new Set<Bug["status"]>(["Fixed", "Verified", "Closed", "Reopened"])

/** The newest fix the VS Code bug agent applied, as the prompt needs it. */
export function fixFromChecks(checks: BugCheck[] | undefined): FixDetails | null {
  const fix = checks?.find((c) => c.kind === "fix" && (c.outcome === "fix_applied" || c.outcome === "fix_verified"))
  if (!fix) return null
  const agent = fix.report?.agent ?? null
  const changed = (fix.report?.changes ?? []).filter((c) => c.applied).map((c) => c.path)
  return {
    summary: fix.summary,
    ...(agent?.rootCause ? { rootCause: agent.rootCause } : {}),
    branch: fix.branch,
    commit: fix.commitHash,
    changedFiles: changed.length ? changed : (agent?.files ?? []).map((f) => (f.line ? `${f.path}:${f.line}` : f.path)),
    sideEffects: agent?.sideEffects ?? [],
    regressionTests: (agent?.regressionTests ?? []).map((t) => `${t.path} › ${t.name}`),
  }
}

/** The kinds that fit a bug, the first one first. */
export const kindsForBug = (bug: Bug, fix: FixDetails | null): PromptKind[] =>
  FIXED_STATUSES.has(bug.status) || fix ? ["review_fix", "regression_test"] : ["regression_test", "review_fix"]

export function bugAgentPrompt(bug: Bug, kind: PromptKind, fix: FixDetails | null): string {
  return buildAgentPrompt({
    kind,
    title: bug.title,
    ...(bug.expectedBehavior ? { expected: bug.expectedBehavior } : {}),
    ...(bug.actualBehavior ? { actual: bug.actualBehavior } : {}),
    evidence: {
      bug: {
        reference: bug.referenceCode,
        title: bug.title,
        description: bug.description,
        status: bug.status,
        steps: bug.stepsToReproduce,
        environment: bug.environment,
      },
      fix,
    },
  })
}
