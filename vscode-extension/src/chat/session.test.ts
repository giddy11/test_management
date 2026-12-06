// The AI chat's state and actions, with a fake host (no VS Code, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatSession, chatTitle, HISTORY_KEY, lineDelta, MAX_CHATS, PREFS_KEY, renderEditor, type ChatHost, type ChatState, type ChatStatus, type EditorContext, type StoredChat, type TurnRequest } from "./session";
import type { ChatTurnResult } from "./chatLoop";

const result = (o: Partial<ChatTurnResult> = {}): ChatTurnResult => ({
  reply: "",
  changes: [],
  rejected: [],
  notes: "",
  steps: 3,
  creditsCharged: 3,
  filesRead: [],
  cancelled: false,
  durationMs: 1,
  ...o,
});
const tick = () => new Promise((r) => setImmediate(r));

function make(
  over: {
    status?: ChatStatus;
    folder?: { path: string; name: string } | null;
    editor?: EditorContext | null;
    files?: Record<string, string>;
    confirm?: boolean;
    turn?: (req: TurnRequest) => Promise<ChatTurnResult>;
    saved?: Record<string, unknown>; // shared, to stand for VS Code restarting
  } = {}
) {
  const sent: ChatState[] = [];
  const files: Record<string, string> = { ...(over.files ?? {}) };
  const asked: string[] = [];
  const diffs: [string, string | null, string | null][] = [];
  const requests: TurnRequest[] = [];
  const calls: string[] = [];
  const saved: Record<string, unknown> = over.saved ?? {};
  let turn = over.turn ?? (async () => result({ reply: "ok" }));
  let confirmAnswer = over.confirm ?? true;
  const host: ChatHost = {
    status: async () => over.status ?? { signedIn: true, projects: [{ id: "p1", name: "Shop" }, { id: "p2", name: "Ops" }], projectId: "p1" },
    setProject: (id) => void calls.push(`setProject:${id}`),
    signIn: async () => void calls.push("signIn"),
    folder: () => (over.folder === undefined ? { path: "/repo", name: "repo" } : over.folder),
    editor: () => over.editor ?? null,
    runTurn: (req) => (requests.push(req), turn(req)),
    showDiff: async (p, before, after) => void diffs.push([p, before, after]),
    readFile: async (rel) => files[rel] ?? null,
    writeFile: async (rel, text) => void (files[rel] = text),
    deleteFile: async (rel) => void delete files[rel],
    openFile: async (rel, line) => void calls.push(`open:${rel}:${line}`),
    confirm: async (m) => (asked.push(m), confirmAnswer),
    maxSteps: () => 30,
    load: <T>(k: string, fallback: T) => (saved[k] as T) ?? fallback,
    save: async (k, v) => void (saved[k] = v),
  };
  const session = new ChatSession(host, (m) => sent.push(m));
  const last = () => sent[sent.length - 1];
  const agent = () => [...last().messages].reverse().find((m) => m.role === "agent") as Extract<ChatState["messages"][number], { role: "agent" }>;
  return { session, last, agent, files, asked, diffs, requests, calls, saved, setTurn: (t: typeof turn) => (turn = t), setConfirm: (v: boolean) => (confirmAnswer = v) };
}

test("a message runs a turn and shows the reply; the next message carries the conversation", async () => {
  const c = make({ turn: async () => result({ reply: "In `server/orders.ts:10`.", notes: "listOrders at server/orders.ts:10" }) });
  await c.session.handle({ type: "ready" });
  assert.equal(c.last().signedIn, true);
  await c.session.handle({ type: "send", text: "  Where are orders listed?  " });
  const [user, agent] = c.last().messages;
  assert.deepEqual(user, { id: user.id, role: "user", text: "Where are orders listed?", context: null });
  assert.equal(agent.role === "agent" && agent.status, "done");
  assert.equal(c.agent().reply, "In `server/orders.ts:10`.");
  assert.equal(c.agent().stepsUsed, 3);
  assert.equal(c.last().running, false);
  assert.deepEqual({ projectId: c.requests[0].projectId, root: c.requests[0].root, message: c.requests[0].message, maxSteps: c.requests[0].maxSteps }, { projectId: "p1", root: "/repo", message: "Where are orders listed?", maxSteps: 30 });
  assert.deepEqual(c.requests[0].conversation, []);

  await c.session.handle({ type: "send", text: "Rename it" });
  assert.deepEqual(c.requests[1].conversation, [{ message: "Where are orders listed?", reply: "In `server/orders.ts:10`.", changed: [], notes: "listOrders at server/orders.ts:10" }]);
});

