# ServiceDesk4u VS Code extension

Generates step-by-step testing guides from your code and saves them to ServiceDesk4u as drafts. A project lead reviews and publishes each guide; testers then follow it in ServiceDesk4u and tick off each step.

**Status:** working first version: sidebar, sign-in, agent loop and CLI. Not yet on the Marketplace.

## How it works

1. You ask for a guide: *"Testing guide for community contacts, from login to the end"*.
2. The agent runs in steps. ServiceDesk4u's AI picks the next action. This package carries it out **on your machine, read-only**: list a folder, read part of a file, or search. The result goes back with the next step.
3. The agent writes the guide in parts (overview, then one section at a time). ServiceDesk4u checks each part as it arrives.
4. When the agent finishes, the guide is saved to your ServiceDesk4u project as a **draft**.

The model calls go through your ServiceDesk4u server, so the organisation's AI keys, token balances and usage log apply. Admins can pin a model to the feature under **Settings → AI** (*Testing guide generator*). Every step uses tokens, and one guide takes many steps, so give the people who use it a healthy balance.

## What leaves your machine

Only what the agent reads (capped at 300 lines per read) and search results. The list of files sent is printed at the end and stored on the guide.

The rules are enforced in `src/agent/tools.ts`, not in the prompt:

- Nothing outside the repository root.
- Secrets are never read: `.env*`, `env.yaml`, keys and certificates, `.npmrc`, credential and service-account files, production `appsettings`, Terraform state. `*.example`/`*.sample` files are allowed.
- `node_modules`, `.git`, build output, `bin`/`obj` and similar folders are skipped.

## Using it in VS Code

1. Click the **ServiceDesk4u** icon in the activity bar.
2. **Sign in to ServiceDesk4u** with your email and password. Tokens go in VS Code's secret storage (your OS keychain). Accounts that only use Google sign-in can't sign in here yet.
3. Check the ServiceDesk4u project, say what the guide should cover, and click **Generate guide**. The project is picked for you when one lists this folder's git repository (see [Which project](#which-project)).
4. The first time for each folder, VS Code asks you to confirm that code excerpts may be sent.
5. Watch the steps. **Stop** cancels after the current step.
6. When it's saved, click **Open in ServiceDesk4u** to review and publish the draft. **Files sent** lists every file the agent read; click one to open it.

If ServiceDesk4u refuses a part of the guide, the AI is told what was wrong and fixes it. If a few problems are still left after its tries, the extension shortens or removes just those parts (a step line, a step, a section) and saves the rest. The panel lists what it changed so you can check the draft. If the guide still can't be saved, it is kept as a JSON file on your computer (the panel shows the path and an **Open saved guide** button; from the terminal it is written to the current folder as `servicedesk4u-draft-<time>.json`) instead of being thrown away.

Settings (**Settings → ServiceDesk4u**):

| Setting | Default | |
|---|---|---|
| `servicedesk4u.environment` | `production` | `production` or `test` (see below) |
| `servicedesk4u.apiUrl` | `https://testmate-api-drd1.onrender.com` | Production API address |
| `servicedesk4u.appUrl` | `https://www.servicedesk4u.com` | Production web app, for **Open in ServiceDesk4u** |
| `servicedesk4u.test.apiUrl` | `http://localhost:4000` | Test environment API address |
| `servicedesk4u.test.appUrl` | `http://localhost:5173` | Test environment web app |
| `servicedesk4u.maxSteps` | `40` | Most steps per guide (5–80) |

Commands: *ServiceDesk4u: Open the prompt generator*, *Generate an AI prompt from the selection*, *ServiceDesk4u: Generate testing guide*, *Stop generating*, *Sign in*, *Sign out*, *Switch environment*, *Show log* (every step is also written to the **ServiceDesk4u** output channel).

## Prompt generator: a prompt for your own AI agent

The **Prompt generator** view builds a ready-to-paste prompt for the AI coding agent you already use (Claude Code, Cursor, GitHub Copilot, Windsurf, ChatGPT). It runs **on your machine**: no AI provider, no credits, no network, and it works without signing in.

