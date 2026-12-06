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

// ── Link existing ────────────────────────────────────────────────────────────

import type { LinksHost, LinksStatus } from "./session";
import type { LinkItem } from "./links";
import { bugSource } from "./sources";
import { bug } from "./testData";

const item = (code: string, over: Partial<LinkItem> = {}): LinkItem => ({ id: code.toLowerCase(), code, title: `${code} title`, status: "Open", meta: "Major severity", findings: null, open: true, ...over });

function makeLinks(over: { status?: LinksStatus; items?: Record<string, LinkItem[]>; source?: LinksHost["source"] } = {}) {
  const calls: string[] = [];
  const links: LinksHost = {
    status: async () => (calls.push("status"), over.status ?? { signedIn: true, projects: [{ id: "p1", name: "Meetup" }, { id: "p2", name: "Shop" }], projectId: "p1" }),
    setProject: (id) => void calls.push(`setProject:${id}`),
    list: async (kind, projectId, force) => (calls.push(`list:${kind}:${projectId}${force ? ":force" : ""}`), (over.items ?? { bug: [item("BF-014")], feature: [item("FR-2")], ticket: [] })[kind] ?? []),
    source: over.source ?? (async () => ({ ...bugSource({ bug }), notes: ["No investigation yet."] })),
    signIn: async () => void calls.push("signIn"),
    reset: () => void calls.push("reset"),
  };
  return { links, calls };
}

function makeLinked(over: Parameters<typeof makeLinks>[0] & Parameters<typeof make>[0] = {}) {
  const { links, calls } = makeLinks(over);
  const sent: ToView[] = [];
  const asked: string[] = [];
  const store: Record<string, unknown> = {};
  const host: PromptHost = {
    facts: async () => EMPTY_FACTS,
    pickFiles: async () => [],
    copy: async () => undefined,
    askName: async () => over.name,
    confirm: async (m) => (asked.push(m), over.confirm ?? true),
    notify: () => undefined,
    load: <T>(k: string, fallback: T) => (store[k] as T) ?? fallback,
    save: async (k, v) => void (store[k] = v),
    links,
  };
  const session = new PromptSession(host, (m) => sent.push(m));
  const last = () => [...sent].reverse().find((m): m is SessionState => m.type === "state")!;
  return { session, calls, asked, last, store };
}

test("where nothing can be linked, the view is told there is no picker", async () => {
  const { session, last } = make();
  await session.handle({ type: "ready" });
  assert.equal(last().link, null);
});

test("opening the picker loads the project and the bugs, newest kind first", async () => {
  const { session, calls, last } = makeLinked();
  await session.handle({ type: "ready" });
  assert.equal(last().link!.open, false);
  await session.handle({ type: "linkOpen" });
  const l = last().link!;
  assert.deepEqual({ open: l.open, signedIn: l.signedIn, kind: l.kind, loading: l.loading, projectId: l.projectId }, { open: true, signedIn: true, kind: "bug", loading: false, projectId: "p1" });
  assert.deepEqual(l.items.map((i) => i.code), ["BF-014"]);
  assert.deepEqual(l.kinds.map((k) => k.id), ["bug", "feature", "ticket"]);
  assert.deepEqual(calls, ["status", "list:bug:p1"]);
});

test("switching kind or project loads that list; reload asks for a fresh one", async () => {
  const { session, calls, last } = makeLinked();
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkKind", kind: "feature" });
  assert.deepEqual(last().link!.items.map((i) => i.code), ["FR-2"]);
  await session.handle({ type: "linkProject", projectId: "p2" });
  assert.equal(last().link!.projectId, "p2");
  await session.handle({ type: "linkProject", projectId: "not-mine" });
  assert.equal(last().link!.projectId, "p2");
  await session.handle({ type: "linkReload" });
  assert.deepEqual(calls.slice(2), ["list:feature:p1", "setProject:p2", "list:feature:p2", "status", "list:feature:p1:force"]);
});

test("signed out, the picker offers to sign in and loads nothing; signing in loads the list", async () => {
  let signedIn = false;
  const { links, calls } = makeLinks();
  links.status = async () => (signedIn ? { signedIn: true, projects: [{ id: "p1", name: "Meetup" }], projectId: "p1" } : { signedIn: false, projects: [], projectId: "" });
  links.signIn = async () => void (signedIn = true);
  const sent: ToView[] = [];
  const host = { facts: async () => EMPTY_FACTS, pickFiles: async () => [], copy: async () => undefined, askName: async () => undefined, confirm: async () => true, notify: () => undefined, load: <T>(_: string, f: T) => f, save: async () => undefined, links } as PromptHost;
  const session = new PromptSession(host, (m) => sent.push(m));
  const last = () => [...sent].reverse().find((m): m is SessionState => m.type === "state")!;
  await session.handle({ type: "linkOpen" });
  assert.equal(last().link!.signedIn, false);
  assert.deepEqual(last().link!.items, []);
  assert.deepEqual(calls, []);
  await session.handle({ type: "linkSignIn" });
  assert.equal(last().link!.signedIn, true);
  assert.deepEqual(last().link!.items.map((i) => i.code), ["BF-014"]);
});