test("the open file and selection go with the message when included, and can be left out", async () => {
  const editor: EditorContext = { path: "src/orders/list.ts", language: "typescript", selection: { startLine: 4, endLine: 6, text: "function listOrders() {}" } };
  const c = make({ editor });
  await c.session.handle({ type: "ready" });
  assert.deepEqual(c.last().editor, { label: "list.ts", detail: "lines 4–6" });
  await c.session.handle({ type: "send", text: "Add paging here" });
  assert.equal(c.requests[0].editor, "Open file: src/orders/list.ts (typescript)\nSelected: lines 4–6\nfunction listOrders() {}");
  const asked = c.last().messages[0];
  assert.equal(asked.role === "user" ? asked.context : null, "list.ts (lines 4–6)");

  await c.session.handle({ type: "setIncludeEditor", on: false });
  assert.deepEqual(c.saved[PREFS_KEY], { autoApply: false, includeEditor: false });
  await c.session.handle({ type: "send", text: "And sorting" });
  assert.equal(c.requests[1].editor, "");
});

test("a long selection is cut short, and says so", () => {
  const text = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join("\n");
  const out = renderEditor({ path: "a.ts", language: "", selection: { startLine: 1, endLine: 400, text } });
  assert.match(out, /^Open file: a\.ts\nSelected: lines 1–400 \(cut short; read the file for the rest\)\nline 1\n/);
  assert.ok(out.includes("line 300") && !out.includes("line 301"));
});

