// templates/refactor.ts — "Code Refactoring": better structure, same behaviour.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

export const refactor: CategoryDef = {
  id: "refactor",
  label: "Code Refactoring",
  icon: "🧹",
  description: "Improve existing code without changing what it does.",
  mode: "change",
  fields: [
    { id: "target", label: "Target file or module", kind: "text", required: "unless-code", placeholder: "server/modules/orders/order.service.ts" },
    { id: "problem", label: "Current problem", kind: "area", required: true, rows: 3, placeholder: "What is hard to read, change or test today" },
    { id: "improvement", label: "Desired improvement", kind: "area", rows: 2, placeholder: "What it should look like afterwards (optional)" },
    { id: "constraints", label: "Constraints", kind: "area", rows: 2, placeholder: "e.g. keep the public API; don't touch the database layer" },
  ],
  title: (v) => `Refactor: ${v.target || "the selected code"}`,
  objective: (v, c) =>
    `Refactor ${c.focus ?? "the code below"} to ${v.improvement ? "reach the improvement described below" : "fix the problem described below"}, without changing its behaviour.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Before changing anything, understand what ${c.focus ?? "this code"} does today: its inputs, outputs, side effects and error cases, and who calls it.`,
      short: "Understand what the code does today and who calls it.",
    }),
    R("identify", c, "Identify the modules, files and dependencies involved: every caller, import and public interface that the refactor could affect."),
    R("tests", c, {
      text: "Check that the current behaviour is pinned by tests. If coverage is thin, write characterization tests first (they describe what the code does now, even if it's odd) and make sure they pass before you refactor.",
      short: "Pin the current behaviour with tests first (characterization tests if needed).",
    }),
    R("rootCause", c, "Address the structural problem itself (tangled responsibilities, duplication, unclear names, hidden coupling), not just move code around."),
    R("implement", c, "Refactor in small steps and run the tests after each, so a failure points at the last step. Update every caller of anything you rename, move or split."),
    R("reuse", c, "Reuse existing helpers and patterns instead of inventing new abstractions; remove only the code your refactor made redundant."),
    R("edgeCases", c, "Watch for behaviour that is easy to change by accident: ordering, mutation, error types and messages, async timing, and null or empty cases."),
    R("runTests", c),
    extra("Compare before and after: confirm that public signatures, return values and side effects are unchanged."),
  ],
  constraints: (v, c) => [
    step("Preserve existing behaviour: the same inputs give the same outputs, errors and side effects, and public APIs stay as they are, unless a constraint above says otherwise.", "Preserve existing behaviour and public APIs."),
    R("conventions", c),
    R("minimal", c, "Don't mix in new features or bug fixes, and don't reformat files you aren't otherwise changing. If you find a bug, report it instead of fixing it."),
    step("Existing tests should pass without edits. If one must change, explain why the behaviour is unchanged.", "Existing tests should pass unedited."),
  ],
  deliverables: (v, c) => [
    step("A short before/after of the structure and why it is better."),
    R("filesChanged", c, "Explain which files you modified, moved, renamed or split, and why."),
    step("Evidence that behaviour is unchanged: the test results."),
    R("assumptions", c),
    step("Risks, and further refactors you'd suggest but did not do."),
  ],
};
