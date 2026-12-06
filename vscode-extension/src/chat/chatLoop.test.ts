// One turn of the AI chat, with fakes for ServiceDesk4u and the developer's
// approval, on a real temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { runChatTurn, type ChatEvent, type ChatTurnOptions, type PendingChange } from "./chatLoop";
import { ServiceDesk4uApiError, type ChatAgentStepBody, type ChatAgentStepReply } from "../api/servicedesk4uClient";

type Step = Partial<ChatAgentStepReply["step"]> & { action: ChatAgentStepReply["step"]["action"] };
const reply = (s: Step, part: ChatAgentStepReply["part"] = null): ChatAgentStepReply => ({
  step: { thought: "t", path: "", pattern: "", startLine: 1, payload: "", note: "", ...s },
  part,
  model: "m",
  creditsCharged: 1,
});
const ok = { ok: true as const, data: null };
const answer = (text: string) => reply({ action: "reply", payload: text }, { ok: true, data: { text } });
const edit = (p: string, find: string, replace: string, thought = "t") => reply({ action: "edit_file", path: p, thought, payload: JSON.stringify({ edits: [{ find, replace }] }) }, ok);
const create = (p: string, content: string) => reply({ action: "write_file", path: p, payload: content }, ok);

// A client that answers with these replies, one per step, and remembers the bodies.
function fakeClient(replies: (ChatAgentStepReply | Error)[]) {
  const bodies: ChatAgentStepBody[] = [];
  return {
    bodies,
    chatAgentStep: async (body: ChatAgentStepBody) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const APP = "export const a = 1;\nexport const b = 2;\n";

async function repo(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "chat-"));
  for (const [p, text] of Object.entries({ "src/app.ts": APP, ...files })) {
    await mkdir(path.dirname(path.join(root, p)), { recursive: true });
    await writeFile(path.join(root, p), text);
  }
  return root;
}

function run(root: string, client: ReturnType<typeof fakeClient>, over: Partial<ChatTurnOptions> = {}) {
  const asked: PendingChange[] = [];
  const events: ChatEvent[] = [];
  const result = runChatTurn({
    client,
    root,
    projectId: "p1",
    message: "Make b three",
    editor: "Open file: src/app.ts",
    conversation: [{ message: "hi", reply: "hello", changed: [], notes: "" }],
    maxSteps: 10,
    autoApply: () => false,
    approve: async (c) => (asked.push(c), true),
    isDirty: async () => false,
    onEvent: (e) => events.push(e),
    ...over,
  });
  return { result, asked, events };
}

const text = (root: string, p: string) => readFile(path.join(root, p), "utf8");
const observation = (client: ReturnType<typeof fakeClient>, step: number) => client.bodies[step].history[step - 1].observation;

test("a question is answered from what was read, and nothing changes", async () => {
  const root = await repo();
  const client = fakeClient([reply({ action: "read_file", path: "src/app.ts", note: "b is on line 2" }), answer("`b` is on `src/app.ts:2`.")]);
  const { result } = run(root, client);
  const r = await result;
  assert.equal(r.reply, "`b` is on `src/app.ts:2`.");
  assert.deepEqual(r.changes, []);
  assert.equal(r.steps, 2);
  assert.equal(r.creditsCharged, 2);
  assert.deepEqual(r.filesRead, ["src/app.ts"]);
  assert.equal(r.notes, "b is on line 2");
  assert.equal(r.cancelled, false);
  const first = client.bodies[0];
  assert.deepEqual({ projectId: first.projectId, message: first.message, editor: first.editor, autoApply: first.autoApply }, { projectId: "p1", message: "Make b three", editor: "Open file: src/app.ts", autoApply: false });
  assert.equal(first.conversation[0].reply, "hello");
  assert.match(observation(client, 1), /export const b = 2;/);
});

test("a change is shown with its before and after, and written once approved", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "b = 2", "b = 3", "Change b"), answer("Done.")]);
  const { result, asked, events } = run(root, client);
  const r = await result;
  assert.deepEqual(asked, [{ path: "src/app.ts", kind: "edit", before: APP, after: APP.replace("b = 2", "b = 3"), dirty: false, why: "Change b" }]);
  assert.equal(await text(root, "src/app.ts"), APP.replace("b = 2", "b = 3"));
  assert.deepEqual(r.changes, [{ path: "src/app.ts", kind: "edit", before: APP, after: APP.replace("b = 2", "b = 3") }]);
  assert.match(observation(client, 1), /The developer approved the change: src\/app\.ts was updated/);
  assert.ok(events.some((e) => e.type === "change" && !e.auto));
});

test("a rejected change isn't written, and the agent is told not to send it again", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "b = 2", "b = 3"), answer("Okay, left it.")]);
  const { result } = run(root, client, { approve: async () => false });
  const r = await result;
  assert.equal(await text(root, "src/app.ts"), APP);
  assert.deepEqual(r.changes, []);
  assert.deepEqual(r.rejected, ["src/app.ts"]);
  assert.match(observation(client, 1), /rejected this change to src\/app\.ts\. Don't send it again/);
});

test("with 'apply without asking' on, changes are written straight away and the agent is told they'll be reviewed", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "b = 2", "b = 3"), answer("Done.")]);
  const { result, asked, events } = run(root, client, { autoApply: () => true });
  await result;
  assert.deepEqual(asked, []);
  assert.equal(await text(root, "src/app.ts"), APP.replace("b = 2", "b = 3"));
  assert.equal(client.bodies[0].autoApply, true);
  assert.match(observation(client, 1), /Applied: src\/app\.ts was updated\. The developer reviews it/);
  assert.ok(events.some((e) => e.type === "change" && e.auto));
});