1. Pick what you need: **Bug Fix, New Feature, Code Refactoring, Code Review, Performance Optimization, Testing, Documentation, Code Explanation, Database Changes** or **Custom Task**. Each has its own few fields; the optional ones can stay empty.
2. Choose what workspace context goes in. Nothing is added unless it is ticked: the **selected code**, the **active file**, **related files** you add, the **errors and warnings** VS Code shows for the active file, the **tech stack and commands** (read from `package.json`, `pyproject.toml`, `go.mod` and the like; nothing is run), and the **structure and project guidance** (folders, module layout, `CLAUDE.md`, `AGENTS.md`, `.cursorrules`…). Files are linked in the tool's own syntax (`@path` for Claude Code, Cursor and Windsurf, `#file:path` for Copilot), never pasted whole. Secret files (`.env`, keys…) are never included.
3. Click **Generate prompt**. Every prompt has an Objective, Context, Instructions, Constraints and Deliverables, and tells the agent to understand the code first, follow its conventions, avoid unrelated changes, find the root cause, reuse what exists, implement rather than only explain, add and run tests, and report files changed, assumptions and open issues. A review or an explanation is read-only, and says so.
4. **Copy prompt**, **Edit** it first, change the **Detail** (concise, standard, thorough) or **Regenerate** after changing the inputs. Prompts can be saved as templates per category.

**Generate AI fix prompt** on a bug (and **AI prompt** on a feature request, **Generate AI prompt** on a ticket) opens the generator already filled in: the title, description, steps, expected and actual behaviour, the error found in the report, and, if the bug agent, Feature Fit or the ticket agent has run, its findings, relevant files and failing tests. In the editor, right-click selected code and choose **Generate an AI prompt from the selection**.

**Link a bug, feature or ticket…** at the top of the generator does the same without leaving it. Signed in, it lists the project's bugs, feature requests and tickets (what is still open first; search by code, title or status; switch project if you have several). Click one and the form is filled in and the prompt generated, with what the agents already found when they have run: the bug agent's investigation and failing tests, the Feature Fit analysis, the ticket diagnosis and the bugs or requests it matched. To build one prompt for several, tick their boxes (up to ten, kept while you search) and choose **Generate one prompt for N bugs**: bugs together become one Bug Fix, features one New Feature, and a mix (a bug and a feature, say) a Custom Task that works through them one at a time. Each item keeps its own details and findings under its own heading. The banner above the form says what was included, and **Detach** removes it. If an item hasn't been investigated, analysed or diagnosed yet, it says so and which view to use. The lists and findings are read from ServiceDesk4u; nothing goes to an AI provider. A ticket's prompt never includes the customer's name, company or contact details, or the reply drafted for them. Signed out, the generator still works by hand.