test("nothing is sent without a folder, a sign-in or a project, or with a very long message, and the message says why", async () => {
  const noFolder = make({ folder: null });
  await noFolder.session.handle({ type: "send", text: "hi" });
  assert.match(noFolder.last().error, /Open a folder first/);

  const signedOut = make({ status: { signedIn: false, projects: [], projectId: "" } });
  await signedOut.session.handle({ type: "send", text: "hi" });
  assert.match(signedOut.last().error, /Sign in to ServiceDesk4u/);

  const noProject = make({ status: { signedIn: true, projects: [], projectId: "" } });
  await noProject.session.handle({ type: "send", text: "hi" });
  assert.match(noProject.last().error, /aren't in a ServiceDesk4u project yet/);

  const long = make();
  await long.session.handle({ type: "send", text: "x".repeat(8001) });
  assert.match(long.last().error, /under 8,000 characters/);

  for (const c of [noFolder, signedOut, noProject, long]) {
    assert.deepEqual(c.requests, []);
    assert.deepEqual(c.last().messages, []);
  }
});

const change = { path: "src/a.ts", kind: "edit" as const, before: "a\n", after: "b\n", dirty: false, why: "Rename a" };

test("a change waits in the chat: the diff opens, and Apply or Reject answers it", async () => {
  const c = make({ turn: async (req) => result({ reply: (await req.approve(change)) ? "applied" : "rejected" }) });
  const first = c.session.handle({ type: "send", text: "Rename a" });
  await tick();
  const p = c.last().pending!;
  assert.deepEqual({ path: p.path, kind: p.kind, why: p.why, added: p.added, removed: p.removed }, { path: "src/a.ts", kind: "edit", why: "Rename a", added: 1, removed: 1 });
  assert.deepEqual(c.diffs[0], ["src/a.ts", "a\n", "b\n"]);
  await c.session.handle({ type: "approve", id: "wrong" });
  assert.ok(c.last().pending);
  await c.session.handle({ type: "approve", id: p.id });
  await first;
  assert.equal(c.agent().reply, "applied");
  assert.equal(c.last().pending, null);

  const second = c.session.handle({ type: "send", text: "Again" });
  await tick();
  await c.session.handle({ type: "reject", id: c.last().pending!.id });
  await second;
  assert.equal(c.agent().reply, "rejected");
});

test("'Apply this and the rest' approves, and turns on applying without asking", async () => {
  let auto: boolean[] = [];
  const c = make({
    turn: async (req) => {
      auto.push(req.autoApply());
      const ok = await req.approve(change);
      auto.push(req.autoApply());
      return result({ reply: String(ok) });
    },
  });
  const run = c.session.handle({ type: "send", text: "Rename a" });
  await tick();
  await c.session.handle({ type: "approveAll", id: c.last().pending!.id });
  await run;
  assert.deepEqual(auto, [false, true]);
  assert.equal(c.agent().reply, "true");
  assert.deepEqual(c.saved[PREFS_KEY], { autoApply: true, includeEditor: true });
  assert.equal(c.last().autoApply, true);
});

test("Stop answers a waiting change with no, aborts the turn and marks the reply stopped", async () => {
  let signal: AbortSignal | undefined;
  const c = make({
    turn: async (req) => {
      signal = req.signal;
      const ok = await req.approve(change);
      return result({ cancelled: true, stoppedBecause: "Stopped.", reply: ok ? "?" : "" });
    },
  });
  const run = c.session.handle({ type: "send", text: "Rename a" });
  await tick();
  assert.equal(c.last().running, true);
  await c.session.handle({ type: "stop" });
  await run;
  assert.equal(signal!.aborted, true);
  assert.equal(c.agent().status, "stopped");
  assert.equal(c.agent().notice, "Stopped.");
  assert.equal(c.agent().reply, "");
  assert.equal(c.last().running, false);
});

function withChanges() {
  return make({
    files: { "src/a.ts": "b\n", "src/new.ts": "n\n" },
    turn: async (req) => {
      req.onEvent({ type: "step", n: 1, maxSteps: 30, action: "edit_file", target: "src/a.ts", thought: "Rename a" });
      req.onEvent({ type: "change", change: { path: "src/a.ts", kind: "edit", before: "a\n", after: "b\n" }, auto: false });
      req.onEvent({ type: "change", change: { path: "src/new.ts", kind: "create", before: null, after: "n\n" }, auto: true });
      return result({ reply: "Done.", changes: [] });
    },
  });
}

test("each reply lists what it changed; Review shows the diff, Undo puts the file back, and the agent hears about it", async () => {
  const c = withChanges();
  await c.session.handle({ type: "send", text: "Rename a and add new.ts" });
  const id = c.agent().id;
  assert.deepEqual(c.agent().steps, [{ n: 1, action: "edit_file", target: "src/a.ts", thought: "Rename a" }]);
  assert.deepEqual(c.agent().changes, [
    { path: "src/a.ts", kind: "edit", added: 1, removed: 1, auto: false, undone: false, live: true },
    { path: "src/new.ts", kind: "create", added: 1, removed: 0, auto: true, undone: false, live: true },
  ]);

  await c.session.handle({ type: "review", messageId: id, path: "src/a.ts" });
  assert.deepEqual(c.diffs.at(-1), ["src/a.ts", "a\n", "b\n"]);

  await c.session.handle({ type: "undo", messageId: id, path: "src/a.ts" });
  assert.equal(c.files["src/a.ts"], "a\n");
  assert.deepEqual(c.asked, []);
  await c.session.handle({ type: "undoAll", messageId: id });
  assert.equal("src/new.ts" in c.files, false);
  assert.deepEqual(c.agent().changes.map((x) => x.undone), [true, true]);

  await c.session.handle({ type: "send", text: "Thanks" });
  assert.deepEqual(c.requests[1].conversation[0].changed, ["src/a.ts (undone by the developer)", "src/new.ts (undone by the developer)"]);
});

test("undoing a file that changed since asks first, and leaves it alone if declined", async () => {
  const c = withChanges();
  await c.session.handle({ type: "send", text: "Rename a" });
  c.files["src/a.ts"] = "c\n";
  const id = c.agent().id;
  await c.session.handle({ type: "undo", messageId: id, path: "src/a.ts" });
  assert.match(c.asked[0], /src\/a\.ts has changed since the AI chat changed it\. Undo anyway\?/);
  assert.equal(c.files["src/a.ts"], "a\n");

  const d = withChanges();
  await d.session.handle({ type: "send", text: "Rename a" });
  d.files["src/a.ts"] = "c\n";
  d.setConfirm(false);
  await d.session.handle({ type: "undo", messageId: d.agent().id, path: "src/a.ts" });
  assert.equal(d.files["src/a.ts"], "c\n");
  assert.equal(d.agent().changes[0].undone, false);
});

test("while a turn runs, the project, undo and New chat wait; New chat then clears the conversation", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const c = withChanges();
  await c.session.handle({ type: "send", text: "first" });
  const id = c.agent().id;
  c.setTurn(async () => (await gate, result({ reply: "second done" })));
  const run = c.session.handle({ type: "send", text: "second" });
  await tick();
  await c.session.handle({ type: "project", projectId: "p2" });
  await c.session.handle({ type: "undo", messageId: id, path: "src/a.ts" });
  await c.session.handle({ type: "newChat" });
  assert.deepEqual(c.calls, []);
  assert.equal(c.files["src/a.ts"], "b\n");
  assert.equal(c.last().messages.length, 4);
  release();
  await run;

  await c.session.handle({ type: "newChat" });
  assert.deepEqual(c.last().messages, []);
  await c.session.handle({ type: "send", text: "fresh" });
  assert.deepEqual(c.requests.at(-1)!.conversation, []);
});

