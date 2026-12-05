// The Feature Fit loop with a fake ServiceDesk4u, on a real temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { runFeatureAgent, toMarkdown } from "./featureLoop";
import { ServiceDesk4uApiError, type FeatureAgentStepBody, type FeatureAgentStepReply, type FeatureItem, type FeatureReport } from "../api/servicedesk4uClient";

const feature: FeatureItem = {
  id: "22222222-2222-4222-8222-222222222222",
  referenceCode: "FR-20261201-004",
  projectId: "p",
  title: "Weekly email digest",
  description: "Send me a weekly summary of new tickets instead of one email each.",
  status: "new",
  category: "Notifications",
  module: null,
  referenceLinks: [],
  submittedBy: { id: "u1", name: "Uche Tester" },
  assignedTo: null,
  upvoteCount: 3,
  commentCount: 2,
  adminResponse: null,
  createdAt: new Date().toISOString(),
};
const others = [
  { id: "33333333-3333-4333-8333-333333333333", referenceCode: "FR-20261101-002", title: "Daily digest email" },
  { id: "44444444-4444-4444-8444-444444444444", referenceCode: "FR-20261020-001", title: "Notification settings page" },
];

type Step = Partial<FeatureAgentStepReply["step"]> & { action: FeatureAgentStepReply["step"]["action"] };
const reply = (s: Step, part: FeatureAgentStepReply["part"] = null, extra: Partial<FeatureAgentStepReply> = {}): FeatureAgentStepReply => ({
  step: { thought: "t", path: "", pattern: "", startLine: 1, payload: "", note: "", ...s },
  part,
  model: "m",
  creditsCharged: 1,
  ...extra,
});

const rating = (score: number) => ({ score, reason: "because" });
const report = (o: Partial<FeatureReport> = {}): FeatureReport => ({
  headline: "Quick win: the mailer already batches",
  summary: "s",
  ratings: { value: rating(4), fit: rating(5), ease: rating(4), safety: rating(4), reuse: rating(5), clarity: rating(4) },
  size: "S",
  estimate: "2–3 days",
  userStory: "As a user, I want a weekly digest, so that my inbox stays quiet.",
  acceptanceCriteria: ["Given a weekly preference, when Monday comes, then one email lists last week's tickets"],
  existingSupport: [{ path: "server/mailer.ts", line: 3, what: "sends email" }],
  plan: [{ step: "Add a digest job", files: ["server/mailer.ts", "server/jobs/digest.ts"] }],
  files: [
    { path: "server/mailer.ts", change: "edit", why: "add a digest template" },
    { path: "server/jobs/digest.ts", change: "new", why: "the weekly job" },
  ],
  risks: ["Time zones"],
  openQuestions: ["Which day of the week?"],
  related: [],
  alternatives: [],
  wow: "Let people reply to the digest to snooze a ticket.",
  ...o,
});
const ok = (r: FeatureReport) => ({ ok: true as const, data: r });

