// The prompt generator's templates and assembly: every category, the baseline
// rules, the workspace context the developer chooses, and what is left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, hasCodeContext, missingInputs } from "./build";
import { fence, fileRef } from "./format";
import { CATEGORIES, CATEGORY_LIST } from "./templates";
import { DEFAULT_CHOICES, EMPTY_FACTS, RULE_IDS, type CategoryId, type ContextChoices, type PromptRequest, type WorkspaceFacts } from "./types";

const NONE: ContextChoices = { activeFile: false, selection: false, relatedFiles: false, diagnostics: false, stack: false, patterns: false };
const ALL: ContextChoices = { activeFile: true, selection: true, relatedFiles: true, diagnostics: true, stack: true, patterns: true };

// The smallest inputs that satisfy each category.
const MINIMAL: Record<CategoryId, Record<string, string>> = {
  bug_fix: { title: "Login returns 500", description: "Users without a profile get a 500." },
  new_feature: { name: "Weekly digest", description: "Email a weekly summary." },
  refactor: { target: "server/orders/order.service.ts", problem: "One 600-line function does everything." },
  code_review: { target: "server/billing" },
  performance: { target: "GET /reports/export", symptom: "Takes 40 seconds with 50k rows." },
  testing: { target: "server/orders/order.service.ts" },
  documentation: { target: "the orders API" },
  explain: { target: "how an order is fulfilled" },
  database: { description: "Orders need a nullable discount_code column." },
  custom: { title: "Upgrade the date library", instructions: "Move from moment to date-fns." },
};

const facts: WorkspaceFacts = {
  folder: "/repo",
  activeFile: { path: "server/orders/order.service.ts", language: "typescript" },
  selection: { path: "server/orders/order.service.ts", language: "typescript", startLine: 10, endLine: 14, text: "const total = items.reduce((s, i) => s + i.price, 0);", truncated: false },
  diagnostics: [{ path: "server/orders/order.service.ts", line: 12, severity: "error", message: "Property 'price' does not exist on type 'Item'.", source: "ts" }],
  stack: {
    stack: ["server/ — TypeScript, Express, TypeORM, Jest", "client/ — TypeScript, React, Vite"],
    layout: ["server/ (backend)", "client/ (frontend)", "Organised by modules: server/modules/<name>/{routes, services}"],
    guidance: ["CLAUDE.md"],
    commands: [{ where: "server/", command: "npm test", purpose: "test" }],
  },
};

function req(category: CategoryId, over: Partial<PromptRequest> = {}): PromptRequest {
  return { category, values: MINIMAL[category], agent: "generic", detail: "standard", choices: NONE, facts: EMPTY_FACTS, relatedFiles: [], extras: [], ...over };
}