test("switching project tells the host and is used for the next message; an unknown one is ignored", async () => {
  const c = make();
  await c.session.handle({ type: "ready" });
  await c.session.handle({ type: "project", projectId: "nope" });
  await c.session.handle({ type: "project", projectId: "p2" });
  assert.deepEqual(c.calls, ["setProject:p2"]);
  assert.equal(c.last().projectId, "p2");
  await c.session.handle({ type: "send", text: "hi" });
  assert.equal(c.requests[0].projectId, "p2");
});

test("a turn that fails shows why, and is still part of the conversation", async () => {
  const c = make({ turn: async () => Promise.reject(new Error("HTTP 500")) });
  await c.session.handle({ type: "send", text: "hi" });
  assert.equal(c.agent().status, "error");
  assert.equal(c.agent().error, "HTTP 500");
  c.setTurn(async () => result({ steps: 2, stoppedBecause: "Ran out of steps (30) before replying." }));
  await c.session.handle({ type: "send", text: "again" });
  assert.equal(c.agent().status, "error");
  assert.match(c.agent().error, /Ran out of steps/);
  assert.deepEqual(c.requests[1].conversation, [{ message: "hi", reply: "", changed: [], notes: "" }]);
});

test("progress shows while the agent works, and a retry note clears once it answers", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const c = make({
    turn: async (req) => {
      req.onEvent({ type: "retry", attempt: 1, of: 3, waitSeconds: 4, message: "busy" });
      await gate;
      req.onEvent({ type: "step", n: 1, maxSteps: 30, action: "grep", target: "/orders/ in .", thought: "Looking for orders" });
      return result({ reply: "ok" });
    },
  });
  const run = c.session.handle({ type: "send", text: "hi" });
  await tick();
  assert.equal(c.agent().status, "working");
  assert.match(c.agent().retry, /didn't answer \(busy\)\. Trying again in 4s \(1 of 3\)/);
  release();
  await run;
  assert.equal(c.agent().retry, "");
  assert.equal(c.agent().steps[0].thought, "Looking for orders");
});

const kept = (saved: Record<string, unknown>, root = "/repo") => (saved[`${HISTORY_KEY}:${root}`] ?? []) as StoredChat[];

