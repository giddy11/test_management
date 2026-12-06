// "Link existing": the lists for the picker, and the source built from a pick.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PromptLinks, type LinkApi } from "./links";
import { bug, feature, featureAgent, investigation, ticket, ticketAgent } from "./testData";
import { buildPrompt } from "./build";
import { DEFAULT_CHOICES, EMPTY_FACTS } from "./types";

const older = { ...bug, id: "b-old", referenceCode: "BF-001", title: "Old closed bug", status: "Closed", createdAt: "2026-01-01T00:00:00Z" };
const newer = { ...bug, id: "b-new", referenceCode: "BF-020", title: "Newer open bug", status: "In Progress", createdAt: "2026-12-04T00:00:00Z" };

function fake(over: Partial<Record<keyof LinkApi, unknown>> = {}) {
  const calls: string[] = [];
  const api = {
    listBugs: async () => (calls.push("listBugs"), [older, bug, newer]),
    latestBugChecks: async () => [{ bugId: bug.id, kind: "investigate", outcome: "suspected", summary: "", createdAt: "", userName: null }],
    bugCheckHistory: async () => [{ report: { agent: investigation, runs: [{ failures: [{ name: "signs in", message: "expected 200", file: "server/auth/login.spec.ts", line: 12 }] }] } }],
    listFeatureRequests: async () => [feature],
    latestFeatureAssessments: async () => [{ featureRequestId: feature.id }],
    featureAssessmentHistory: async () => [{ report: { agent: featureAgent, fit: { score: 80 } } }],
    listTickets: async () => [ticket, { ...ticket, id: "t2", ticketCode: "TKT-2", type: "complaint", status: "closed", severity: null }],
    latestTicketDiagnoses: async () => [{ feedbackId: ticket.id }],
    ticketDiagnosisHistory: async () => [{ report: { agent: ticketAgent, matched: [{ type: "bug", id: "b1", referenceCode: "BF-014", title: "Login 500", status: "Open" }] } }],
    ...over,
  } as unknown as LinkApi;
  return { api, calls };
}

const links = (api: LinkApi | null, now = () => 0) => new PromptLinks(async () => api, now);

test("bugs are listed with what is still open first, then newest, and the investigated ones are marked", async () => {
  const rows = await links(fake().api).list("bug", "p");
  assert.deepEqual(rows.map((r) => r.code), ["BF-020", "BF-014", "BF-001"]);
  assert.equal(rows.find((r) => r.code === "BF-014")!.findings, "Investigated");
  assert.equal(rows.find((r) => r.code === "BF-020")!.findings, null);
  assert.equal(rows[0].meta, "Major severity");
  assert.equal(rows[2].open, false);
});

test("features and tickets get readable statuses and a short description", async () => {
  const l = links(fake().api);
  const [f] = await l.list("feature", "p");
  assert.deepEqual({ status: f.status, meta: f.meta, findings: f.findings }, { status: "Under review", meta: "12 upvotes", findings: "Analysed" });
  const t = await l.list("ticket", "p");
  assert.deepEqual(t.map((r) => [r.code, r.status, r.meta, r.findings]), [
    ["TKT-20261205-042", "Assigned", "Bug · high severity", "Diagnosed"],
    ["TKT-2", "Closed", "Complaint", null],
  ]);
});

test("a list is kept for a minute and loaded again after that, or when asked", async () => {
  const { api, calls } = fake();
  let now = 0;
  const l = links(api, () => now);
  await l.list("bug", "p");
  await l.list("bug", "p");
  assert.equal(calls.length, 1);
  await l.list("bug", "p", true);
  assert.equal(calls.length, 2);
  now = 61_000;
  await l.list("bug", "p");
  assert.equal(calls.length, 3);
  await l.list("bug", "other-project");
  assert.equal(calls.length, 4);
});

test("an older server without the 'latest' lists still gives the list, just without the marks", async () => {
  const boom = async () => {
    throw new Error("404");
  };
  const rows = await links(fake({ latestBugChecks: boom }).api).list("bug", "p");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.findings === null));
});

