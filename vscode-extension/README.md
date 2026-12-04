# TestMate VS Code extension

Generates step-by-step testing guides from your code and saves them to TestMate as drafts. A project lead reviews and publishes each guide; testers then follow it in TestMate and tick off each step.

**Status:** working first version: sidebar, sign-in, agent loop and CLI. Not yet on the Marketplace.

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

## Using it in VS Code

1. Click the **TestMate** icon in the activity bar.
2. **Sign in to TestMate** with your email and password. Tokens go in VS Code's secret storage (your OS keychain). Accounts that only use Google sign-in can't sign in here yet.
3. Pick the TestMate project, say what the guide should cover, and click **Generate guide**.
4. The first time for each folder, VS Code asks you to confirm that code excerpts may be sent.
5. Watch the steps. **Stop** cancels after the current step.
6. When it's saved, click **Open in TestMate** to review and publish the draft. **Files sent** lists every file the agent read; click one to open it.

Settings (**Settings → TestMate**):

| Setting | Default | |
|---|---|---|
| `testmate.apiUrl` | `http://localhost:4000` | TestMate API address |
| `testmate.appUrl` | `http://localhost:5173` | TestMate web app, for **Open in TestMate** |
| `testmate.maxSteps` | `40` | Most steps per guide (5–80) |

Commands: *TestMate: Generate testing guide*, *Stop generating*, *Sign in*, *Sign out*, *Show log* (every step is also written to the **TestMate** output channel).

## Develop and install

```bash
cd vscode-extension
npm install
npm run build        # bundles to dist/extension.js
```

- **Debug:** open `vscode-extension/` in VS Code and press **F5**. A second VS Code window opens with the extension loaded.
- **Install locally / share a beta:** run `npm run package` to build `testmate-vscode-0.1.0.vsix`. Install it with **Extensions → … → Install from VSIX**.
- **Publish:** create a Marketplace publisher and set `publisher` in `package.json` to match. Add a 128×128 PNG `icon`, a `repository` and a `LICENSE`. Then run `npx vsce publish`, and `npx ovsx publish` for Open VSX (Cursor, Windsurf, VSCodium).

## Run it from a terminal (CLI)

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
| `src/extension.ts` | VS Code entry point: commands and the sidebar |
| `src/vscode/auth.ts` | Sign-in; tokens in SecretStorage |
| `src/vscode/guidePanel.ts` | The sidebar: consent, running the agent, progress, result |
| `media/panel.js`, `media/panel.css` | The sidebar's UI (plain DOM, themed with VS Code's colours) |

Server side: `server/modules/testGuide/domain/guideAgentPrompt.ts` (system prompt and step format), `services/guideAgent.service.ts`, route `POST /api/v1/test-guides/agent/step`.