test("each chat is kept in the folder's history, and can be reopened and carried on", async () => {
  const c = make({ turn: async (req) => result({ reply: `re: ${req.message}`, notes: `notes for ${req.message}` }) });
  await c.session.handle({ type: "send", text: "Where are   orders\nlisted?" });
  await c.session.handle({ type: "send", text: "Add paging" });
  const firstId = c.last().chatId;
  assert.ok(firstId);
  await c.session.handle({ type: "newChat" });
  assert.equal(c.last().chatId, "");
  await c.session.handle({ type: "send", text: "Explain sign-in" });

  assert.deepEqual(kept(c.saved).map((x) => [x.title, x.messages.length, x.turns.length]), [
    ["Explain sign-in", 2, 1],
    ["Where are orders listed?", 4, 2],
  ]);

  await c.session.handle({ type: "history", open: true });
  const items = c.last().history!;
  assert.deepEqual(items.map((x) => [x.title, x.messages, x.current]), [
    ["Explain sign-in", 1, true],
    ["Where are orders listed?", 2, false],
  ]);

  await c.session.handle({ type: "openChat", id: firstId });
  assert.equal(c.last().history, null);
  assert.equal(c.last().chatId, firstId);
  assert.deepEqual(c.last().messages.map((m) => (m.role === "user" ? m.text : m.reply)), ["Where are   orders\nlisted?", "re: Where are   orders\nlisted?", "Add paging", "re: Add paging"]);

  await c.session.handle({ type: "send", text: "And sorting" });
  assert.deepEqual(c.requests.at(-1)!.conversation.map((t) => [t.message, t.notes]), [
    ["Where are   orders\nlisted?", "notes for Where are   orders\nlisted?"],
    ["Add paging", "notes for Add paging"],
  ]);
  // Saved back into the same chat, now the newest.
  assert.deepEqual(kept(c.saved).map((x) => [x.id === firstId, x.messages.length]), [
    [true, 6],
    [false, 2],
  ]);
});

test("an old reply's changes can be reviewed and undone while VS Code stays open, not after it restarts", async () => {
  const c = withChanges();
  await c.session.handle({ type: "send", text: "Rename a" });
  const chatId = c.last().chatId;
  const messageId = c.agent().id;
  await c.session.handle({ type: "newChat" });
  await c.session.handle({ type: "openChat", id: chatId });
  assert.deepEqual(c.agent().changes.map((x) => x.live), [true, true]);
  await c.session.handle({ type: "undo", messageId, path: "src/a.ts" });
  assert.equal(c.files["src/a.ts"], "a\n");
  const reply = kept(c.saved)[0].messages[1];
  assert.deepEqual(reply.role === "agent" && reply.changes.map((x) => x.undone), [true, false]);

  // A restart: same history, nothing in memory.
  const after = make({ saved: c.saved, files: { ...c.files } });
  await after.session.handle({ type: "openChat", id: chatId });
  assert.deepEqual(after.agent().changes.map((x) => [x.path, x.undone, x.live]), [
    ["src/a.ts", true, false],
    ["src/new.ts", false, false],
  ]);
  await after.session.handle({ type: "undo", messageId, path: "src/new.ts" });
  await after.session.handle({ type: "review", messageId, path: "src/new.ts" });
  assert.equal(after.files["src/new.ts"], "n\n");
  assert.deepEqual(after.diffs, []);
  // The agent still hears what the reply changed and what was undone.
  await after.session.handle({ type: "send", text: "Thanks" });
  assert.deepEqual(after.requests[0].conversation[0].changed, ["src/a.ts (undone by the developer)", "src/new.ts"]);
});

test("a reply still running when VS Code closed reopens as stopped, and stays in the conversation", async () => {
  const gate = new Promise<void>(() => undefined); // never answers
  const c = withChanges();
  c.setTurn(async (req) => {
    req.onEvent({ type: "change", change: { path: "src/a.ts", kind: "edit", before: "a\n", after: "b\n" }, auto: true });
    await gate;
    return result();
  });
  void c.session.handle({ type: "send", text: "Rename a" });
  await tick();
  const [chat] = kept(c.saved);
  assert.equal(chat.messages[1].role === "agent" && chat.messages[1].status, "working");

  const after = make({ saved: c.saved });
  await after.session.handle({ type: "openChat", id: chat.id });
  assert.equal(after.agent().status, "stopped");
  assert.match(after.agent().notice, /VS Code was closed before this reply finished/);
  assert.deepEqual(after.agent().changes.map((x) => x.path), ["src/a.ts"]);
  await after.session.handle({ type: "send", text: "Carry on" });
  assert.deepEqual(after.requests[0].conversation, [{ message: "Rename a", reply: "", changed: ["src/a.ts"], notes: "" }]);
});

