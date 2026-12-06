// templates/explain.ts — "Code Explanation": read-only, grounded in the code.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("readonly");

const DEPTH: Record<string, string> = {
  overview: "a short overview: the purpose and the main pieces",
  steps: "a step-by-step walk through a typical run, with file and line references",
  deep: "a deep dive: structure, flow, data, error handling, and the non-obvious parts",
};

export const explain: CategoryDef = {
  id: "explain",
  label: "Code Explanation",
  icon: "💡",
  description: "Understand an unfamiliar module, class, function or flow, without changing it.",
  mode: "readonly",
  fields: [
    { id: "target", label: "Module, class, function or flow", kind: "text", required: "unless-code", placeholder: "How an order moves from checkout to fulfilment" },
    { id: "question", label: "What do you want to understand?", kind: "area", rows: 3, placeholder: "e.g. where the discount is applied, and why (optional)" },
    {
      id: "depth",
      label: "How deep",
      kind: "select",
      options: [
        { value: "steps", label: "Step by step" },
        { value: "overview", label: "Short overview" },
        { value: "deep", label: "Deep dive" },
      ],
    },
  ],
  title: (v) => `Explain: ${v.target || "the selected code"}`,
  objective: (v, c) =>
    `Help me understand ${c.focus ?? "the code below"}${v.question ? ` (see my question below)` : ""}. Give me ${DEPTH[v.depth] ?? DEPTH.steps}. Explain; don't change any code.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Read the code first: the entry points, the main types and functions, what calls them and what they call. Base the explanation on code you actually read, not on guesses from the names.`,
      short: "Read the entry points, main types and callers; explain only what you read.",
    }),
    R("identify", c, "Identify the key modules, files and dependencies, and how they fit together."),
    step("Explain in layers: the purpose (what it is for and why it exists); the structure (the key files, classes and functions, and their roles); the flow (step through a typical call, with file and line references); the data (inputs, outputs, state, what is stored, side effects); and the gotchas (invariants, non-obvious behaviour, error handling).", "Explain purpose, structure, flow, data and gotchas, with file and line references."),
    R("rootCause", c, "Where something is surprising, explain why it is that way as far as the code and its history show, and say when you are inferring."),
    R("edgeCases", c),
    R("reuse", c),
    R("tests", c, "Point to the tests that document the behaviour, and say what they tell us."),
    R("runTests", c),
    R("implement", c, "Make it concrete: use real names and file:line references from this codebase, and a small example of a typical input and what happens to it."),
    extra("Add a short diagram (Mermaid or ASCII) of the main flow."),
  ],
  constraints: (v, c) => [
    R("minimal", c, "This is read-only: don't modify, create or delete any file."),
    R("conventions", c),
    step("Separate what the code does from what you infer, and say so when you can't tell. Don't invent behaviour.", "Separate what the code does from what you infer."),
    step("If something looks wrong or risky, mention it separately at the end instead of folding it into the explanation."),
  ],
  deliverables: (v, c) => [
    step("The explanation, in the layers above."),
    step("A reading list: the few files to read, in order, to learn this area."),
    R("filesChanged", c),
    R("assumptions", c, "Open questions and anything you could not determine from the code."),
  ],
};
