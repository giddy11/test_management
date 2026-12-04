// modules/testGuide/domain/guideAgentPrompt.ts
// The testing-guide agent: what it is told, and the one reply shape it uses.
//
// The agent explores a codebase that lives on the developer's machine. It
// can't read files itself: each request is ONE step — the model picks the
// next action, the VS Code extension carries it out locally (read-only) and
// sends the output back with the next request. Every provider ServiceDesk4u
// supports can return structured JSON, but not all of them do tool calling,
// so a step is a JSON reply rather than a native tool call.
//
// Actions:
//   list_dir / read_file / grep   explore (run by the extension, read-only)
//   write_overview                the guide's title, personas, setup, notes
//   write_section                 one section; re-sending an id replaces it
//   finish                        the guide is complete
//
// The guide is written in parts so no single reply has to hold all of it.
import { z } from "zod";
import { inert, joinSections, section } from "../../ai/domain/prompt";

export const AGENT_ACTIONS = ["list_dir", "read_file", "grep", "write_overview", "write_section", "finish"] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export const agentStepSchema = z.object({
  thought: z.string().max(1000),
  action: z.enum(AGENT_ACTIONS),
  path: z.string().max(500),
  pattern: z.string().max(300),
  startLine: z.number().int(),
  payload: z.string().max(200_000),
  note: z.string().max(6000),
});
export type AgentStep = z.infer<typeof agentStepSchema>;

// Every property required, additionalProperties false — see AiGenerateRequest.
export const agentStepJsonSchema: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["thought", "action", "path", "pattern", "startLine", "payload", "note"],
  properties: {
    thought: {
      type: "string",
      description: "One short sentence for the developer watching: what you are doing now and why.",
    },
    action: { type: "string", enum: [...AGENT_ACTIONS] },
    path: {
      type: "string",
      description: "list_dir, read_file, grep: a path relative to the repository root ('' for the root). Otherwise ''.",
    },
    pattern: {
      type: "string",
      description: "grep: a JavaScript regular expression, case-insensitive. Otherwise ''.",
    },
    startLine: { type: "integer", description: "read_file: the first line to read, from 1. Otherwise 1." },
    payload: {
      type: "string",
      description: "write_overview, write_section: the JSON object, as a string. Otherwise ''.",
    },
    note: {
      type: "string",
      description:
        "What you learned from the LAST output that you will need later: exact button labels, headings, " +
        "messages, rules, roles, with path:line. Old outputs are dropped from the history; your notes are kept. " +
        "After mapping the feature, a note that starts with INVENTORY: and lists every point the request names (R1, R2...), " +
        "then numbers every capability a tester can reach (I1, I2...). " +
        "While writing, a note that starts with COVERAGE: done R1 I1 I2 | left R2 I3 I4. " +
        "After write_overview, a note that starts with PERSONAS: and lists the persona keys exactly as you wrote them. '' if nothing new.",
    },
  },
};

export { GUIDE_AGENT_SYSTEM_PROMPT } from "./guideAgentSystemPrompt";

export interface HistoryEntry {
  action: AgentAction;
  path: string;
  pattern: string;
  startLine: number;
  thought: string;
  note: string;
  // "" once the extension has dropped it from the history to save space.
  observation: string;
}

export interface GuideOutline {
  overviewWritten: boolean;
  sections: { id: string; title: string; checks: string[] }[];
}

export interface AgentPromptInput {
  request: string;
  projectName: string;
  repository: { name: string; tree: string };
  history: HistoryEntry[];
  outline: GuideOutline;
  maxSteps: number;
  update?: { mode: "refresh" | "extend"; changedFiles: string[]; currentGuide: string };
}

const UPDATE_INSTRUCTIONS = `You are UPDATING an existing guide, not writing a new one. The guide is in <current_guide>; the code changed since it was written, and <changed_files> lists the files that matter.
1. Read the changed files (and what they call) to find what changed for a tester: new or renamed buttons, messages, rules, roles, steps.
2. Rewrite only the sections whose steps no longer match the code, with write_section and the SAME section id. Keep the id of every check that still exists so testers' ticks stay attached; give new checks new ids.
3. A new flow gets a new section. Send write_overview only if personas, setup or warnings changed.
4. If nothing a tester would notice changed, finish without writing anything.
Then finish.`;

const EXTEND_INSTRUCTIONS = `You are EXTENDING an existing guide, not writing a new one. The guide is in <current_guide>. The person wants more covered, as described in <request>; the guide does not cover it yet, or not well enough.
1. Read <current_guide> first so you don't repeat what it already tests. Then map what <request> asks about the way you would for a new guide: grep to list every capability, read the code, and write an INVENTORY note of the request's points (R1, R2...) and the capabilities that are NOT yet covered. Cover each as deeply and as specifically as a new guide would (roles, validation, failure and edge cases, notifications for every recipient, states, persistence, variants).
2. Add the missing coverage as NEW sections: write_section with a NEW section id (one that is not in the guide). Existing sections stay exactly as they are; never resend one unless you can see all of its checks in <current_guide> and are adding checks to it, keeping every existing check and id as they are.
3. If the new areas bring in roles that aren't in the guide's personas, or setup the guide lacks, send write_overview with the existing overview plus the additions, never removing anything.
4. New checks get ids that are not in the guide. Write sections in the order a tester would follow them.
5. Before you finish, check every INVENTORY item against the new sections. When the requested areas are covered, finish.`;