test("several edits to one file are one change from the first before to the last after, and a new file has no before", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "a = 1", "a = 10"), edit("src/app.ts", "b = 2", "b = 20"), create("src/new.ts", "export {};\n"), answer("Done.")]);
  const r = await run(root, client).result;
  const both = APP.replace("a = 1", "a = 10").replace("b = 2", "b = 20");
  assert.deepEqual(r.changes, [
    { path: "src/app.ts", kind: "edit", before: APP, after: both },
    { path: "src/new.ts", kind: "create", before: null, after: "export {};\n" },
  ]);
  assert.equal(await text(root, "src/new.ts"), "export {};\n");
});

test("secrets, dependency folders, lock files, paths outside the folder and files with unsaved edits can't be changed", async () => {
  const root = await repo({ ".env": "KEY=1\n", "package-lock.json": "{}\n" });
  const client = fakeClient([
    edit(".env", "KEY=1", "KEY=2"),
    create("node_modules/x/index.js", "x"),
    edit("package-lock.json", "{}", "{ }"),
    create("../escape.ts", "x"),
    create(".git/hooks/pre-commit", "x"),
    edit("src/app.ts", "b = 2", "b = 3"),
    answer("Couldn't."),
  ]);
  const { result, asked } = run(root, client, { isUnsaved: (rel) => rel === "src/app.ts" });
  const r = await result;
  assert.deepEqual(asked, []);
  assert.deepEqual(r.changes, []);
  assert.match(observation(client, 1), /may hold secrets/);
  assert.match(observation(client, 2), /node_modules/);
  assert.match(observation(client, 3), /lock file/);
  assert.match(observation(client, 4), /outside the repository/);
  assert.match(observation(client, 5), /\.git/);
  assert.match(observation(client, 6), /unsaved changes in the developer's editor/);
  assert.equal(await text(root, ".env"), "KEY=1\n");
  assert.equal(await text(root, "src/app.ts"), APP);
  await assert.rejects(access(path.join(root, "..", "escape.ts")));
});

test("edits that don't match, creating a file that exists and editing one that doesn't are refused with what to do", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "c = 3", "c = 4"), create("src/app.ts", "x"), edit("src/missing.ts", "a", "b"), answer("…")]);
  const { result, asked } = run(root, client);
  await result;
  assert.deepEqual(asked, []);
  assert.match(observation(client, 1), /isn't in the file/);
  assert.match(observation(client, 2), /already exists\. Read it, then use edit_file/);
  assert.match(observation(client, 3), /doesn't exist\. Use write_file/);
});

test("the server's refusal of a step goes back to the agent", async () => {
  const root = await repo();
  const client = fakeClient([
    reply({ action: "edit_file", path: "src/app.ts", payload: "nope" }, { ok: false, problems: ["payload is not valid JSON"] }),
    reply({ action: "reply", payload: "" }, { ok: false, problems: ["payload: write your reply to the developer"] }),
    answer("Fixed it."),
  ]);
  const r = await run(root, client).result;
  assert.match(observation(client, 1), /^Refused:\npayload is not valid JSON/);
  assert.match(observation(client, 2), /^Reply refused/);
  assert.equal(r.reply, "Fixed it.");
});

test("stopping while a change waits writes nothing more, and keeps what was already written", async () => {
  const root = await repo();
  const abort = new AbortController();
  let n = 0;
  const client = fakeClient([edit("src/app.ts", "a = 1", "a = 10"), edit("src/app.ts", "b = 2", "b = 20"), answer("never")]);
  const r = await run(root, client, {
    signal: abort.signal,
    approve: async () => {
      if (++n === 2) abort.abort();
      return true;
    },
  }).result;
  assert.equal(r.cancelled, true);
  assert.equal(r.stoppedBecause, "Stopped.");
  assert.equal(r.reply, "");
  assert.equal(await text(root, "src/app.ts"), APP.replace("a = 1", "a = 10"));
  assert.deepEqual(r.changes.map((c) => c.after), [APP.replace("a = 1", "a = 10")]);
  assert.equal(client.bodies.length, 2);
});

test("a file changed on disk while the developer was deciding isn't overwritten", async () => {
  const root = await repo();
  const client = fakeClient([edit("src/app.ts", "b = 2", "b = 3"), answer("…")]);
  const r = await run(root, client, {
    approve: async () => {
      await writeFile(path.join(root, "src/app.ts"), "// mine\n" + APP);
      return true;
    },
  }).result;
  assert.equal(await text(root, "src/app.ts"), "// mine\n" + APP);
  assert.deepEqual(r.changes, []);
  assert.match(observation(client, 1), /Not applied: src\/app\.ts changed on disk/);
});

test("running out of steps, or the server refusing, ends the turn with the reason", async () => {
  const root = await repo();
  const grep = () => reply({ action: "grep", pattern: "export" });
  const tired = await run(root, fakeClient([grep(), grep(), grep(), grep(), grep()]), { maxSteps: 5 }).result;
  assert.equal(tired.reply, "");
  assert.match(tired.stoppedBecause!, /Ran out of steps \(5\) before replying/);

  const refused = await run(root, fakeClient([grep(), new ServiceDesk4uApiError("Your role can't use AI", 403)])).result;
  assert.equal(refused.steps, 1);
  assert.equal(refused.stoppedBecause, "Your role can't use AI");
  assert.equal(refused.cancelled, false);
});

test("only the last few notes are kept for later turns", async () => {
  const root = await repo();
  const steps = Array.from({ length: 8 }, (_, i) => reply({ action: "grep", pattern: "x", note: `note ${i + 1}` }));
  const r = await run(root, fakeClient([...steps, answer("ok")]), { maxSteps: 20 }).result;
  assert.equal(r.notes, ["note 3", "note 4", "note 5", "note 6", "note 7", "note 8"].join("\n"));
});