test("picking a bug fills the form, generates the prompt at once, closes the picker and shows what was included", async () => {
  const { session, last } = makeLinked();
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  const s = last();
  assert.equal(s.link!.open, false);
  assert.deepEqual(s.link!.picking, []);
  assert.equal(s.category, "bug_fix");
  assert.equal(s.values.title, "BF-014: Login returns 500 for users without a profile");
  assert.match(s.prompt!, /# Fix bug: BF-014/);
  assert.deepEqual(s.source, { label: "BF-014", includes: ["Bug report (ServiceDesk4u)"], notes: ["No investigation yet."] });
});

test("a pick that fails keeps the picker open and says why", async () => {
  const { session, last } = makeLinked({ source: async () => Promise.reject(new Error("That bug isn't in the list any more.")) });
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  assert.equal(last().link!.open, true);
  assert.deepEqual(last().link!.picking, []);
  assert.match(last().link!.error, /isn't in the list any more/);
  assert.equal(last().prompt, null);
});

test("fields typed by hand, or an edited prompt, aren't replaced without asking", async () => {
  const typed = makeLinked({ confirm: false });
  await typed.session.handle({ type: "update", values: { title: "my own bug" } });
  await typed.session.handle({ type: "linkOpen" });
  await typed.session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  assert.equal(typed.asked.length, 1);
  assert.match(typed.asked[0], /Replace what you've typed in Bug Fix with the details from BF-014/);
  assert.equal(typed.last().values.title, "my own bug");
  assert.equal(typed.last().prompt, null);

  const edited = makeLinked({ confirm: false });
  await edited.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await edited.session.handle({ type: "generate" });
  await edited.session.handle({ type: "editPrompt", text: "my edited prompt" });
  await edited.session.handle({ type: "linkOpen" });
  await edited.session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  assert.match(edited.asked[0], /Replace the prompt you edited with one built from BF-014/);
  assert.equal(edited.last().prompt, "my edited prompt");

  // Replacing one linked item with another needs no question: nothing was typed by hand.
  const again = makeLinked();
  await again.session.handle({ type: "linkOpen" });
  await again.session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  await again.session.handle({ type: "linkOpen" });
  await again.session.handle({ type: "linkPick", kind: "bug", id: "bf-014" });
  assert.deepEqual(again.asked, []);
});

test("signing in or out clears what was loaded, and reloads it if the picker is open", async () => {
  const { session, calls, last } = makeLinked();
  await session.handle({ type: "linkOpen" });
  await session.linksChanged();
  assert.equal(calls.filter((c) => c === "reset").length, 1);
  assert.equal(calls.filter((c) => c === "status").length, 2);
  assert.deepEqual(last().link!.items.map((i) => i.code), ["BF-014"]);
  await session.handle({ type: "linkClose" });
  const before = calls.length;
  await session.linksChanged();
  assert.deepEqual(calls.slice(before), ["reset"]);
});

// ── Several at once ──────────────────────────────────────────────────────────

import { MAX_COMBINED } from "./sources";

// A bug per id: BF-014 for "bf-014", and so on. Ids in `failing` can't be read.
const bugById = (calls: string[] = [], failing: string[] = []): LinksHost["source"] => async (_kind, _project, id) => {
  calls.push(id);
  if (failing.includes(id)) throw new Error("That bug isn't in the list any more.");
  return bugSource({ bug: { ...bug, id, referenceCode: id.toUpperCase(), title: `Broken thing ${id.toUpperCase()}` } });
};
const threeBugs = { bug: [item("BF-014"), item("BF-015"), item("BF-016")], feature: [], ticket: [] };

test("ticking several bugs builds one prompt for all of them, worded for several", async () => {
  const calls: string[] = [];
  const { session, last } = makeLinked({ items: threeBugs, source: bugById(calls) });
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-016"] });
  const s = last();
  assert.deepEqual(calls.sort(), ["bf-014", "bf-016"]);
  assert.equal(s.link!.open, false);
  assert.deepEqual(s.link!.picking, []);
  assert.equal(s.category, "bug_fix");
  assert.equal(s.values.count, "2");
  assert.equal(s.values.title, "BF-014, BF-016");
  assert.match(s.prompt!, /^# Fix 2 bugs: BF-014, BF-016/);
  assert.match(s.prompt!, /Broken thing BF-014/);
  assert.match(s.prompt!, /Broken thing BF-016/);
  assert.doesNotMatch(s.prompt!, /BF-015/);
  assert.equal(s.source!.label, "BF-014, BF-016");
  assert.ok(s.source!.includes.includes("BF-014 · Details") && s.source!.includes.includes("BF-016 · Bug report (ServiceDesk4u)"));
});

test("the same row ticked twice counts once, and one pick through linkPickMany is the same as a click", async () => {
  const { session, last } = makeLinked({ items: threeBugs, source: bugById() });
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-014"] });
  assert.equal(last().values.count, undefined);
  assert.match(last().prompt!, /^# Fix bug: BF-014/);
  assert.equal(last().source!.label, "BF-014");
});

test("more than ten can't be picked, and nothing is read for them", async () => {
  const calls: string[] = [];
  const many = Array.from({ length: MAX_COMBINED + 1 }, (_, i) => item(`BF-${100 + i}`));
  const { session, last } = makeLinked({ items: { bug: many, feature: [], ticket: [] }, source: bugById(calls) });
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPickMany", kind: "bug", ids: many.map((i) => i.id) });
  assert.deepEqual(calls, []);
  assert.equal(last().link!.open, true);
  assert.match(last().link!.error, /Pick at most 10 at a time/);
  assert.equal(last().prompt, null);
  await session.handle({ type: "linkPickMany", kind: "bug", ids: many.slice(0, MAX_COMBINED).map((i) => i.id) });
  assert.equal(last().values.count, String(MAX_COMBINED));
});

test("when one of several can't be read nothing is built, the picker stays open, and the message names the one", async () => {
  const { session, last } = makeLinked({ items: threeBugs, source: bugById([], ["bf-015"]) });
  await session.handle({ type: "linkOpen" });
  await session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-015", "bf-016"] });
  const l = last().link!;
  assert.equal(l.open, true);
  assert.deepEqual(l.picking, []);
  assert.match(l.error, /BF-015: That bug isn't in the list any more/);
  assert.doesNotMatch(l.error, /BF-014|BF-016/);
  assert.equal(last().prompt, null);
});

test("the view is told which rows are being read, and a second pick in the meantime is ignored", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const read = bugById();
  const { session, last } = makeLinked({ items: threeBugs, source: async (k, p, id) => (await gate, read(k, p, id)) });
  await session.handle({ type: "linkOpen" });
  const pending = session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-015"] });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(last().link!.picking, ["bf-014", "bf-015"]);
  await session.handle({ type: "linkPick", kind: "bug", id: "bf-016" });
  release();
  await pending;
  assert.deepEqual(last().link!.picking, []);
  assert.equal(last().values.title, "BF-014, BF-015");
});

test("an edited prompt, or what was typed by hand, isn't replaced by several picks without asking", async () => {
  const edited = makeLinked({ items: threeBugs, source: bugById(), confirm: false });
  await edited.session.handle({ type: "update", values: { title: "t", description: "d" } });
  await edited.session.handle({ type: "generate" });
  await edited.session.handle({ type: "editPrompt", text: "my edited prompt" });
  await edited.session.handle({ type: "linkOpen" });
  await edited.session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-015"] });
  assert.match(edited.asked[0], /Replace the prompt you edited with one built from BF-014, BF-015/);
  assert.equal(edited.last().prompt, "my edited prompt");

  const typed = makeLinked({ items: threeBugs, source: bugById(), confirm: false });
  await typed.session.handle({ type: "update", values: { title: "my own bug" } });
  await typed.session.handle({ type: "linkOpen" });
  await typed.session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-015"] });
  assert.match(typed.asked[0], /Replace what you've typed in Bug Fix with the details from BF-014, BF-015/);
  assert.equal(typed.last().values.title, "my own bug");
});

test("a template saved from several bugs leaves out how many there were, and a later single pick is worded for one", async () => {
  const c = makeLinked({ items: threeBugs, source: bugById(), name: "Auth bugs" });
  await c.session.handle({ type: "linkOpen" });
  await c.session.handle({ type: "linkPickMany", kind: "bug", ids: ["bf-014", "bf-015"] });
  await c.session.handle({ type: "saveTemplate" });
  const saved = c.store[TEMPLATES_KEY] as { values: Record<string, string> }[];
  assert.equal(saved.length, 1);
  assert.ok(!("count" in saved[0].values));
  await c.session.handle({ type: "linkOpen" });
  await c.session.handle({ type: "linkPick", kind: "bug", id: "bf-016" });
  assert.equal(c.last().values.count, undefined);
  assert.match(c.last().prompt!, /^# Fix bug: BF-016/);
});
