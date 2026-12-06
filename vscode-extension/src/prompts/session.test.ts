// The prompt generator's session: what the view can do, and what it gets back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PromptSession, PREFS_KEY, TEMPLATES_KEY, type PromptHost, type SessionState, type ToView } from "./session";
import { EMPTY_FACTS, type PromptSource, type WorkspaceFacts } from "./types";

const selection = { path: "server/a.ts", language: "typescript", startLine: 3, endLine: 5, text: "const x = 1;", truncated: false };

function make(over: { facts?: WorkspaceFacts; picked?: string[]; name?: string; confirm?: boolean; store?: Record<string, unknown> } = {}) {
  const store: Record<string, unknown> = over.store ?? {};
  const sent: ToView[] = [];
  const copied: string[] = [];
  const notes: string[] = [];
  const asked: string[] = [];
  const host: PromptHost = {
    facts: async () => over.facts ?? EMPTY_FACTS,
    pickFiles: async () => over.picked ?? [],
    copy: async (t) => void copied.push(t),
    askName: async () => over.name,
    confirm: async (m) => (asked.push(m), over.confirm ?? true),
    notify: (m) => void notes.push(m),
    load: <T>(k: string, fallback: T) => (store[k] as T) ?? fallback,
    save: async (k, v) => void (store[k] = v),
  };
  const session = new PromptSession(host, (m) => sent.push(m));
  const last = () => [...sent].reverse().find((m): m is SessionState => m.type === "state")!;
  return { session, sent, copied, notes, asked, store, last };
}

test("it opens on Bug Fix with the context defaults, and offers all ten categories", async () => {
  const { session, last } = make();
  await session.handle({ type: "ready" });
  const s = last();
  assert.equal(s.category, "bug_fix");
  assert.equal(s.categories.length, 10);
  assert.equal(s.agent, "generic");
  assert.equal(s.detail, "standard");
  assert.equal(s.prompt, null);
});

