// src/cli.ts
// Run the testing-guide agent from a terminal — the same loop the VS Code
// extension will run, for use before the extension exists (and for scripts).
//
//   npm run guide -- --project <projectId> --root ../my-app \
//     --request "Testing guide for community contacts, from login to the end"
//
//   npm run guide -- --project <projectId> --root ../my-app --check-drift
//   npm run guide -- --project <projectId> --root ../my-app --refresh <guideId>
//   npm run guide -- --project <projectId> --root ../my-app --extend <guideId> \
//     --request "Also cover bulk import and what each role sees on the Activity log"
//
// --project can be left out when a ServiceDesk4u project lists the folder's
// git repository (on its page in the web app): that project is used. If the
// project given lists other repositories, the CLI stops; --force goes ahead.
//
// Sign-in, either:
//   SERVICEDESK4U_TOKEN (+ optional SERVICEDESK4U_REFRESH_TOKEN), or
//   SERVICEDESK4U_EMAIL and SERVICEDESK4U_PASSWORD
// API address: --api or SERVICEDESK4U_API_URL (default http://localhost:4000).
import { parseArgs } from "node:util";
import { writeFileSync } from "node:fs";
import * as path from "node:path";
import { ServiceDesk4uClient, ServiceDesk4uApiError, type Tokens } from "./api/servicedesk4uClient";
import { runGuideAgent, GuideRefusedError } from "./agent/loop";
import { checkDrift } from "./agent/drift";
import { gitRemotes, projectForFolder, repoWarning } from "./agent/projectPlaces";

const VERSION = "cli 0.1.0";

async function main() {
  const { values } = parseArgs({
    options: {
      api: { type: "string" },
      project: { type: "string" },
      root: { type: "string", default: "." },
      request: { type: "string" },
      "max-steps": { type: "string", default: "40" },
      "check-drift": { type: "boolean" },
      refresh: { type: "string" },
      extend: { type: "string" },
      force: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  const mode = values["check-drift"] ? "drift" : values.refresh ? "refresh" : values.extend ? "extend" : "generate";
  if (values.help || ((mode === "generate" || mode === "extend") && !values.request)) {
    console.log(`Usage:
  npm run guide -- [--project <projectId>] --request "<what the guide should cover>" [--root <repo>] [--max-steps 40] [--api <url>] [--force]
  npm run guide -- --project <projectId> --check-drift [--root <repo>]      which guides the code has moved past
  npm run guide -- --project <projectId> --refresh <guideId> [--root <repo>] update a guide for the code changes
  npm run guide -- --project <projectId> --extend <guideId> --request "<what else to cover>" [--root <repo>]

Without --project, the project that lists the folder's git repository in ServiceDesk4u is used.
--force works for a project that lists other repositories.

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
  // The project: the one given, checked against the folder's repository, or
  // the one that lists the folder's repository.
  const projects = await client.listProjects();
  let projectId = values.project ?? "";
  if (!projectId) {
    const listed = await projectForFolder(projects, values.root!);
    if (!listed) {
      const remotes = await gitRemotes(values.root!);
      console.error(
        remotes.length
          ? `No ServiceDesk4u project lists ${remotes.join(", ")}. Give --project <projectId>, or ask a team lead to add the repository to the project.`
          : "This folder has no git remote to find the project by. Give --project <projectId>."
      );
      process.exit(1);
    }
    projectId = listed.id;
    console.log(`Project: ${listed.name} (it lists this repository).`);
  } else {
    const warning = await repoWarning(projects.find((p) => p.id === projectId), values.root!);
    if (warning) {
      if (!values.force) {
        console.error(`${warning}
Is this the right project? Leave out --project to use the one that lists this repository, or add --force.`);
        process.exit(1);
      }
      console.log(`Going ahead (--force): ${warning}`);
    }
  }

  const controller = new AbortController();
  process.on("SIGINT", () => {
    console.log("\nStopping after the current step…");
    controller.abort();
  });

  if (mode === "drift") {
    const results = await checkDrift(client, values.root!, projectId);
    if (!results.length) console.log("No guides in this project were generated from this folder.");
    for (const r of results) {
      if (r.error) console.log(`✗ ${r.guide.title} (${r.guide.id}): ${r.error}`);
      else if (!r.changedFiles.length && !r.affectedChecks.length) console.log(`✓ ${r.guide.title}: up to date`);
      else
        console.log(
          `! ${r.guide.title} (${r.guide.id}): ${r.affectedChecks.length} steps may be outdated` +
            (r.affectedChecks.length ? ` [${r.affectedChecks.join(", ")}]` : "") +
            `\n  changed: ${r.changedFiles.join(", ")}`
        );
    }
    return;
  }

  let refresh: Parameters<typeof runGuideAgent>[0]["refresh"];
  let request = values.request ?? "";
  if (mode === "refresh") {
    // Check first, so the guide's list of changed files is current.
    const results = await checkDrift(client, values.root!, projectId);
    const found = results.find((r) => r.guide.id === values.refresh);
    if (!found) throw new ServiceDesk4uApiError("That guide wasn't generated from this folder, or isn't in this project.", 404);
    if (found.error) throw new ServiceDesk4uApiError(found.error, 0);
    const guide = await client.getGuide(values.refresh!);
    refresh = { guide, changedFiles: found.changedFiles };
    request = request || `Update the testing guide "${guide.title}" for the code changes since it was written.`;
    console.log(`Refreshing "${guide.title}": ${found.changedFiles.length} changed files, ${found.affectedChecks.length} steps may be outdated.`);
  }

  if (mode === "extend") {
    const guide = await client.getGuide(values.extend!);
    refresh = { guide, changedFiles: [], mode: "extend" };
    console.log(`Extending "${guide.title}" (${guide.checkCount} steps so far)…`);
  }

  const result = await runGuideAgent({
    client,
    root: values.root!,
    projectId: projectId,
    request,
    refresh,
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
        case "retry":
          console.log(`  the AI didn't answer (${e.message}); retry ${e.attempt} of ${e.of} in ${e.waitSeconds}s`);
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

  if (result.repairs?.length)
    console.log(`\nServiceDesk4u kept refusing parts of the guide, so these were fixed automatically. Check them in the draft:\n${result.repairs.map((r) => `  - ${r}`).join("\n")}`);
  if (result.partial) console.log(`\nStopped early: ${result.stoppedBecause}. What was written is saved; use --extend to cover the rest.`);
  console.log(
    result.updatedExisting
      ? `\nUpdated "${result.title}" (guide ${result.guideId}) in ${result.steps} steps.`
      : `\nSaved "${result.title}" as a draft (guide ${result.guideId}) in ${result.steps} steps.`
  );
  if (result.creditsCharged) console.log(`Tokens used: ${result.creditsCharged}`);
  console.log(`\nFiles sent to ServiceDesk4u (${result.filesSent.length}):\n${result.filesSent.map((f) => `  ${f}`).join("\n")}`);
  console.log("\nOpen the project's Testing Guides tab to review and publish it.");
}

main().catch((e) => {
  console.error(e instanceof ServiceDesk4uApiError ? `Error: ${e.message}` : e);
  if (e instanceof GuideRefusedError) {
    // Keep the run's work: the guide as it would have been saved.
    const file = path.resolve(`servicedesk4u-draft-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    try {
      writeFileSync(file, JSON.stringify(e.draft, null, 2), "utf8");
      console.error(`The guide wasn't thrown away: it is saved at ${file}`);
    } catch (err) {
      console.error(`Couldn't keep the guide: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  process.exit(1);
});
