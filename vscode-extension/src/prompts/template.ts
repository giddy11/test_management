// src/prompts/template.ts — what a category template is, and the baseline
// rules every prompt carries.
//
// A template (templates/*.ts) supplies what is specific to its category: the
// fields, the objective, the steps, the constraints and the deliverables. The
// twelve baseline rules (understand the code first, follow its conventions, no
// unrelated changes, tests, report …) live here once, in two flavours: for work
// that changes code, and for read-only work (a review, an explanation). A
// template takes each rule as it is or words it for its own task.
import type { AgentId, CategoryId, DetailLevel, FieldDef, RuleId, StackCommand } from "./types";

export type Values = Record<string, string>;

// A prompt started from several bugs or features at once (see combineSources in
// sources.ts) carries how many in a hidden value, so the templates word the
// objective and steps for all of them.
export const COUNT_KEY = "count";
export const manyOf = (v: Values): number => {
  const n = Number(v[COUNT_KEY]);
  return Number.isInteger(n) && n > 1 ? n : 0;
};

export interface Item {
  text: string;
  short?: string; // the wording for the "concise" level
  only?: "thorough"; // left out unless the level is "thorough"
  rule?: RuleId;
}

export interface BuildContext {
  agent: AgentId;
  detail: DetailLevel;
  focus: string | null; // the file or module the task is about, as written for the prompt
  commands: StackCommand[]; // known build/test commands, when the developer included the stack
  hasCode: boolean; // selected code or a file is attached
}

export interface CategoryDef {
  id: CategoryId;
  label: string;
  description: string;
  icon: string;
  mode: "change" | "readonly";
  fields: FieldDef[];
  // Names of required inputs still missing. Default: the fields marked required.
  needs?(v: Values, hasCode: boolean): string[];
  title(v: Values): string;
  objective(v: Values, c: BuildContext): string;
  instructions(v: Values, c: BuildContext): Item[];
  constraints(v: Values, c: BuildContext): Item[];
  deliverables(v: Values, c: BuildContext): Item[];
}

export const step = (text: string, short?: string): Item => ({ text, short });
// A step only the "thorough" level asks for.
export const extra = (text: string): Item => ({ text, only: "thorough" });

type Wording = string | { text: string; short?: string };

const CHANGE: Record<RuleId, { text: string; short: string }> = {
  understand: {
    text: "Before changing anything, understand the existing codebase around the task: read the relevant code, the code that calls it, and its tests.",
    short: "Read the relevant code, its callers and its tests before changing anything.",
  },
  identify: {
    text: "Identify the modules, files and dependencies involved, and what depends on them.",
    short: "Identify the modules, files and dependencies involved.",
  },
  conventions: {
    text: "Follow the project's existing architecture, coding conventions and naming patterns. Match how the neighbouring code is written.",
    short: "Follow the existing architecture, conventions and naming.",
  },
  minimal: {
    text: "Keep the change focused: no unnecessary rewrites and no unrelated changes (renames, reformatting, drive-by fixes). List anything else you notice instead of changing it.",
    short: "No unnecessary rewrites or unrelated changes.",
  },
  rootCause: {
    text: "Work out the underlying cause and address it, rather than applying a superficial fix.",
    short: "Address the underlying cause, not a superficial fix.",
  },
  edgeCases: {
    text: "Consider edge cases and possible side effects, including the code that depends on what you change.",
    short: "Consider edge cases and side effects.",
  },
  reuse: {
    text: "Reuse existing services, utilities, components and patterns where appropriate instead of adding new ones.",
    short: "Reuse existing services, utilities and patterns.",
  },
  implement: {
    text: "Make the changes in the code. Don't stop at explaining what should be done.",
    short: "Make the changes; don't just describe them.",
  },
  tests: {
    text: "Add or update the relevant tests for the change.",
    short: "Add or update relevant tests.",
  },
  runTests: {
    text: "Run the appropriate tests (and the project's type-check and lint, if it has them) and report the results, including anything that fails or that you couldn't run.",
    short: "Run the relevant tests and report the results.",
  },
  filesChanged: {
    text: "Explain which files you modified and why.",
    short: "List the files you modified and why.",
  },
  assumptions: {
    text: "Highlight any assumptions you made, limitations, and outstanding issues.",
    short: "State assumptions, limitations and open issues.",
  },
};

// The same rules for work that must not change anything.
const READ_ONLY: Record<RuleId, { text: string; short: string }> = {
  ...CHANGE,
  conventions: {
    text: "Judge and explain the code by this project's own architecture, conventions and naming patterns, not generic ones.",
    short: "Use the project's own conventions as the yardstick.",
  },
  minimal: {
    text: "This is read-only: don't modify, create or delete any file.",
    short: "Read-only: change no files.",
  },
  rootCause: {
    text: "Look for underlying causes, not only surface symptoms.",
    short: "Look for underlying causes, not only symptoms.",
  },
  edgeCases: {
    text: "Consider edge cases and side effects, including what depends on this code.",
    short: "Consider edge cases and side effects.",
  },
  reuse: {
    text: "Note where existing services, utilities, components and patterns are (or should have been) reused.",
    short: "Note where existing code is, or should be, reused.",
  },
  implement: {
    text: "Deliver the work itself: concrete, specific points tied to the code, not generic advice.",
    short: "Be concrete and tie every point to the code.",
  },
  tests: {
    text: "Look at the existing tests for this code and say what they cover and what they miss.",
    short: "Say what the existing tests cover and miss.",
  },
  runTests: {
    text: "If the project has tests or linters, you may run them (without changing anything) to back up what you say, and report the results.",
    short: "You may run existing tests or linters to back up your points.",
  },
  filesChanged: {
    text: "List the files you examined. No file should have been modified.",
    short: "List the files you examined.",
  },
};

// The rule `id` for this kind of work, in the template's own words when it
// gives them. `runTests` also names this project's commands when they're known.
export function rulesFor(mode: CategoryDef["mode"]) {
  const base = mode === "readonly" ? READ_ONLY : CHANGE;
  return (id: RuleId, c: BuildContext, wording?: Wording): Item => {
    const given = typeof wording === "string" ? { text: wording } : wording;
    const w = given ?? base[id];
    let text = w.text;
    let short = (w as { short?: string }).short ?? (given ? undefined : base[id].short);
    if (id === "runTests" && !given) {
      if (c.agent === "chatgpt") {
        text = "You can't run anything here, so give me the exact commands to run the relevant tests, type-check and lint, and say what output to expect.";
        short = "Give me the exact commands to run the tests.";
      } else {
        const tests = c.commands.filter((x) => x.purpose === "test").slice(0, 3);
        if (tests.length && mode === "change") text += ` In this project: ${tests.map((t) => `\`${t.command}\` in ${t.where}`).join("; ")}.`;
      }
    }
    return { text, short, rule: id };
  };
}