test("a bug comes with the bug agent's investigation and its failing tests", async () => {
  const s = await links(fake().api).source("bug", "p", bug.id);
  assert.equal(s.label, "BF-014");
  assert.equal(s.category, "bug_fix");
  assert.deepEqual(s.extras.map((e) => e.heading), ["Bug report (ServiceDesk4u)", "Earlier investigation (ServiceDesk4u bug agent)", "Failing tests"]);
  assert.deepEqual(s.relatedFiles, ["server/auth/login.ts", "server/auth/login.spec.ts"]);
  assert.deepEqual(s.notes, []);
  const { text } = buildPrompt({ category: s.category, values: s.values, agent: "generic", detail: "standard", choices: DEFAULT_CHOICES, facts: EMPTY_FACTS, relatedFiles: s.relatedFiles, extras: s.extras });
  assert.match(text, /A user created through invite has no profile row/);
});

test("a bug nobody investigated still works, and the note says how to add the findings", async () => {
  const s = await links(fake({ bugCheckHistory: async () => [] }).api).source("bug", "p", bug.id);
  assert.deepEqual(s.extras.map((e) => e.heading), ["Bug report (ServiceDesk4u)"]);
  assert.match(s.notes![0], /hasn't investigated this bug yet/);
});

test("when the earlier findings can't be loaded the prompt is still built, and the note says why", async () => {
  const s = await links(fake({ bugCheckHistory: async () => Promise.reject(new Error("HTTP 500")) }).api).source("bug", "p", bug.id);
  assert.equal(s.label, "BF-014");
  assert.equal(s.notes!.length, 1);
  assert.match(s.notes![0], /Couldn't load what the bug agent found \(HTTP 500\)/);
});

test("a feature comes with its Feature Fit analysis, or a note that there isn't one", async () => {
  const withIt = await links(fake().api).source("feature", "p", feature.id);
  assert.equal(withIt.category, "new_feature");
  assert.ok(withIt.extras.some((e) => e.heading === "Feature Fit analysis (ServiceDesk4u)"));
  assert.equal(withIt.values.business, "As a user, I want a daily digest, so that my inbox stays quiet.");
  assert.deepEqual(withIt.notes, []);
  const without = await links(fake({ featureAssessmentHistory: async () => [] }).api).source("feature", "p", feature.id);
  assert.ok(!without.extras.some((e) => e.heading.startsWith("Feature Fit")));
  assert.match(without.notes![0], /hasn't been analysed yet/);
});

test("a ticket comes with its diagnosis and the bugs it matched, without the customer's name or the reply", async () => {
  const s = await links(fake().api).source("ticket", "p", ticket.id);
  assert.equal(s.label, "TKT-20261205-042");
  assert.equal(s.category, "bug_fix");
  assert.deepEqual(s.extras.map((e) => e.heading), ["Customer ticket (ServiceDesk4u)", "Ticket diagnosis (ServiceDesk4u ticket agent)"]);
  const text = JSON.stringify(s);
  assert.match(text, /Already tracked in ServiceDesk4u/);
  assert.match(text, /BF-014 \(bug, Open\): Login 500 — Same crash/);
  assert.doesNotMatch(text, /Casey|Acme|thanks for letting us know/);
  assert.deepEqual(s.notes, []);
  const without = await links(fake({ ticketDiagnosisHistory: async () => [] }).api).source("ticket", "p", ticket.id);
  assert.match(without.notes![0], /hasn't been diagnosed yet/);
});

test("signed out, or an item that is gone, is an error the person can read", async () => {
  await assert.rejects(links(null).list("bug", "p"), /Sign in to ServiceDesk4u first/);
  await assert.rejects(links(fake().api).source("bug", "p", "nope"), /isn't in the list any more/);
  await assert.rejects(links(fake().api).source("ticket", "p", "nope"), /isn't in the list any more/);
});