test("while a reply runs, another chat can't be opened and the open one can't be deleted", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const c = make();
  await c.session.handle({ type: "send", text: "older" });
  const older = c.last().chatId;
  await c.session.handle({ type: "newChat" });
  c.setTurn(async () => (await gate, result({ reply: "done" })));
  const run = c.session.handle({ type: "send", text: "newer" });
  await tick();
  const newer = c.last().chatId;
  await c.session.handle({ type: "openChat", id: older });
  await c.session.handle({ type: "deleteChat", id: newer });
  await c.session.handle({ type: "deleteAllChats" });
  assert.equal(c.last().chatId, newer);
  assert.equal(kept(c.saved).length, 2);
  assert.deepEqual(c.asked, []);
  release();
  await run;
});

test("Delete removes a chat (the open one leaves an empty chat); Delete all asks first", async () => {
  const c = make();
  for (const text of ["one", "two", "three"]) {
    await c.session.handle({ type: "newChat" });
    await c.session.handle({ type: "send", text });
  }
  const [three, two] = kept(c.saved);
  await c.session.handle({ type: "history", open: true });
  await c.session.handle({ type: "deleteChat", id: two.id });
  assert.deepEqual(c.last().history!.map((x) => x.title), ["three", "one"]);
  await c.session.handle({ type: "deleteChat", id: three.id });
  assert.equal(c.last().chatId, "");
  assert.deepEqual(c.last().messages, []);
  assert.deepEqual(kept(c.saved).map((x) => x.title), ["one"]);

  c.setConfirm(false);
  await c.session.handle({ type: "deleteAllChats" });
  assert.match(c.asked[0], /^Delete the 1 chat for repo\? This can't be undone\. The changes they made stay in your files\.$/);
  assert.equal(kept(c.saved).length, 1);
  c.setConfirm(true);
  await c.session.handle({ type: "deleteAllChats" });
  assert.equal(c.saved[`${HISTORY_KEY}:/repo`], undefined);
  assert.deepEqual(c.last().history, []);
});

test("each folder has its own history, the newest chats are kept, and a damaged entry is skipped", async () => {
  const saved: Record<string, unknown> = {
    [`${HISTORY_KEY}:/repo`]: [
      ...Array.from({ length: MAX_CHATS }, (_, i): StoredChat => ({ id: `old${i}`, title: `old ${i}`, created: i, updated: i + 1, root: "/repo", messages: [], turns: [] })),
      { id: 5, title: "broken" },
    ],
    [`${HISTORY_KEY}:/other`]: [{ id: "x", title: "elsewhere", created: 1, updated: 1, root: "/other", messages: [], turns: [] }],
  };
  const c = make({ saved });
  await c.session.handle({ type: "history", open: true });
  assert.equal(c.last().history!.length, MAX_CHATS);
  assert.equal(c.last().history!.some((x) => x.title === "elsewhere" || x.title === "broken"), false);
  await c.session.handle({ type: "send", text: "new one" });
  const list = kept(saved);
  assert.equal(list.length, MAX_CHATS);
  assert.equal(list[0].title, "new one");
  assert.equal(list.some((x) => x.id === "old0"), false); // the oldest went
  assert.equal(kept(saved, "/other").length, 1);
});

test("chatTitle puts the first message on one line and cuts it short", () => {
  assert.equal(chatTitle("  Fix\n\nthe   login  "), "Fix the login");
  assert.equal(chatTitle("x".repeat(100)), `${"x".repeat(79)}…`);
  assert.equal(chatTitle("   "), "Chat");
});

test("lineDelta counts lines added and removed", () => {
  assert.deepEqual(lineDelta("a\nb\n", "a\nc\nd\n"), { added: 2, removed: 1 });
  assert.deepEqual(lineDelta(null, "x\ny"), { added: 2, removed: 0 });
  assert.deepEqual(lineDelta("x\r\ny\r\n", "x\ny\n"), { added: 0, removed: 0 });
});
