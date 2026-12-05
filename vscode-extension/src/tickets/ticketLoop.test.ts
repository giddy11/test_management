// The ticket agent loop with a fake ServiceDesk4u, on a real temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fixedReply, runTicketAgent } from "./ticketLoop";
import { ServiceDesk4uApiError, type KnownTicket, type TicketAgentStepBody, type TicketAgentStepReply, type TicketItem, type TicketReport } from "../api/servicedesk4uClient";

const ticket: TicketItem = {
  id: "22222222-2222-4222-8222-222222222222",
  ticketCode: "TKT-20261201-042",
  projectId: "p",
  type: "bug",
  channel: "web_form",
  title: "Export to CSV ignores my date filter",
  description: "I pick last week and still get every ticket. Reach me at jane@example.com.",
  suiteName: "Reports",
  submitterName: "Jane Customer",
  status: "logged",
  severity: null,
  clientCompanyName: null,
  escalatedAt: null,
  assignees: [],
  adminResponse: null,
  reopenReason: null,
  attachments: [],
  commentCount: 0,
  createdAt: new Date().toISOString(),
};
const known: KnownTicket[] = [
  { type: "bug", id: "33333333-3333-4333-8333-333333333333", referenceCode: "BF-20261120-004", title: "CSV export ignores filters", status: "Open" },
  { type: "feature_request", id: "44444444-4444-4444-8444-444444444444", referenceCode: "FR-20261020-001", title: "Scheduled exports", status: "new" },
];

type Step = Partial<TicketAgentStepReply["step"]> & { action: TicketAgentStepReply["step"]["action"] };
const reply = (s: Step, part: TicketAgentStepReply["part"] = null, extra: Partial<TicketAgentStepReply> = {}): TicketAgentStepReply => ({
  step: { thought: "t", path: "", pattern: "", startLine: 1, payload: "", note: "", ...s },
  part,
  model: "m",
  creditsCharged: 1,
  ...extra,
});

const report = (o: Partial<TicketReport> = {}): TicketReport => ({
  diagnosis: "bug",
  confidence: "high",
  headline: "Bug: the export uses createdAt, not the filter's field",
  summary: "s",
  cause: "exportCsv reads the wrong field",
  evidence: [{ path: "server/export.ts", line: 2, what: "filters on createdAt" }],
  matches: [],
  customerReply: "Thanks for letting us know — you're right, the export doesn't apply the date filter yet. We're fixing it.",
  workaround: "Sort the file by date in your spreadsheet.",
  missingInfo: [],
  nextStep: "create_bug",
  bugDraft: { title: "CSV export ignores the date filter", description: "d", stepsToReproduce: ["Filter by last week", "Export"], expectedBehavior: "Only last week", actualBehavior: "Everything", severity: "Major", priority: "High" },
  featureDraft: null,
  ...o,
});
const ok = (r: TicketReport) => ({ ok: true as const, data: r });