function fakeClient(replies: (FeatureAgentStepReply | Error)[]) {
  const bodies: FeatureAgentStepBody[] = [];
  return {
    bodies,
    featureAgentStep: async (body: FeatureAgentStepBody) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

async function repo(): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-feature-")));
  await mkdir(path.join(root, "server"), { recursive: true });
  await writeFile(path.join(root, "server", "mailer.ts"), "export function send() {}\nexport function batch() {}\n");
  await writeFile(path.join(root, ".env"), "SECRET=1\n");
  return root;
}

test("reads the code, reports, and works out the score from the ratings and the real votes", async () => {
  const client = fakeClient([
    reply({ action: "grep", pattern: "send", path: "server" }, null, { otherRequests: others }),
    reply({ action: "read_file", path: "server/mailer.ts" }),
    reply({ action: "report" }, ok(report())),
  ]);
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  assert.ok(r.report);
  assert.equal(r.steps, 3);
  assert.equal(r.creditsCharged, 3);
  assert.deepEqual(r.warnings, []);
  // value 4 (22.5) + ease 4 (15) + fit 5 (15) + reuse 5 (15) + safety 4 (7.5)
  // + demand 3, from 3 votes and 2 comments (5) = 80.
  assert.equal(r.fit!.demand, 3);
  assert.equal(r.fit!.score, 80);
  assert.equal(r.fit!.verdict, "build_now");
  assert.equal(r.fit!.quadrant, "quick_win");
  assert.match(client.bodies[1].history[0].observation, /mailer\.ts/);
  assert.equal(client.bodies[0].featureRequestId, feature.id);
  assert.deepEqual(r.filesRead.includes("server/mailer.ts"), true);
});

test("paths that aren't in the repository are left out, with a warning; new files stay", async () => {
  const client = fakeClient([
    reply({ action: "report" }, ok(report({
      existingSupport: [{ path: "server/mailer.ts", line: null, what: "" }, { path: "server/imaginary.ts", line: 1, what: "made up" }],
      files: [{ path: "server/ghost.ts", change: "edit", why: "" }, { path: "server/jobs/digest.ts", change: "new", why: "" }],
      plan: [{ step: "x", files: ["server/ghost.ts", "server/jobs/digest.ts", "../outside.ts"] }],
    })), { otherRequests: others }),
  ]);
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  assert.deepEqual(r.report!.existingSupport.map((s) => s.path), ["server/mailer.ts"]);
  assert.deepEqual(r.report!.files.map((f) => f.path), ["server/jobs/digest.ts"]);
  assert.deepEqual(r.report!.plan[0].files, ["server/jobs/digest.ts"]);
  assert.match(r.warnings[0], /Left out 3 paths/);
});

test("related requests are matched to real ones; duplicates count towards demand", async () => {
  const client = fakeClient([
    reply({ action: "report" }, ok(report({
      related: [
        { code: "fr-20261101-002", relation: "duplicate", why: "same ask, daily" },
        { code: "FR-20261020-001", relation: "builds_on", why: "needs the settings page" },
        { code: "FR-99999999-999", relation: "unlocks", why: "invented" },
      ],
    })), { otherRequests: others }),
  ]);
  // One vote alone is demand 2; the duplicate adds the weight of two votes.
  const r = await runFeatureAgent({ client, root: await repo(), feature: { ...feature, upvoteCount: 1, commentCount: 0 }, maxSteps: 10 });
  assert.deepEqual(r.related.map((x) => x.id), [others[0].id, others[1].id]);
  assert.deepEqual(r.duplicateIds, [others[0].id]);
  assert.equal(r.report!.related.length, 2);
  assert.ok(r.warnings.some((w) => /FR-99999999-999/.test(w)));
  assert.equal(r.fit!.demand, 3);
});

test("secrets stay unread, and the agent is told why", async () => {
  const client = fakeClient([reply({ action: "read_file", path: ".env" }), reply({ action: "report" }, ok(report()))]);
  await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  assert.match(client.bodies[1].history[0].observation, /^Error:/);
  assert.doesNotMatch(client.bodies[1].history[0].observation, /SECRET=1/);
});

test("opening an attachment is left to the server: the step goes back with no observation", async () => {
  const client = fakeClient([reply({ action: "view_attachment", path: "1", startLine: 301 }), reply({ action: "report" }, ok(report()))]);
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  const sent = client.bodies[1].history[0];
  assert.equal(sent.action, "view_attachment");
  assert.equal(sent.startLine, 301);
  assert.equal(sent.observation, "");
  assert.ok(r.report);
});

test("a refused report goes back to the agent to fix", async () => {
  const client = fakeClient([reply({ action: "report" }, { ok: false, problems: ["ratings.ease: Required"] }), reply({ action: "report" }, ok(report()))]);
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  assert.match(client.bodies[1].history[0].observation, /ratings\.ease: Required/);
  assert.ok(r.report);
});

test("running out of steps ends with no report and no score", async () => {
  const client = fakeClient(Array.from({ length: 5 }, () => reply({ action: "list_dir", path: "" })));
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 5 });
  assert.equal(r.report, null);
  assert.equal(r.fit, null);
  assert.match(r.warnings[0], /Ran out of steps/);
});

test("an AI error that won't go away stops the run with the reason", async () => {
  const client = fakeClient([new ServiceDesk4uApiError("Not enough AI credits", 402)]);
  const r = await runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10 });
  assert.equal(r.stoppedBecause, "Not enough AI credits");
  assert.equal(r.report, null);
});

test("cancelling throws, so nothing is recorded", async () => {
  const abort = new AbortController();
  abort.abort();
  const client = fakeClient([reply({ action: "report" }, ok(report()))]);
  await assert.rejects(runFeatureAgent({ client, root: await repo(), feature, maxSteps: 10, signal: abort.signal }), /Cancelled/);
});

test("the brief has the score, the plan as steps and the criteria as a checklist", () => {
  const md = toMarkdown(feature, report(), { score: 83, verdict: "build_now", quadrant: "quick_win", demand: 3, impact: 3.7, ease: 4 }, []);
  assert.match(md, /^# FR-20261201-004: Weekly email digest/);
  assert.match(md, /\*\*Feature Fit: 83\/100\*\*/);
  assert.match(md, /- \[ \] Given a weekly preference/);
  assert.match(md, /1\. Add a digest job \(`server\/mailer\.ts`, `server\/jobs\/digest\.ts`\)/);
  assert.match(md, /## Make it delightful/);
});