const section = (text: string, name: string) => text.split(new RegExp(`^## ${name}\\n`, "m"))[1]?.split(/^## /m)[0] ?? "";

test("all ten categories are offered, each with its own fields", () => {
  assert.deepEqual(
    CATEGORY_LIST.map((c) => c.label),
    ["Bug Fix", "New Feature", "Code Refactoring", "Code Review", "Performance Optimization", "Testing", "Documentation", "Code Explanation", "Database Changes", "Custom Task"]
  );
  assert.equal(new Set(CATEGORY_LIST.map((c) => c.id)).size, 10);
  // The fields the brief asks for.
  assert.deepEqual(CATEGORIES.bug_fix.fields.map((f) => f.id), ["title", "description", "steps", "expected", "actual", "error", "area"]);
  assert.deepEqual(CATEGORIES.new_feature.fields.map((f) => f.id), ["name", "description", "business", "expected", "module", "criteria"]);
  assert.deepEqual(CATEGORIES.refactor.fields.map((f) => f.id), ["target", "problem", "improvement", "constraints"]);
  assert.deepEqual(CATEGORIES.custom.fields.map((f) => f.id), ["title", "instructions", "context"]);
  for (const c of CATEGORY_LIST) assert.ok(c.fields.length <= 7, `${c.id} has too many fields`);
});

test("every category builds a structured prompt from its required fields alone", () => {
  for (const c of CATEGORY_LIST) {
    const { text } = buildPrompt(req(c.id));
    const at = ["# ", "## Objective", "## Context", "## Instructions", "## Constraints", "## Deliverables"].map((h) => text.indexOf(h));
    assert.ok(at.every((i) => i >= 0) && at.every((v, i) => i === 0 || v > at[i - 1]), `${c.id}: sections missing or out of order`);
    assert.doesNotMatch(text, /undefined|\[object|\{\{/, c.id);
    assert.deepEqual(missingInputs(c.id, MINIMAL[c.id], false), [], c.id);
  }
});

test("every prompt carries all twelve baseline rules, at every level of detail", () => {
  for (const c of CATEGORY_LIST) {
    for (const detail of ["concise", "standard", "thorough"] as const) {
      const r = buildPrompt(req(c.id, { detail }));
      assert.deepEqual([...r.rules].sort(), [...RULE_IDS].sort(), `${c.id} (${detail})`);
    }
  }
});

test("the baseline reads as the brief asks, in a prompt that changes code", () => {
  const { text } = buildPrompt(req("bug_fix"));
  assert.match(text, /understand the existing code/i);
  assert.match(text, /modules, files and dependencies/);
  assert.match(text, /architecture, coding conventions and naming/);
  assert.match(text, /no unnecessary rewrites/);
  assert.match(text, /underlying cause|root cause/);
  assert.match(text, /edge cases/);
  assert.match(text, /Reuse existing services, utilities, components and patterns/);
  assert.match(text, /Make the changes in the code|Implement the fix in the code/);
  assert.match(text, /Add a regression test/);
  assert.match(text, /Run the appropriate tests/);
  assert.match(text, /Explain which files you modified and why/);
  assert.match(text, /assumptions/);
});

test("the prompts are specific to their category, not one template with different titles", () => {
  const instructions = CATEGORY_LIST.map((c) => section(buildPrompt(req(c.id)).text, "Instructions"));
  assert.equal(new Set(instructions).size, 10);
  const t = (id: CategoryId) => buildPrompt(req(id)).text;
  assert.match(t("bug_fix"), /Reproduce the bug first/);
  assert.match(t("bug_fix"), /fails without the fix and passes with it/);
  assert.match(t("new_feature"), /most similar existing feature/);
  assert.match(t("new_feature"), /acceptance criterion/);
  assert.match(t("refactor"), /characterization tests/);
  assert.match(t("refactor"), /Preserve existing behaviour/);
  assert.match(t("performance"), /Measure first|baseline/);
  assert.match(t("performance"), /Behaviour must not change/);
  assert.match(t("testing"), /Don't change production code to make a test pass/);
  assert.match(t("documentation"), /Verify every statement against the code/);
  assert.match(t("documentation"), /Change documentation and comments only/);
  assert.match(t("database"), /Never connect to a real, shared or production database/);
  assert.match(t("database"), /Don't edit a migration that has already been committed or applied/);
  assert.match(t("custom"), /Follow the detailed instructions above/);
});

test("a review and an explanation are read-only and don't ask for changes", () => {
  for (const id of ["code_review", "explain"] as const) {
    const { text } = buildPrompt(req(id));
    assert.match(text, /read-only|Don't change any code|don't modify, create or delete any file/i, id);
    assert.doesNotMatch(text, /Make the changes in the code|Implement the fix|Add or update the relevant tests for the change/, id);
  }
  const review = buildPrompt(req("code_review")).text;
  assert.match(review, /severity/);
  assert.match(review, /file:line|file and line/);
});

test("code review can review the uncommitted changes with no target at all", () => {
  assert.deepEqual(missingInputs("code_review", {}, false), ["File or module"]);
  assert.deepEqual(missingInputs("code_review", { scope: "uncommitted" }, false), []);
  const { text } = buildPrompt(req("code_review", { values: { scope: "uncommitted" } }));
  assert.match(text, /git diff/);
  assert.match(text, /Review: my changes/);
});

test("optional fields can stay empty, and nothing empty is printed", () => {
  const { text } = buildPrompt(req("bug_fix"));
  assert.doesNotMatch(text, /Expected behaviour|Actual behaviour|Error message|Steps to reproduce|Related file/);
  assert.match(text, /\*\*Bug title:\*\* Login returns 500/);
  const filled = buildPrompt(
    req("bug_fix", {
      values: { ...MINIMAL.bug_fix, steps: "Open login\nSubmit", expected: "A session", actual: "A 500", error: "TypeError: x is undefined\n    at login (a.ts:3:1)", area: "server/auth" },
    })
  ).text;
  assert.match(filled, /1\. Open login\n2\. Submit/);
  assert.match(filled, /\*\*Expected behaviour:\*\* A session/);
  assert.match(filled, /```\nTypeError: x is undefined/);
  assert.match(filled, /Start in `server\/auth`\./);
});

test("required inputs are named; selected code or an attached file can stand in for a target", () => {
  assert.deepEqual(missingInputs("bug_fix", {}, false), ["Bug title", "Bug description"]);
  assert.deepEqual(missingInputs("bug_fix", { title: "x" }, true), ["Bug description"]);
  assert.deepEqual(missingInputs("refactor", { problem: "tangled" }, false), ["Target file or module"]);
  assert.deepEqual(missingInputs("refactor", { problem: "tangled" }, true), []);
  assert.deepEqual(missingInputs("custom", { title: "t" }, false), ["Detailed instructions"]);
  assert.equal(hasCodeContext({ choices: ALL, facts, relatedFiles: [] }), true);
  assert.equal(hasCodeContext({ choices: NONE, facts, relatedFiles: ["a.ts"] }), false);
  assert.equal(hasCodeContext({ choices: { ...NONE, relatedFiles: true }, facts: EMPTY_FACTS, relatedFiles: ["a.ts"] }), true);
  // A secrets file doesn't count as code the prompt can use.
  assert.equal(hasCodeContext({ choices: { ...NONE, relatedFiles: true }, facts: EMPTY_FACTS, relatedFiles: [".env"] }), false);
});

test("the level of detail changes the length, never the rules", () => {
  const len = (detail: "concise" | "standard" | "thorough") => buildPrompt(req("bug_fix", { detail })).text.length;
  assert.ok(len("concise") < len("standard"), "concise is shorter");
  assert.ok(len("standard") < len("thorough"), "thorough is longer");
  assert.match(buildPrompt(req("bug_fix", { detail: "thorough" })).text, /If you can't reproduce the bug/);
  assert.doesNotMatch(buildPrompt(req("bug_fix")).text, /If you can't reproduce the bug/);
});

test("the workspace context is only what the developer chose", () => {
  const off = buildPrompt(req("refactor", { choices: NONE, facts, relatedFiles: ["server/orders/order.repo.ts"] })).text;
  assert.doesNotMatch(off, /Selected code|Active file|Related files|Tech stack|Commands:|Problems VS Code|order\.repo/);

  const on = buildPrompt(req("refactor", { choices: ALL, facts, relatedFiles: ["server/orders/order.repo.ts"] })).text;
  assert.match(on, /### Selected code\n\n`server\/orders\/order\.service\.ts`, lines 10–14\n\n```typescript\nconst total/);
  assert.match(on, /Active file: `server\/orders\/order\.service\.ts` \(typescript\)/);
  assert.match(on, /Related files:\n  - `server\/orders\/order\.repo\.ts`/);
  assert.match(on, /### Problems VS Code reports\n\n- `server\/orders\/order\.service\.ts`:12 \(error, ts\): Property 'price'/);
  assert.match(on, /Tech stack:\n  - server\/ — TypeScript, Express, TypeORM, Jest/);
  assert.match(on, /`npm test` in server\/ \(test\)/);
  assert.match(on, /Organised by modules/);
  assert.match(on, /Project guidance, read it first: `CLAUDE\.md`/);
  // The commands for this project are also named where tests are to be run.
  assert.match(on, /In this project: `npm test` in server\//);

  const stackOnly = buildPrompt(req("refactor", { choices: { ...NONE, stack: true }, facts })).text;
  assert.match(stackOnly, /Tech stack/);
  assert.doesNotMatch(stackOnly, /Organised by modules|read it first/);
  const patternsOnly = buildPrompt(req("refactor", { choices: { ...NONE, patterns: true }, facts })).text;
  assert.match(patternsOnly, /Organised by modules/);
  assert.doesNotMatch(patternsOnly, /Tech stack|`npm test`/);
});

test("the selected code stands in for a target, and names where the task is", () => {
  const values = { problem: "Too long" };
  const { text } = buildPrompt(req("refactor", { values, choices: { ...NONE, selection: true }, facts }));
  assert.match(text, /Refactor `server\/orders\/order\.service\.ts` \(lines 10–14\)/);
  assert.deepEqual(missingInputs("refactor", values, hasCodeContext({ choices: { ...NONE, selection: true }, facts, relatedFiles: [] })), []);
});

test("code containing backticks can't break out of its fence", () => {
  const code = "const s = `a ${b}`;\n```\nnot a fence end\n```";
  const f = fence(code, "ts");
  assert.ok(f.startsWith("````ts\n") && f.endsWith("\n````"));
  const sel = { ...facts.selection!, text: code };
  const { text } = buildPrompt(req("explain", { choices: { ...NONE, selection: true }, facts: { ...facts, selection: sel } }));
  assert.match(text, /````typescript\nconst s = `a/);
});

test("a selection from a file with secrets is left out, with a warning", () => {
  const secret = { ...facts, activeFile: { path: ".env", language: "dotenv" }, selection: { ...facts.selection!, path: ".env", text: "API_KEY=abc" } };
  const r = buildPrompt(req("explain", { choices: ALL, facts: secret, relatedFiles: ["config/secrets.pem", "src/app.ts"] }));
  assert.doesNotMatch(r.text, /API_KEY|\.env|secrets\.pem/);
  assert.match(r.text, /src\/app\.ts/);
  assert.equal(r.warnings.length, 3);
  assert.match(r.warnings.join("\n"), /secrets/);
});

test("a long selection is flagged as cut", () => {
  const sel = { ...facts.selection!, truncated: true };
  const r = buildPrompt(req("explain", { choices: { ...NONE, selection: true }, facts: { ...facts, selection: sel } }));
  assert.match(r.text, /only the start is shown/);
  assert.equal(r.warnings.length, 1);
});

test("each tool gets its own way to point at a file, and ChatGPT is told it can't see the repository", () => {
  const ctx = { choices: { ...NONE, activeFile: true }, facts };
  const p = "server/orders/order.service.ts";
  assert.match(buildPrompt(req("explain", { ...ctx, agent: "claude_code" })).text, new RegExp(`Active file: @${p.replace(/\./g, "\\.")}`));
  assert.match(buildPrompt(req("explain", { ...ctx, agent: "cursor" })).text, /Active file: @server/);
  assert.match(buildPrompt(req("explain", { ...ctx, agent: "windsurf" })).text, /Active file: @server/);
  assert.match(buildPrompt(req("explain", { ...ctx, agent: "copilot" })).text, /Active file: #file:server/);
  assert.match(buildPrompt(req("explain", { ...ctx, agent: "generic" })).text, /Active file: `server/);
  assert.equal(fileRef("my docs/a b.md", "cursor"), "`my docs/a b.md`");

  const chat = buildPrompt(req("bug_fix", { agent: "chatgpt", choices: { ...NONE, stack: true }, facts })).text;
  assert.match(chat, /You can't see my repository/);
  assert.match(chat, /give me the exact commands to run/i);
  assert.doesNotMatch(chat, /In this project: `npm test`/);
  assert.doesNotMatch(buildPrompt(req("bug_fix", { agent: "claude_code" })).text, /You can't see my repository/);
});

test("facts from a bug report or analysis get their own sections", () => {
  const { text } = buildPrompt(req("bug_fix", { extras: [{ heading: "Bug report (ServiceDesk4u)", body: "- Severity: Major" }, { heading: "Empty", body: "   " }] }));
  assert.match(text, /### Bug report \(ServiceDesk4u\)\n\n- Severity: Major/);
  assert.doesNotMatch(text, /### Empty/);
});

test("the default choices include the selection, related files, stack and patterns but not the active file", () => {
  assert.deepEqual(DEFAULT_CHOICES, { activeFile: false, selection: true, relatedFiles: true, diagnostics: false, stack: true, patterns: true });
});
