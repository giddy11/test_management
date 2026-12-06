import { test } from "node:test";
import assert from "node:assert/strict";
import { ServiceDesk4uApiError, ServiceDesk4uClient, olderServer, type BugAgentStepBody } from "./servicedesk4uClient";

// What the server's validate middleware answers for a value it doesn't know.
const rejected = (field: string, message: string) => ({
  success: false,
  message: "Validation failed",
  statusCode: 422,
  data: null,
  errors: [{ field, message }],
});

function withFetch(reply: unknown, status: number, run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
  return run().finally(() => {
    globalThis.fetch = original;
  });
}

const client = () => new ServiceDesk4uClient({ baseUrl: "http://127.0.0.1:1", tokens: { accessToken: "t" } });

const stepBody = (mode: BugAgentStepBody["mode"]): BugAgentStepBody => ({
  bugId: "22222222-2222-4222-8222-222222222222",
  mode,
  repository: { name: "repo", tree: "" },
  testRunners: [],
  history: [],
  previousReport: "",
  instructions: "",
  maxSteps: 30,
});

test("a validation error names the first field it's about", async () => {
  await withFetch(rejected("body.maxSteps", "Number must be less than or equal to 60"), 422, async () => {
    await assert.rejects(client().bugAgentStep(stepBody("investigate")), (e: unknown) => {
      assert.ok(e instanceof ServiceDesk4uApiError);
      assert.equal(e.message, "Validation failed (maxSteps: Number must be less than or equal to 60)");
      return true;
    });
  });
});

test("a server that doesn't know Set up tests says so, for the step and the record", async () => {
  const unknownValue = "Invalid enum value. Expected 'investigate' | 'test' | 'regression' | 'fix' | 'verify', received 'setup'";
  await withFetch(rejected("body.mode", unknownValue), 422, async () => {
    await assert.rejects(client().bugAgentStep(stepBody("setup")), (e: unknown) => {
      assert.ok(e instanceof ServiceDesk4uApiError);
      assert.equal(e.reason, "older_server");
      assert.match(e.message, /doesn't support “Set up tests” yet/);
      return true;
    });
  });
  await withFetch(rejected("body.kind", unknownValue), 422, async () => {
    await assert.rejects(
      client().recordBugCheck("22222222-2222-4222-8222-222222222222", { kind: "setup", outcome: "no_tests", summary: "", report: {} } as never),
      /can't record “Set up tests” checks yet/
    );
  });
});

test("olderServer leaves other errors alone", () => {
  const other = new ServiceDesk4uApiError("Validation failed", 422, [{ field: "body.bugId", message: "Invalid uuid" }]);
  assert.equal(olderServer(other, "body.mode", "x"), other);
  const notFound = new ServiceDesk4uApiError("Bug not found", 404);
  assert.equal(olderServer(notFound, "body.mode", "x"), notFound);
});
