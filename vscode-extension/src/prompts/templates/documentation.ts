// templates/documentation.ts — "Documentation": accurate docs written from the code.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

const KIND: Record<string, string> = {
  readme: "README",
  api: "API documentation",
  architecture: "architecture overview",
  comments: "code comments and docstrings",
  runbook: "setup and operations guide",
  changelog: "changelog or release notes",
  other: "documentation",
};

export const documentation: CategoryDef = {
  id: "documentation",
  label: "Documentation",
  icon: "📝",
  description: "Create or update technical documentation that matches the code.",
  mode: "change",
  fields: [
    { id: "target", label: "What to document", kind: "text", required: "unless-code", placeholder: "The orders API, or server/modules/orders" },
    {
      id: "kind",
      label: "Kind of documentation",
      kind: "select",
      options: [
        { value: "other", label: "Whatever fits best" },
        { value: "readme", label: "README" },
        { value: "api", label: "API documentation" },
        { value: "architecture", label: "Architecture overview" },
        { value: "comments", label: "Code comments / docstrings" },
        { value: "runbook", label: "Setup and operations guide" },
        { value: "changelog", label: "Changelog / release notes" },
      ],
    },
    { id: "audience", label: "Audience", kind: "text", placeholder: "e.g. new developers on the team (optional)" },
    { id: "notes", label: "What it should cover", kind: "area", rows: 3, placeholder: "Topics, questions it must answer (optional)" },
  ],
  title: (v) => `Documentation: ${v.target || "the selected code"}`,
  objective: (v, c) =>
    `Write or update the ${KIND[v.kind] ?? "documentation"} for ${c.focus ?? "the code below"}${v.audience ? `, for ${v.audience.trim()}` : ""}, so that it is accurate and matches what the code does today.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Read ${c.focus ?? "the code"} to learn what it actually does (entry points, options, configuration, behaviour and errors), and read the existing docs and comments for it.`,
      short: "Read the code to learn what it actually does, and the existing docs for it.",
    }),
    R("identify", c, "Find where documentation for this kind of thing already lives (README sections, docs folder, docstrings) and the style it uses: headings, tone, examples."),
    R("rootCause", c, "Verify every statement against the code, not against old comments or docs: commands, file paths, environment variables, endpoints, parameters, defaults. If the code and the docs disagree, the code wins; say what was wrong."),
    R("implement", c, "Write the documentation in the files, not in your answer. Update existing docs in place rather than adding a parallel copy. Cover what it is for, how to use or run it (with examples), configuration, and its limits and failure modes."),
    R("edgeCases", c, "Document the parts people get wrong: non-obvious behaviour, required order of steps, defaults, error messages and what to do about them."),
    R("reuse", c, "Link to existing docs instead of repeating them, and reuse the project's terms."),
    R("tests", c, "If the docs contain commands or code examples, check that they work, and keep them in step with any tests that cover them."),
    R("runTests", c, "Run the commands and examples you wrote if it is safe to do so, and any docs, lint or link checks the project has. Report what you ran and what you couldn't."),
    extra("List other docs you noticed that are out of date, without changing them."),
  ],
  constraints: (v, c) => [
    R("minimal", c, "Change documentation and comments only. Don't change code behaviour, and don't reformat code."),
    R("conventions", c),
    step("No placeholder text, TODOs or invented behaviour. If you can't confirm something, say it is unconfirmed.", "No placeholders or invented behaviour."),
    step("Never put real secrets, tokens or personal data in the docs; use obvious placeholders.", "Use placeholders for secrets and personal data."),
    step("Docstrings and comments explain why and the contract, not what the next line does."),
  ],
  deliverables: (v, c) => [
    R("filesChanged", c, "The documentation files created or updated, and what changed in each."),
    step("Anything you couldn't verify, and how you checked the rest."),
    R("assumptions", c),
  ],
};