test("generating needs the required fields, and says which ones are missing", async () => {
  const { session, last } = make();
  await session.handle({ type: "generate" });
  assert.deepEqual(last().missing, ["Bug title", "Bug description"]);
  assert.equal(last().prompt, null);
  await session.handle({ type: "update", values: { title: "Login 500", description: "Fails for new users" } });
  await session.handle({ type: "generate" });
  assert.deepEqual(last().missing, []);
  assert.match(last().prompt!, /^# Fix bug: Login 500/);
  assert.ok(last().tokens > 100);
  assert.equal(last().stale, false);
});

test("each category keeps its own inputs; switching back finds them again", async () => {
  const { session, last } = make();
  await session.handle({ type: "update", values: { title: "Login 500" } });
  const rev = last()?.rev;
  await session.handle({ type: "setCategory", category: "custom" });
  assert.equal(last().category, "custom");
  assert.deepEqual(last().values, {});
  assert.ok(last().rev > (rev ?? 0));
  await session.handle({ type: "update", values: { title: "Upgrade", instructions: "Do it" } });
  await session.handle({ type: "setCategory", category: "bug_fix" });
  assert.equal(last().values.title, "Login 500");
  await session.handle({ type: "setCategory", category: "no_such" as never });
  assert.equal(last().category, "bug_fix");
});

test("typing after a prompt exists marks it out of date, without redrawing the form", async () => {
  const { session, sent, last } = make();
  await session.handle({ type: "update", values: { title: "t", description: "d" } });
  assert.equal(sent.length, 0, "typing alone sends nothing");
  await session.handle({ type: "generate" });
  const rev = last().rev;
  await session.handle({ type: "update", values: { description: "d2" } });
  assert.equal(last().stale, true);
  assert.equal(last().rev, rev, "same revision: the form stays as it is");
  await session.handle({ type: "generate" });
  assert.equal(last().stale, false);
  assert.match(last().prompt!, /d2/);
});

test("the selection is read when you generate, not when the view last looked", async () => {
  let facts: WorkspaceFacts = EMPTY_FACTS;
  const { session, last } = make();
  (session as unknown as { host: PromptHost }).host.facts = async () => facts;
  await session.handle({ type: "setCategory", category: "explain" });
  await session.handle({ type: "update", values: { question: "why?" } });
  await session.handle({ type: "generate" });
  assert.deepEqual(last().missing, ["Module, class, function or flow"]);
  facts = { ...EMPTY_FACTS, folder: "/r", selection };
  await session.handle({ type: "generate" });
  assert.deepEqual(last().missing, []);
  assert.match(last().prompt!, /const x = 1;/);
  assert.equal(last().facts.selection?.path, "server/a.ts");
  // Turning the selection off takes it out again, and needs a target again.
  await session.handle({ type: "setOptions", choices: { selection: false } });
  assert.equal(last().stale, true);
  await session.handle({ type: "generate" });
  assert.deepEqual(last().missing, ["Module, class, function or flow"]);
});

test("editing the prompt is kept, copied as edited, and asks before it is replaced", async () => {
  const c = make({ confirm: false });
  await c.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await c.session.handle({ type: "generate" });
  const original = c.last().prompt!;
  await c.session.handle({ type: "editPrompt", text: `${original}\nAlso: be careful.` });
  await c.session.handle({ type: "copy" });
  assert.match(c.copied[0], /Also: be careful\.$/);
  assert.equal(c.sent[c.sent.length - 1].type, "copied");
  // Regenerating would lose the edit: declined, so it stays.
  await c.session.handle({ type: "generate" });
  assert.equal(c.asked.length, 1);
  assert.match(c.last().prompt!, /Also: be careful/);
  assert.equal(c.last().edited, true);
  // Switching category would too.
  await c.session.handle({ type: "setCategory", category: "custom" });
  assert.equal(c.last().category, "bug_fix");

  const ok = make({ confirm: true });
  await ok.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await ok.session.handle({ type: "generate" });
  await ok.session.handle({ type: "editPrompt", text: "my version" });
  await ok.session.handle({ type: "generate" });
  assert.match(ok.last().prompt!, /^# Fix bug/);
  assert.equal(ok.last().edited, false);
});

test("an unedited prompt is replaced without asking", async () => {
  const c = make({ confirm: false });
  await c.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await c.session.handle({ type: "generate" });
  await c.session.handle({ type: "generate" });
  await c.session.handle({ type: "setCategory", category: "custom" });
  assert.equal(c.asked.length, 0);
  assert.equal(c.last().category, "custom");
});

test("copy does nothing before there is a prompt", async () => {
  const c = make();
  await c.session.handle({ type: "copy" });
  assert.deepEqual(c.copied, []);
});

test("clear resets the inputs, files, source and prompt", async () => {
  const c = make();
  await c.session.openWith(source());
  assert.ok(c.last().prompt);
  await c.session.handle({ type: "clear" });
  const s = c.last();
  assert.deepEqual([s.values, s.related, s.source, s.prompt, s.stale, s.missing], [{}, [], null, null, false, []]);
});

function source(): PromptSource {
  return {
    label: "BF-014",
    category: "bug_fix",
    values: { title: "BF-014: Login 500", description: "Fails for new users", error: "TypeError: x" },
    extras: [{ heading: "Bug report (ServiceDesk4u)", body: "- Severity: Major" }],
    relatedFiles: ["server/auth/login.ts", ".env"],
  };
}

test("starting from a bug report fills the form and generates the prompt at once", async () => {
  const c = make();
  await c.session.openWith(source());
  const s = c.last();
  assert.equal(s.category, "bug_fix");
  assert.equal(s.values.title, "BF-014: Login 500");
  assert.deepEqual(s.source, { label: "BF-014" });
  assert.match(s.prompt!, /# Fix bug: BF-014: Login 500/);
  assert.match(s.prompt!, /### Bug report \(ServiceDesk4u\)/);
  assert.match(s.prompt!, /server\/auth\/login\.ts/);
  assert.match(s.prompt!, /TypeError: x/);
  // A file with secrets is never named.
  assert.doesNotMatch(s.prompt!, /\.env/);
  assert.equal(s.warnings.length, 1);
  // Detaching it takes the report's details out on the next generate.
  await c.session.handle({ type: "detachSource" });
  assert.equal(c.last().source, null);
  assert.equal(c.last().stale, true);
  await c.session.handle({ type: "generate" });
  assert.doesNotMatch(c.last().prompt!, /Bug report \(ServiceDesk4u\)/);
});

test("related files can be added, de-duplicated and removed", async () => {
  const c = make({ picked: ["a.ts", "b.ts"] });
  await c.session.handle({ type: "addFiles" });
  await c.session.handle({ type: "addFiles" });
  assert.deepEqual(c.last().related, ["a.ts", "b.ts"]);
  await c.session.handle({ type: "removeFile", path: "a.ts" });
  assert.deepEqual(c.last().related, ["b.ts"]);
});

test("the chosen tool, level and context are remembered between sessions", async () => {
  const first = make();
  await first.session.handle({ type: "setOptions", agent: "cursor", detail: "thorough", choices: { activeFile: true, stack: false } });
  const stored = first.store[PREFS_KEY] as { agent: string; detail: string; choices: Record<string, boolean> };
  assert.equal(stored.agent, "cursor");
  assert.equal(stored.choices.activeFile, true);
  assert.equal(stored.choices.stack, false);

  const second = make({ store: first.store });
  await second.session.handle({ type: "ready" });
  assert.equal(second.last().agent, "cursor");
  assert.equal(second.last().detail, "thorough");
  assert.equal(second.last().choices.stack, false);
  // A damaged saved value falls back to the defaults.
  const bad = make({ store: { [PREFS_KEY]: { agent: "nope", detail: 7 } } });
  await bad.session.handle({ type: "ready" });
  assert.equal(bad.last().agent, "generic");
  assert.equal(bad.last().detail, "standard");
});

test("templates are saved per category, applied, replaced by name, and deleted after asking", async () => {
  const c = make({ name: "API bug" });
  await c.session.handle({ type: "saveTemplate" });
  assert.match(c.notes[0], /Fill in some fields/);

  await c.session.handle({ type: "update", values: { title: "API fails", description: "d", steps: "" } });
  await c.session.handle({ type: "saveTemplate" });
  const saved = c.store[TEMPLATES_KEY] as { id: string; name: string; values: Record<string, string> }[];
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].values, { title: "API fails", description: "d" }, "empty fields aren't saved");
  assert.deepEqual(c.last().templates.map((t) => t.name), ["API bug"]);

  await c.session.handle({ type: "setCategory", category: "custom" });
  assert.deepEqual(c.last().templates, [], "templates belong to their category");
  await c.session.handle({ type: "setCategory", category: "bug_fix" });
  await c.session.handle({ type: "clear" });
  await c.session.handle({ type: "applyTemplate", id: saved[0].id });
  assert.equal(c.last().values.title, "API fails");

  await c.session.handle({ type: "update", values: { title: "API fails v2" } });
  await c.session.handle({ type: "saveTemplate" });
  assert.equal((c.store[TEMPLATES_KEY] as unknown[]).length, 1, "same name replaces the old one");

  const id = (c.store[TEMPLATES_KEY] as { id: string }[])[0].id;
  const declined = make({ confirm: false, store: c.store });
  await declined.session.handle({ type: "deleteTemplate", id });
  assert.equal((c.store[TEMPLATES_KEY] as unknown[]).length, 1);
  await c.session.handle({ type: "deleteTemplate", id });
  assert.equal((c.store[TEMPLATES_KEY] as unknown[]).length, 0);
});

test("'generate from the selection' turns the selection on and marks the prompt out of date", async () => {
  const c = make({ facts: { ...EMPTY_FACTS, folder: "/r", selection } });
  await c.session.handle({ type: "setOptions", choices: { selection: false } });
  await c.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await c.session.handle({ type: "generate" });
  assert.doesNotMatch(c.last().prompt!, /const x = 1/);
  await c.session.includeSelection();
  assert.equal(c.last().choices.selection, true);
  assert.equal(c.last().stale, true);
  assert.equal(c.last().facts.selection?.startLine, 3);
  await c.session.handle({ type: "generate" });
  assert.match(c.last().prompt!, /const x = 1/);
});
