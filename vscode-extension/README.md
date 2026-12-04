# TestMate VS Code extension

Generates step-by-step testing guides from your code and saves them to TestMate as drafts. A project lead reviews and publishes each guide; testers then follow it in TestMate and tick off each step.

**Status:** the agent loop and a CLI work. The VS Code shell (commands, sidebar, sign-in) is next.

## How it works

1. You ask for a guide: *"Testing guide for community contacts, from login to the end"*.
2. The agent runs in steps. TestMate's AI picks the next action. This package carries it out **on your machine, read-only**: list a folder, read part of a file, or search. The result goes back with the next step.
3. The agent writes the guide in parts (overview, then one section at a time). TestMate checks each part as it arrives.
4. When the agent finishes, the guide is saved to your TestMate project as a **draft**.

The model calls go through your TestMate server, so the organisation's AI keys, credit prices and usage log apply. Admins can price the feature and pin a model to it under **Settings → AI** (*Testing guide generator*). It is priced per step, and one guide takes many steps.

## What leaves your machine

Only what the agent reads (capped at 300 lines per read) and search results. The list of files sent is printed at the end and stored on the guide.

The rules are enforced in `src/agent/tools.ts`, not in the prompt:

- Nothing outside the repository root.
- Secrets are never read: `.env*`, `env.yaml`, keys and certificates, `.npmrc`, credential and service-account files, production `appsettings`, Terraform state. `*.example`/`*.sample` files are allowed.
- `node_modules`, `.git`, build output, `bin`/`obj` and similar folders are skipped.

## Run it now (CLI)

```bash
cd vscode-extension
npm install
TESTMATE_API_URL=https://your-api.example.com \
TESTMATE_EMAIL=you@company.com TESTMATE_PASSWORD='…' \
npm run guide -- --project <projectId> --root ../path/to/your/app \
  --request "Testing guide for <feature>, from login to the end"
```

You can also sign in with `TESTMATE_TOKEN` (and optionally `TESTMATE_REFRESH_TOKEN`) instead of email and password. The project ID is shown on the project page in TestMate. Use `--max-steps` (default 40, max 80) for big features.

Requirements:
- The account needs the **Use AI** permission and must be a lead or member of the project.
- The organisation (or the user) needs an AI key configured in TestMate.

## Layout

| Path | What |
|---|---|
| `src/agent/tools.ts` | Read-only file tools, sandbox and secret deny list |
| `src/agent/loop.ts` | The agent loop: steps, history compaction, assembling and saving the guide |
| `src/api/testmateClient.ts` | TestMate API client (sign-in, refresh, agent step, save guide) |
| `src/cli.ts` | Terminal runner |

Server side: `server/modules/testGuide/domain/guideAgentPrompt.ts` (system prompt and step format), `services/guideAgent.service.ts`, route `POST /api/v1/test-guides/agent/step`.
