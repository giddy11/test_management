// templates/codeReview.ts — "Code Review": read-only, ranked findings.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("readonly");

const SCOPE: Record<string, string> = {
  uncommitted: "my uncommitted changes (run `git diff` and `git diff --staged`, and read the files around each change)",
  staged: "my staged changes (run `git diff --staged`, and read the files around each change)",
  branch: "the changes on this branch compared with the main branch (run `git diff main...HEAD`, or the repository's default branch, and read the files around each change)",
};

export const codeReview: CategoryDef = {
  id: "code_review",
  label: "Code Review",
  icon: "🔎",
  description: "Review code for bugs, security, performance and architecture, without changing it.",
  mode: "readonly",
  fields: [
    {
      id: "scope",
      label: "What to review",
      kind: "select",
      options: [
        { value: "target", label: "The file, module or code below" },
        { value: "uncommitted", label: "My uncommitted changes (git diff)" },
        { value: "staged", label: "My staged changes" },
        { value: "branch", label: "This branch compared with main" },
      ],
    },
    { id: "target", label: "File or module", kind: "text", required: "unless-code", placeholder: "server/modules/billing (when reviewing code, not a diff)" },
    { id: "focus", label: "What to focus on", kind: "area", rows: 2, placeholder: "e.g. permission checks and input validation (optional)" },
  ],
  needs: (v, hasCode) => ((v.scope || "target") === "target" && !v.target?.trim() && !hasCode ? ["File or module"] : []),
  title: (v) => (SCOPE[v.scope] ? "Review: my changes" : `Review: ${v.target || "the selected code"}`),
  objective: (v, c) => {
    const what = SCOPE[v.scope] ?? c.focus ?? "the code below";
    return `Review ${what} and report concrete problems, most serious first${v.focus ? ", focusing on what's described below" : ""}. Don't change any code.`;
  },
  instructions: (v, c) => [
    R("understand", c, {
      text: "First understand what the code is for: read it, what calls it, what it calls and its tests. Judge it against how this project does things, not generic style.",
      short: "Understand what the code is for, who calls it and how this project does things.",
    }),
    R("identify", c, "Identify the modules, files and dependencies involved, and what depends on them."),
    step("Check, in this order: correctness (logic errors, wrong conditions, off-by-one, race conditions, unhandled states); security (injection, missing authentication or authorization checks, unsafe input handling, secrets and data exposure); performance (repeated work, N+1 queries, blocking calls, unbounded growth); architecture and consistency (layering the project already uses, duplication of existing utilities, naming); error handling; and test coverage.", "Check correctness, security, performance, architecture, error handling and test coverage."),
    R("rootCause", c, "For each problem, explain the underlying cause and how it would show up, not only that something looks off."),
    R("edgeCases", c, "Think through edge cases and side effects: empty, null and very large input, failures half-way, concurrent use, and the callers that depend on this code."),
    step("Verify each finding by reading the actual code path. Report only what you can point to (file and line) and explain; no speculative or generic findings.", "Verify each finding in the code; report only what you can point to."),
    R("reuse", c),
    R("tests", c),
    R("runTests", c),
    R("implement", c),
    extra("Finish with the three changes that would improve this code the most."),
  ],
  constraints: (v, c) => [
    R("minimal", c, "This is a review, not a fix: don't modify, create or delete any file, and don't apply fixes unless I ask in a follow-up."),
    R("conventions", c),
    step("Skip style nitpicks that a formatter or linter would catch. Separate must-fix problems from optional suggestions.", "Separate must-fix problems from suggestions; skip linter-level nitpicks."),
    step("Say what you did not check (files, paths, scenarios) so the review's limits are clear."),
  ],
  deliverables: (v, c) => [
    step("A findings list, most serious first. For each: severity (critical, major, minor), location (file:line), the problem, why it matters, and a suggested fix."),
    step("A short verdict: is this safe to ship, and what blocks it?"),
    R("filesChanged", c),
    R("assumptions", c, "Assumptions you made, what you could not verify, and open questions."),
  ],
};
