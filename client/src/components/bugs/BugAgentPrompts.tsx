// components/bugs/BugAgentPrompts.tsx — Prompt Studio on a bug (FR-20261208-422):
// "Review the fix" once the bug has been fixed (or a fix was recorded from VS
// Code, or it was reopened), asking the developer's coding agent to check the
// change for regressions around the changed area; and "Write a regression test".
// The prompts are built in lib/bugAgentPrompt.ts.
import { AgentPromptMenu } from "@/components/browserLog/AgentPromptMenu"
import { useBugChecks } from "@/hooks/useBugChecks"
import { bugAgentPrompt, fixFromChecks, kindsForBug } from "@/lib/bugAgentPrompt"
import type { Bug } from "@/types/bug.types"

export function BugAgentPrompts({ bug }: { bug: Bug }) {
  const checks = useBugChecks(bug.id)
  const fix = fixFromChecks(checks.data)
  const kinds = kindsForBug(bug, fix)
  return (
    <AgentPromptMenu
      kinds={kinds}
      build={(kind) => bugAgentPrompt(bug, kind, fix)}
      size="md"
      label={kinds[0] === "review_fix" ? "Review the fix" : "Agent prompt"}
      dataCy="bug-agent-prompt"
    />
  )
}