**Prompts from the browser.** The web app's log inspector and bug page, and the Chrome extension's inspector and report page, build agent prompts from what the browser recorded (fix this console error, investigate this failed request, review the fix…). Their **Open in VS Code** opens a `vscode://ServiceDeck4u.servicedesk4u-vscode/prompt?…` link: this extension opens the prompt in a new Markdown editor so you can read and edit it, then offers **Put in chat** (fills VS Code's chat box without sending) or **Copy** (for Claude Code, Cursor or Windsurf). Any web page can open such a link, so nothing is sent or run without your click. The link is read in `src/prompts/promptUri.ts`.

**Stack frames from the browser.** A console error's stack frames in the web app's and the Chrome extension's log inspectors open here at that file and line (`vscode://ServiceDeck4u.servicedesk4u-vscode/open?path=…&line=…`). The folder searched is the open one whose git remote is one of the project's repositories (all open folders if none is). The file is found by the longest part of its path that exists, or by name with a pick when several match. A frame still in the bundle (the site published no source map) goes through the map next to the bundle in your local build (`dist/assets/index-….js.map`, say), so build with source maps for that. Only files inside an open folder are opened, never secrets files or anything under `.git`, `.ssh` and the like. The same goes for a click traced to the place its element is written in a React or Vue app (shown under the click in the log's timeline). The code is in `src/trace/` and `src/vscode/openLocation.ts`.

## AI chat: ask about the code, or ask for a change

The **AI chat** view is a conversation with an agent that works in the folder you have open. Ask a question ("Where is the email sent when a ticket is closed?") and it reads the code and answers with `path:line` references you can click. Ask for a change ("Add paging to listOrders", "Rename this function everywhere it's used") and it finds everything the change touches, edits the files, and tells you what it changed and what to run to check it. Follow-up messages keep the conversation: it remembers what was asked, what it replied and which files it changed (and which you undid).

- **You see every change.** By default each one opens as a diff with **Apply** and **Reject** in the chat. Tick **Apply changes without asking** (or click **Apply this and the rest without asking**) to have changes written straight away.
- **Every reply lists what it changed**, with **Review** (the diff) and **Undo** (the file as it was before that reply; a new file goes to the bin). If the file changed since, it asks before undoing. Nothing is committed.
- **Include the open file**: the open file's path and the code you selected go with your message, so "this" means what you selected. Untick it to leave them out. A file that may hold secrets is named, never sent.
- **What it can't do**: run commands, tests, builds or installs, delete or rename files, or touch anything outside the folder. It never reads or changes `.env` files, keys, credentials, lock files, `.git`, `node_modules` or build output, or a file with unsaved edits in the editor. When something needs running, it says what to run.
- **Stop** ends the turn after the current step; changes already made stay listed, to review or undo.
- **Earlier chats**: **History** (the clock at the top of the view) lists this folder's chats, newest first, with how many messages and changed files each has. Open one to read it or carry on where you left off; **Delete** removes one, **Delete all** clears the folder's list. Deleting a chat leaves the changes it made in your files. The latest 50 chats per folder are kept on this computer, never on the server. Review and Undo on an old reply work until VS Code is closed; after that the chat shows which files it changed, and your source control has the rest.

It runs on your organisation's AI key, for the ServiceDesk4u project picked at the top (the one that lists this repository, else the last one used), and needs you to take part in that project. Each step is one AI request (at most `servicedesk4u.chat.maxSteps`, default 30, per message). Your messages, the open file and selection when included, and what the agent reads are sent to the AI provider through ServiceDesk4u; nothing is stored on the server. **New chat** (the + at the top of the view) starts a new one; the last one stays in History.

## Using a test environment

To try the extension against a test server instead of production:

- Run **ServiceDesk4u: Switch environment** and choose **Test**, or set `servicedesk4u.environment` to `test`. Point `servicedesk4u.test.apiUrl` and `servicedesk4u.test.appUrl` at your test server and web app (they default to `http://localhost:4000` and `http://localhost:5173`).
- While the test environment is in use, the status bar shows **ServiceDesk4u: TEST** and the panel shows a TEST badge with the server address.
- Sign-in is kept separately for each address: sign in again after switching, and a production sign-in is never sent to the test server.
- When developing the extension, press F5 on **Run ServiceDesk4u extension (test environment)**. It sets `SERVICEDESK4U_ENV=test` for that window, which overrides the setting.
- A VSIX is not tied to either: it uses whichever environment is chosen in the settings.

## Keeping guides up to date

Every generated guide remembers the commit it was written from. In the panel,
**Check guides for code changes** (also in the command palette) compares that
commit with your code now (`git diff`, read-only) and sends ServiceDesk4u the
list of changed file paths, never their contents. ServiceDesk4u marks the
steps that point at those files as "may be outdated".

**Refresh this guide** then reads the changed files and rewrites only the
sections that changed, keeping the ids of steps that still exist so testers'
ticks stay. If you can't edit that guide (it's published and you aren't the
project lead), the refreshed version is saved as a new draft instead.

From a terminal:

```bash
npm run guide -- --project <projectId> --root ../my-app --check-drift
npm run guide -- --project <projectId> --root ../my-app --refresh <guideId>
```

Needs `git` on your PATH and the guide's commit in your clone.

## Covering more in a guide

A guide rarely covers everything the first time. In the panel, click
**Extend** next to a guide, say what else it should cover ("also bulk import,
and what each role sees on the Activity log"), and the AI reads the guide and
the code for those areas and adds new sections. Existing steps, ids and testers'
ticks stay as they are. From a terminal:

```bash
npm run guide -- --project <projectId> --root ../my-app --extend <guideId> --request "Also cover bulk import"
```

You need the right to edit the guide (project lead, or its author while it's
a draft). Without it, the extended version is saved as a new draft.

## Bug reports: Investigate and Apply fix (for now)

For now the bug agent has two modes, and neither runs a test, because test runs were what made it slow:
- **Investigate** reads the code and reports the likely cause. It changes nothing.
- **Apply fix** proposes the smallest change, one edit at a time. Each is shown as a diff and written only if you approve it. Nothing is committed. Review the change and run your own tests afterwards, then use **Mark as fixed**.

No test runner is looked for or offered to the agent, and the consent prompt doesn't mention running tests. The other modes (**Run bug test**, **Regression test**, **Verify fix**, **Set up tests**, **Run all bug tests**) are still in the code, switched off in `src/bugs/modes.ts`. To bring them back, add them to `ENABLED_MODES`, set `TESTS_ENABLED` to `true`, and add the `servicedesk4u.bugs.runAll` command back to `package.json`. The next section describes them as they work when they are on.

## When a bug has no tests: Set up tests (off for now)

The bug agent (the **Bug reports** view) runs the test runners it finds in the folder:
- Jest and Vitest
- Node's test runner, from a `package.json` script that is a plain `node … --test …` command, such as the web app's `test:unit`
- pytest, `go test`, `dotnet test` and `cargo test`

When the code a bug is in has none of these, for example a React page with no component tests, a run ends with **No tests**. The result card then offers **🧪 Set up tests**. It is also in the list of modes.

In **Set up tests** mode the agent does the following:

1. Finds the package the bug's code belongs to (the nearest `package.json`) and what test tooling it already has.
2. Picks the usual runner for that stack: Vitest with jsdom and Testing Library for a Vite/React app, or Jest with ts-jest for other TypeScript.
3. Asks to install the runner as dev dependencies. You see the exact command and folder, and nothing is installed unless you click **Install**. It uses the folder's own package manager (from its lockfile), with install scripts turned off where the manager allows it. The output goes to the log.
4. Proposes the runner's config (`vitest.config.ts`, `jest.config.js`, a setup file) and a `test` script. Each one is shown as a diff for you to approve.
5. Writes the bug's first test, looks for the runners again, and runs the test with the new one.

The limits are in code, both here (`src/bugs/safety.ts`, `src/bugs/testTooling.ts`) and on the server:

- **Packages:** only test tooling can be installed: `vitest`, `@vitest/*`, `jsdom`, `happy-dom`, `@testing-library/*`, `jest`, `ts-jest`, `babel-jest`, `jest-environment-jsdom`, `@types/jest`, `supertest`, `msw`, `axe-core`, `jest-axe`, `vitest-axe` and a few presets. Each comes from the registry with a plain version: no URLs, git, `file:` or flags.
- **Files:** only test files, test config/setup files and `package.json`'s `scripts` can be changed. The app's own config (`vite.config.*`, `tsconfig*.json`, babel config) can't.
- **Scripts:** in `package.json`, a script can only be added or changed to a plain test command (`vitest run`, `jest`, `node --test …`), with no `&&`, `|`, `;` or `$`. Nothing else in the file may change, and no script may be removed.

The result is recorded on the bug as a **Test setup** check, judged like a regression test: by the new test's run after the last install or change.

Set up tests needs a server that has it, with migration `1783860000000-AddBugCheckSetupKind` run on its database. An older server answers that it doesn't support “Set up tests” yet; the other modes still work there.

## Save the bug's test as a test case

When a run writes or names a test for the bug (test, regression, fix or Set up tests), its report also drafts the same check as a manual test case: title, steps, expected result and a priority from the bug's severity. The result card and the run history show it, with **📋 Save as a test case**.

1. Click **📋 Save as a test case** and pick one of the project's suites. The suite you used last for that project is listed first.
2. Confirm. The case is created as a **Draft** in that suite, tagged `regression`, with the automated test's path and runner in its description. It is set as the bug's related test case.
3. **Open in ServiceDesk4u** opens the new case.

Only the project's team lead or an administrator can add test cases. Anyone else is told so, and the draft stays on the bug's check. A bug that already has a related test case can't get another. On the web app, the bug page's **Checked in code** section shows the same draft with a suite picker and **Add to suite**.

## Develop and install

```bash
cd vscode-extension
npm install
npm run build        # bundles to dist/extension.js
```

- **Debug:** open `vscode-extension/` in VS Code and press **F5**. A second VS Code window opens with the extension loaded.
- **Install locally / share a beta:** run `npm run package` to build `servicedesk4u-vscode-0.1.10.vsix`. Install it with **Extensions → … → Install from VSIX**.
- **Publish:** create a Marketplace publisher and set `publisher` in `package.json` to match. Add a 128×128 PNG `icon`, a `repository` and a `LICENSE`. Then run `npx vsce publish`, and `npx ovsx publish` for Open VSX (Cursor, Windsurf, VSCodium).

## Run it from a terminal (CLI)

```bash
cd vscode-extension
npm install
SERVICEDESK4U_API_URL=https://your-api.example.com \
SERVICEDESK4U_EMAIL=you@company.com SERVICEDESK4U_PASSWORD='…' \
npm run guide -- --project <projectId> --root ../path/to/your/app \
  --request "Testing guide for <feature>, from login to the end"
```

`--project` can be left out when a project lists the folder's git repository: that project is used. If the project you give lists other repositories, the CLI stops and says so; add `--force` to go ahead.

You can also sign in with `SERVICEDESK4U_TOKEN` (and optionally `SERVICEDESK4U_REFRESH_TOKEN`) instead of email and password. The project ID is shown on the project page in ServiceDesk4u. Use `--max-steps` (default 40, max 80) for big features.

Requirements:
- The account needs the **Use AI** permission and must be a lead or member of the project.
- The organisation (or the user) needs an AI key configured in ServiceDesk4u.

## Layout

| Path | What |
|---|---|
| `src/agent/tools.ts` | Read-only file tools, sandbox and secret deny list |
| `src/agent/loop.ts` | The agent loop: steps, history compaction, assembling and saving the guide |
| `src/api/servicedesk4uClient.ts` | ServiceDesk4u API client (sign-in, refresh, agent step, save guide) |
| `src/cli.ts` | Terminal runner |
| `src/extension.ts` | VS Code entry point: commands and the sidebar |
| `src/vscode/auth.ts` | Sign-in; tokens in SecretStorage |
| `src/vscode/guidePanel.ts` | The sidebar: consent, running the agent, progress, result |
| `src/bugs/bugLoop.ts`, `src/vscode/bugPanel.ts` | The bug agent and its view: investigate, test, regression test, fix, verify, set up tests |
| `src/bugs/runners.ts` | Finds and runs the test runners (no shell), reads their reports |
| `src/bugs/safety.ts`, `src/bugs/testTooling.ts` | What each mode may change; what Set up tests may install, and how |
| `media/panel.js`, `media/panel.css` | The sidebar's UI (plain DOM, themed with VS Code's colours) |
| `src/prompts/` | The prompt generator, free of VS Code APIs: `templates/*.ts` (one file per category), `template.ts` (the baseline rules), `build.ts` (assembly), `stack.ts` (what the folder says about itself), `sources.ts` (from a bug, feature request or ticket, and reading their earlier findings), `links.ts` (the "Link existing" lists), `session.ts` (state and actions) |
| `src/vscode/promptPanel.ts`, `src/vscode/promptLinks.ts`, `media/prompts.js` | The prompt generator's view: the editor adapter, the sign-in and project for "Link existing", and the UI |
| `src/chat/chatLoop.ts`, `src/chat/session.ts` | The AI chat, free of VS Code APIs: one turn of the agent (reads, checked and approved edits, the reply) and the conversation (approval, review, undo) |
| `src/vscode/chatPanel.ts`, `media/chat.js` | The AI chat's view: sign-in and project, the open file and selection, diffs, writes and undo; the UI |

Server side: `server/modules/testGuide/domain/guideAgentPrompt.ts` (system prompt and step format), `services/guideAgent.service.ts`, route `POST /api/v1/test-guides/agent/step`. The AI chat: `server/modules/chatAgent/` (`domain/chatAgentPrompt.ts`, route `POST /api/v1/chat-agent/step`, AI feature `chat_agent`).

## Which project

Every panel (guides, bugs, feature requests, tickets) picks the project for the code folder by itself, from its git remotes (`git remote -v`):

1. a project that lists one of the folder's repositories. Team leads list them, with the project's websites, on the project's page in ServiceDesk4u (`github.com/acme/portal`, or the remote as you'd clone it);
2. otherwise the last project used in this workspace;
3. otherwise the first.

Switching to another folder of the workspace switches to its project, if one lists it. If you pick a project that lists other repositories, the extension asks *"Is this the right project?"* before the agent reads any code or files anything. The matching is in `src/agent/projectPlaces.ts`.