function fakeClient(replies: (TicketAgentStepReply | Error)[]) {
  const bodies: TicketAgentStepBody[] = [];
  return {
    bodies,
    ticketAgentStep: async (body: TicketAgentStepBody) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

async function repo(): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-ticket-")));
  await mkdir(path.join(root, "server"), { recursive: true });
  await writeFile(path.join(root, "server", "export.ts"), "export function exportCsv(rows, filter) {\n  return rows.filter((r) => r.createdAt >= filter.from);\n}\n");
  await writeFile(path.join(root, ".env"), "SECRET=1\n");
  return root;
}

test("reads the code and reports what the ticket is", async () => {
  const client = fakeClient([
    reply({ action: "grep", pattern: "export", path: "server" }, null, { knownTickets: known }),
    reply({ action: "read_file", path: "server/export.ts" }),
    reply({ action: "report" }, ok(report())),
  ]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.equal(r.report!.diagnosis, "bug");
  assert.equal(r.steps, 3);
  assert.equal(r.creditsCharged, 3);
  assert.deepEqual(r.warnings, []);
  assert.equal(client.bodies[0].feedbackId, ticket.id);
  assert.match(client.bodies[1].history[0].observation, /export\.ts/);
  assert.ok(r.filesRead.includes("server/export.ts"));
  // Only the ticket's id goes to the server; it builds the prompt without the customer's details.
  assert.doesNotMatch(JSON.stringify(client.bodies), /jane@example\.com|Jane Customer/);
});

test("a match is turned into the real ticket; unknown codes and missing files are left out", async () => {
  const client = fakeClient([
    reply(
      { action: "report" },
      ok(
        report({
          matches: [
            { code: "bf-20261120-004", why: "same problem" },
            { code: "BF-99999999-999", why: "invented" },
          ],
          evidence: [
            { path: "server/export.ts", line: 2, what: "real" },
            { path: "server/imaginary.ts", line: 1, what: "made up" },
          ],
          nextStep: "link_existing",
        })
      ),
      { knownTickets: known }
    ),
  ]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.deepEqual(
    r.matched.map((m) => [m.id, m.why]),
    [[known[0].id, "same problem"]]
  );
  assert.deepEqual(r.report!.matches.map((m) => m.code), ["bf-20261120-004"]);
  assert.deepEqual(r.report!.evidence.map((e) => e.path), ["server/export.ts"]);
  assert.equal(r.report!.nextStep, "link_existing");
  assert.ok(r.warnings.some((w) => /server\/imaginary\.ts/.test(w)));
  assert.ok(r.warnings.some((w) => /BF-99999999-999/.test(w)));
});

test("'link to the known ticket' with nothing real to link falls back to filing the bug", async () => {
  const client = fakeClient([reply({ action: "report" }, ok(report({ matches: [{ code: "BF-0", why: "" }], nextStep: "link_existing" })), { knownTickets: known })]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.equal(r.report!.nextStep, "create_bug");
  assert.deepEqual(r.matched, []);
});

test("secrets stay unread, and the agent is told why", async () => {
  const client = fakeClient([reply({ action: "read_file", path: ".env" }), reply({ action: "report" }, ok(report()))]);
  await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.match(client.bodies[1].history[0].observation, /^Error:/);
  assert.doesNotMatch(client.bodies[1].history[0].observation, /SECRET=1/);
});

test("opening an attachment is left to the server: the step goes back with no observation", async () => {
  const client = fakeClient([reply({ action: "view_attachment", path: "2/logs/app.log", startLine: 1 }), reply({ action: "report" }, ok(report()))]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  const sent = client.bodies[1].history[0];
  assert.equal(sent.action, "view_attachment");
  assert.equal(sent.path, "2/logs/app.log");
  assert.equal(sent.observation, "");
  assert.ok(r.report);
  assert.deepEqual(r.filesRead, []);
});

test("a refused report goes back to the agent to fix", async () => {
  const client = fakeClient([
    reply({ action: "report" }, { ok: false, problems: ["customerReply: the customer reads this — leave out file names"] }),
    reply({ action: "report" }, ok(report())),
  ]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.match(client.bodies[1].history[0].observation, /leave out file names/);
  assert.ok(r.report);
});

test("running out of steps ends with no diagnosis", async () => {
  const client = fakeClient(Array.from({ length: 5 }, () => reply({ action: "list_dir", path: "" })));
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 5 });
  assert.equal(r.report, null);
  assert.match(r.warnings[0], /Ran out of steps/);
});

test("an AI error that won't go away stops the run with the reason", async () => {
  const client = fakeClient([new ServiceDesk4uApiError("Not enough AI credits", 402)]);
  const r = await runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10 });
  assert.equal(r.stoppedBecause, "Not enough AI credits");
  assert.equal(r.report, null);
});

test("cancelling throws, so nothing is recorded", async () => {
  const abort = new AbortController();
  abort.abort();
  const client = fakeClient([reply({ action: "report" }, ok(report()))]);
  await assert.rejects(runTicketAgent({ client, root: await repo(), ticket, maxSteps: 10, signal: abort.signal }), /Cancelled/);
});

test("the 'it's fixed' reply names the problem in the customer's words", () => {
  const text = fixedReply({ title: "  Export to CSV\nignores my date filter " });
  assert.match(text, /\("Export to CSV ignores my date filter"\) has been fixed/);
  assert.doesNotMatch(text, /BF-|\.ts\b/);
});