function describeAction(h: HistoryEntry): string {
  switch (h.action) {
    case "list_dir":
      return `list_dir ${h.path || "."}`;
    case "read_file":
      return `read_file ${h.path} from line ${h.startLine}`;
    case "grep":
      return `grep /${h.pattern}/ in ${h.path || "."}`;
    default:
      return h.action;
  }
}

function renderHistory(history: HistoryEntry[]): string {
  return history
    .map((h, i) => {
      const lines = [`#${i + 1} ${describeAction(h)} — ${inert(h.thought)}`];
      if (h.note) lines.push(`note: ${inert(h.note)}`);
      lines.push(h.observation ? `output:\n${inert(h.observation)}` : "output: (removed to save space — rely on your notes)");
      return lines.join("\n");
    })
    .join("\n\n");
}

// The agent's own latest INVENTORY / COVERAGE note, pulled out of the history
// and shown on its own: notes are the agent's memory, but one buried among
// thirty others is easy to lose, and the inventory is what the guide is
// measured against.
function latestNote(history: HistoryEntry[], word: "INVENTORY" | "COVERAGE" | "PERSONAS"): string {
  const starts = new RegExp(`^\\s*${word}\\b`, "i");
  for (let i = history.length - 1; i >= 0; i--) {
    if (starts.test(history[i].note)) return history[i].note;
  }
  return "";
}

function renderOutline(outline: GuideOutline): string {
  const parts = [outline.overviewWritten ? "Overview: written." : "Overview: not written yet."];
  if (!outline.sections.length) parts.push("Sections: none yet.");
  for (const s of outline.sections) {
    parts.push(`Section ${s.id}: ${inert(s.title)}\n${s.checks.map((c) => `  - ${inert(c)}`).join("\n")}`);
  }
  return parts.join("\n");
}

export function buildGuideAgentPrompt(input: AgentPromptInput): string {
  const used = input.history.length;
  const left = Math.max(0, input.maxSteps - used);
  const hasInventory = Boolean(latestNote(input.history, "INVENTORY"));
  const budget =
    left <= Math.max(3, input.outline.sections.length + 2)
      ? `You have ${left} steps left. Stop exploring: write the most important missing coverage now, list what you could not reach in knownBehaviours, then finish.`
      : `This is step ${used + 1} of at most ${input.maxSteps}.` +
        (input.update || hasInventory || used < 2
          ? ""
          : " You have not written an INVENTORY note yet: map the feature and write it before you write sections.");

  return joinSections(
    input.update ? (input.update.mode === "extend" ? EXTEND_INSTRUCTIONS : UPDATE_INSTRUCTIONS) : "",
    section("request", inert(input.request)),
    section("project", `ServiceDesk4u project: ${inert(input.projectName)}`),
    section("repository", `Repository: ${inert(input.repository.name)}\nTop-level layout:\n${inert(input.repository.tree)}`),
    input.update && input.update.mode === "refresh"
      ? section("changed_files", input.update.changedFiles.map((f) => inert(f)).join("\n") || "(none listed)")
      : "",
    input.update ? section("current_guide", inert(input.update.currentGuide)) : "",
    section("inventory", inert(latestNote(input.history, "INVENTORY"))),
    section("coverage", inert(latestNote(input.history, "COVERAGE"))),
    section("personas", inert(latestNote(input.history, "PERSONAS"))),
    section("guide_so_far", renderOutline(input.outline)),
    section("history", renderHistory(input.history) || "No steps yet. Start exploring."),
    `${budget}\nReply with your next action as the JSON object.`
  );
}

// Added to the prompt when the agent says "finish" for the first time: the
// guide is checked against the agent's own inventory before it is saved.
export const REVIEW_INSTRUCTION = `You replied finish. Before the guide is saved, check it against your INVENTORY (above, if you wrote one; otherwise list the capabilities in scope now from your notes).
For every inventory item, and every point the request names (R1, R2...), find the check in <guide_so_far> that covers it. An item is covered only if a check tests it and the depth questions that apply to it are answered: every role and who is blocked, validation rules, failure and edge cases (doing it twice, acting on something cancelled, expired or already used), notifications for every recipient, empty and error states, what persists after a reload, and every variant.
- If something is missing or shallow, reply with the next write_section for it (a new section id, or the same id to replace one with more checks).
- If a section has vague lines ("verify it works", "fill in the form", "an error is shown"), checks that don't start by saying who logs in and where to go, or expected results that don't say exactly what appears, rewrite it with the same id.
- If part of the code in scope was never opened, reply with the read_file or grep that opens it.
- Reply finish only if everything is covered.
Begin your thought with "All covered:" or "Missing:" and name the items.`;
