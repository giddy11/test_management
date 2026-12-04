// src/cli.ts
// Run the testing-guide agent from a terminal — the same loop the VS Code
// extension will run, for use before the extension exists (and for scripts).
//
//   npm run guide -- --project <projectId> --root ../my-app \
//     --request "Testing guide for community contacts, from login to the end"
//
// Sign-in, either:
//   TESTMATE_TOKEN (+ optional TESTMATE_REFRESH_TOKEN), or
//   TESTMATE_EMAIL and TESTMATE_PASSWORD
// API address: --api or TESTMATE_API_URL (default http://localhost:4000).
import { parseArgs } from "node:util";
import { TestMateClient, TestMateApiError, type Tokens } from "./api/testmateClient";
import { runGuideAgent } from "./agent/loop";

const VERSION = "cli 0.1.0";

async function main() {
  const { values } = parseArgs({
    options: {
      api: { type: "string" },
      project: { type: "string" },
      root: { type: "string", default: "." },
      request: { type: "string" },
      "max-steps": { type: "string", default: "40" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help || !values.project || !values.request) {
    console.log(`Usage: npm run guide -- --project <projectId> --request "<what the guide should cover>" [--root <repo>] [--max-steps 40] [--api <url>]

Sign in with TESTMATE_TOKEN, or TESTMATE_EMAIL and TESTMATE_PASSWORD.`);
    process.exit(values.help ? 0 : 1);
  }

  const baseUrl = values.api ?? process.env.TESTMATE_API_URL ?? "http://localhost:4000";
  let tokens: Tokens;
  if (process.env.TESTMATE_TOKEN) {
    tokens = { accessToken: process.env.TESTMATE_TOKEN, refreshToken: process.env.TESTMATE_REFRESH_TOKEN };
  } else if (process.env.TESTMATE_EMAIL && process.env.TESTMATE_PASSWORD) {
    tokens = await TestMateClient.login(baseUrl, process.env.TESTMATE_EMAIL, process.env.TESTMATE_PASSWORD);
  } else {
    console.error("Sign in first: set TESTMATE_TOKEN, or TESTMATE_EMAIL and TESTMATE_PASSWORD.");
    process.exit(1);
  }

  const client = new TestMateClient({ baseUrl, tokens, clientVersion: VERSION });
  const controller = new AbortController();
  process.on("SIGINT", () => {
    console.log("\nStopping after the current step…");
    controller.abort();
  });

  const result = await runGuideAgent({
    client,
    root: values.root!,
    projectId: values.project,
    request: values.request,
    maxSteps: Number(values["max-steps"]),
    clientName: VERSION,
    signal: controller.signal,
    onEvent: (e) => {
      switch (e.type) {
        case "start":
          console.log(`Reading ${e.repository} (read-only; secrets and generated folders are skipped)…`);
          break;
        case "step":
          console.log(`[${e.n}/${e.maxSteps}] ${e.action}${e.target ? ` ${e.target}` : ""} — ${e.thought}`);
          break;
        case "part":
          console.log(e.ok ? `  ✓ wrote ${e.kind}: ${e.title}` : `  ✗ ${e.kind} refused: ${(e.problems ?? []).join("; ")}`);
          break;
        case "saving":
          console.log("Saving the guide to TestMate as a draft…");
          break;
        case "save-refused":
          console.log(`  ✗ refused, the agent will fix it: ${e.problems.slice(0, 3).join("; ")}`);
          break;
        case "done":
          break;
      }
    },
  });

  console.log(`\nSaved "${result.title}" as a draft (guide ${result.guideId}) in ${result.steps} steps.`);
  if (result.creditsCharged) console.log(`Credits used: ${result.creditsCharged}`);
  console.log(`\nFiles sent to TestMate (${result.filesSent.length}):\n${result.filesSent.map((f) => `  ${f}`).join("\n")}`);
  console.log("\nOpen the project's Testing Guides tab to review and publish it.");
}

main().catch((e) => {
  console.error(e instanceof TestMateApiError ? `Error: ${e.message}` : e);
  process.exit(1);
});
