// templates/bugFix.ts — "Bug Fix": investigate a reported bug and fix its root cause.
import { rulesFor, step, extra, manyOf, type CategoryDef } from "../template";

const R = rulesFor("change");

export const bugFix: CategoryDef = {
  id: "bug_fix",
  label: "Bug Fix",
  icon: "🐞",
  description: "Investigate a bug, find the root cause and fix it with a regression test.",
  mode: "change",
  fields: [
    { id: "title", label: "Bug title", kind: "text", required: true, placeholder: "Login returns 500 for users without a profile" },
    { id: "description", label: "Bug description", kind: "area", required: true, rows: 4, placeholder: "What goes wrong, and when" },
    { id: "steps", label: "Steps to reproduce", kind: "area", rows: 3, list: "numbered", placeholder: "One step per line" },
    { id: "expected", label: "Expected behaviour", kind: "area", rows: 2 },
    { id: "actual", label: "Actual behaviour", kind: "area", rows: 2 },
    { id: "error", label: "Error message or stack trace", kind: "code", rows: 4, placeholder: "Paste it here (optional)" },
    { id: "area", label: "Related file or module", kind: "text", placeholder: "server/modules/auth (optional)" },
  ],
  title: (v) => (manyOf(v) ? `Fix ${manyOf(v)} bugs: ${v.title}` : `Fix bug: ${v.title || "(untitled)"}`),
  objective: (v, c) =>
    manyOf(v)
      ? `Find the root cause of each of the ${manyOf(v)} bugs listed below and fix them properly in the code, so none can come back. They may share a cause: check, and fix a shared cause once. Prove each fix with a test that fails before the change and passes after it.${c.focus ? ` Start in ${c.focus}.` : ""}`
      : `Find the root cause of this bug and fix it properly in the code, so it can't come back. Prove the fix with a test that fails before the change and passes after it.${c.focus ? ` Start in ${c.focus}.` : ""}`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Before changing anything, understand the existing code ${c.focus ? `in ${c.focus}` : "where the bug shows up"}. Trace the flow from the entry point (route, handler, job or UI event) to the faulty behaviour, and read the tests around it.`,
      short: "Understand the existing code where the bug shows up and trace the flow to the faulty behaviour.",
    }),
    R("identify", c, "Identify the modules, files and dependencies involved in that flow, and what else depends on them."),
    step(
      manyOf(v)
        ? "Reproduce each bug first, using the steps and behaviour listed for it: with a failing test if the project has a test setup, otherwise by describing the exact steps and what you observe. Go through them one at a time."
        : v.steps || v.actual
          ? "Reproduce the bug first, using the steps and behaviour above: with a failing test if the project has a test setup, otherwise by describing the exact steps and what you observe."
          : "Reproduce the bug first: with a failing test if the project has a test setup, otherwise by describing the exact steps and what you observe.",
      manyOf(v) ? "Reproduce each bug first, one at a time, ideally as a failing test." : "Reproduce the bug first, ideally as a failing test."
    ),
    R("rootCause", c, {
      text: manyOf(v)
        ? "Find the root cause of each bug and say what it is and where. If several bugs come from one cause, fix it once and say which bugs it explains. Don't patch the symptom: no swallowing the error, no special-casing the input that triggered it, no hiding it in the UI."
        : "Find the root cause and say what it is and where. Don't patch the symptom: no swallowing the error, no special-casing the input that triggered it, no hiding it in the UI.",
      short: manyOf(v) ? "Find the root cause of each bug (a shared cause once); don't patch symptoms." : "Find the root cause; don't patch the symptom.",
    }),
    R("edgeCases", c, {
      text: "Check where else the same mistake could occur (similar code paths, other callers) and what depends on the code you're changing. Consider edge cases such as empty, null, very large, repeated and concurrent input.",
      short: "Check for the same mistake elsewhere, and for edge cases and side effects.",
    }),
    R("implement", c, "Implement the fix in the code: the smallest change that removes the root cause."),
    R("tests", c, {
      text: manyOf(v)
        ? "Add a regression test for each bug that fails without its fix and passes with it, plus tests for the edge cases you found. Update tests that encoded the old, wrong behaviour, and say so."
        : "Add a regression test that fails without the fix and passes with it, plus tests for the edge cases you found. Update tests that encoded the old, wrong behaviour, and say so.",
      short: manyOf(v) ? "Add a regression test per bug that fails before its fix and passes after." : "Add a regression test that fails before the fix and passes after.",
    }),
    R("runTests", c),
    extra("If you can't reproduce the bug, say so plainly and list what you tried, rather than guessing at a fix."),
  ],
  constraints: (v, c) => [
    R("conventions", c),
    R("minimal", c),
    R("reuse", c),
    step("Don't weaken, skip or delete an existing test to make it pass. If a test is wrong, explain why before you change it.", "Don't weaken or delete tests to make them pass."),
    step("Keep public APIs and behaviour that aren't part of the bug unchanged."),
  ],
  deliverables: (v, c) => [
    step(manyOf(v) ? "For each bug: its root cause, in a few sentences, with the file and line, and what you changed for it." : "The root cause, in a few sentences, with the file and line."),
    R("filesChanged", c),
    step("The regression test and the test results (before and after, if you could run it)."),
    R("assumptions", c),
    step("Any other problems you noticed but didn't change."),
  ],
};
