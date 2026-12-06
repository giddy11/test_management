// templates/custom.ts — "Custom Task": anything else, with the same ground rules.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

export const custom: CategoryDef = {
  id: "custom",
  label: "Custom Task",
  icon: "🧩",
  description: "Describe any other development task; it gets the same ground rules.",
  mode: "change",
  fields: [
    { id: "title", label: "Task title", kind: "text", required: true, placeholder: "Upgrade the date library" },
    { id: "instructions", label: "Detailed instructions", kind: "area", required: true, rows: 6, placeholder: "What to do, and what done looks like" },
    { id: "context", label: "Additional context", kind: "area", rows: 3, placeholder: "Background, links, constraints (optional)" },
  ],
  title: (v) => `Task: ${v.title || "(untitled)"}`,
  objective: (v, c) => `Carry out this task${c.focus ? ` in ${c.focus}` : ""}: ${v.title || "see the instructions below"}. Do the work in the code rather than only describing it.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: "Before changing anything, understand the existing codebase around the task: read the relevant code, what depends on it, and its tests.",
      short: "Read the relevant code, its callers and its tests before changing anything.",
    }),
    R("identify", c),
    step("Follow the detailed instructions above. If something is ambiguous, pick the reading that best fits the existing code, say so, and carry on; stop only if you are truly blocked.", "Follow the instructions above; settle ambiguity from the existing code and say so."),
    R("rootCause", c, "Address what the task is really for, not only its literal wording; if a fix would only hide a problem, find the underlying cause instead."),
    R("edgeCases", c),
    R("implement", c),
    R("tests", c),
    R("runTests", c),
    extra("If the task changes behaviour that others rely on, update the docs too."),
  ],
  constraints: (v, c) => [R("conventions", c), R("minimal", c), R("reuse", c)],
  deliverables: (v, c) => [
    step("A summary of what you did and the result."),
    R("filesChanged", c),
    R("assumptions", c),
  ],
};
