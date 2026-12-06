// templates/newFeature.ts — "New Feature": build something new so that it fits the codebase.
import { rulesFor, step, extra, manyOf, type CategoryDef } from "../template";

const R = rulesFor("change");

export const newFeature: CategoryDef = {
  id: "new_feature",
  label: "New Feature",
  icon: "✨",
  description: "Implement a new feature end to end, the way the codebase already does things.",
  mode: "change",
  fields: [
    { id: "name", label: "Feature name", kind: "text", required: true, placeholder: "Weekly digest email" },
    { id: "description", label: "Feature description", kind: "area", required: true, rows: 4, placeholder: "What it does, for whom" },
    { id: "business", label: "Business requirement", kind: "area", rows: 2, placeholder: "Why it matters (optional)" },
    { id: "expected", label: "Expected behaviour", kind: "area", rows: 2, placeholder: "What the user sees and can do (optional)" },
    { id: "module", label: "Relevant module", kind: "text", placeholder: "server/modules/notifications (optional)" },
    { id: "criteria", label: "Acceptance criteria", kind: "area", rows: 3, list: "bullets", placeholder: "One per line (optional)" },
  ],
  title: (v) => (manyOf(v) ? `Implement ${manyOf(v)} features: ${v.name}` : `Implement feature: ${v.name || "(unnamed)"}`),
  objective: (v, c) =>
    manyOf(v)
      ? `Implement the ${manyOf(v)} features listed below so that each works end to end and fits the existing codebase${c.focus ? `, starting in ${c.focus}` : ""}. Where they overlap, build the shared part once. Work through them one at a time.`
      : `Implement the feature “${v.name || "described below"}” so that it works end to end and fits the existing codebase${c.focus ? `, starting in ${c.focus}` : ""}.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Before writing code, understand how the codebase is built ${c.focus ? `around ${c.focus}` : "where this feature belongs"}. Find the most similar existing feature and read it from the data layer to the UI, so you build this one the same way.`,
      short: "Find the most similar existing feature and read it end to end before writing code.",
    }),
    R("identify", c, "Identify the modules, files and dependencies the feature touches, and what it must integrate with (data model, API, permissions, UI)."),
    step("Briefly list the files you expect to add or change, then implement. If a requirement is ambiguous, choose what best matches the app's existing behaviour, say so, and carry on; stop only if you're truly blocked.", "List the files you'll touch, then implement; settle ambiguity with the existing behaviour and say so."),
    R("rootCause", c, "Build the real thing, not a stub, mock or hard-coded stand-in, and solve the underlying need described above rather than only its literal wording."),
    R("implement", c, "Implement the whole feature in the code: data model and migrations, API, business logic, UI, validation, permissions and error, loading and empty states, as far as this stack needs each."),
    R("edgeCases", c, "Consider edge cases and side effects: invalid input, missing permissions, empty data, failures half-way, and existing features and data that the change could affect."),
    R("tests", c, {
      text: "Add tests for the new logic and the new endpoints or flows. Each acceptance criterion should be covered by at least one test.",
      short: "Add tests; cover each acceptance criterion.",
    }),
    R("runTests", c),
    extra("If the feature changes behaviour that people or other developers rely on, update the README or the relevant docs too."),
  ],
  constraints: (v, c) => [
    R("conventions", c),
    R("minimal", c, "Stay within the scope of this feature: no unrelated refactors or extra features. List good ideas for later instead of building them."),
    R("reuse", c),
    step("Keep existing behaviour, APIs and data working (backwards compatible) unless the feature requires otherwise, and say where it does."),
    step("Don't add a new dependency unless the existing ones can't do the job; if you add one, say why."),
  ],
  deliverables: (v, c) => [
    step(manyOf(v) ? "For each feature: a summary of what was built and how it meets its acceptance criteria." : "A summary of what was built and how it meets each acceptance criterion."),
    R("filesChanged", c),
    step("The tests added and their results."),
    R("assumptions", c),
    step("Follow-up work you'd suggest but did not do."),
  ],
};
