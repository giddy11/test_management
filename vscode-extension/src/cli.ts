// src/cli.ts
// Run the testing-guide agent from a terminal — the same loop the VS Code
// extension will run, for use before the extension exists (and for scripts).
//
//   npm run guide -- --project <projectId> --root ../my-app \
//     --request "Testing guide for community contacts, from login to the end"
//
// Sign-in, either:
//   SERVICEDESK4U_TOKEN (+ optional SERVICEDESK4U_REFRESH_TOKEN), or
//   SERVICEDESK4U_EMAIL and SERVICEDESK4U_PASSWORD
// API address: --api or SERVICEDESK4U_API_URL (default http://localhost:4000).
import { parseArgs } from "node:util";
import { ServiceDesk4uClient, ServiceDesk4uApiError, type Tokens } from "./api/servicedesk4uClient";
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

Sign in with SERVICEDESK4U_TOKEN, or SERVICEDESK4U_EMAIL and SERVICEDESK4U_PASSWORD.`);
    process.exit(values.help ? 0 : 1);
  }

  const baseUrl = values.api ?? process.env.SERVICEDESK4U_API_URL ?? "http://localhost:4000";
  let tokens: Tokens;
  if (process.env.SERVICEDESK4U_TOKEN) {
    tokens = { accessToken: process.env.SERVICEDESK4U_TOKEN, refreshToken: process.env.SERVICEDESK4U_REFRESH_TOKEN };
  } else if (process.env.SERVICEDESK4U_EMAIL && process.env.SERVICEDESK4U_PASSWORD) {
    tokens = await ServiceDesk4uClient.login(baseUrl, process.env.SERVICEDESK4U_EMAIL, process.env.SERVICEDESK4U_PASSWORD);
  } else {
    console.error("Sign in first: set SERVICEDESK4U_TOKEN, or SERVICEDESK4U_EMAIL and SERVICEDESK4U_PASSWORD.");
    process.exit(1);
  }

  const client = new ServiceDesk4uClient({ baseUrl, tokens, clientVersion: VERSION });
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
          console.log("Saving the guide to ServiceDesk4u as a draft…");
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
  console.log(`\nFiles sent to ServiceDesk4u (${result.filesSent.length}):\n${result.filesSent.map((f) => `  ${f}`).join("\n")}`);
  console.log("\nOpen the project's Testing Guides tab to review and publish it.");
}

main().catch((e) => {
  console.error(e instanceof ServiceDesk4uApiError ? `Error: ${e.message}` : e);
  process.exit(1);
});
