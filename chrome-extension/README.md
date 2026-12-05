# ServiceDesk4u Chrome extension

The browser side of ServiceDesk4u, for testers, support agents, approvers and anyone else who reports problems. The [VS Code extension](../vscode-extension/README.md) writes testing guides and investigates bugs from the code. This extension works on the app itself:

- **Report a bug with a replay of what happened.** You get a screenshot of the visible part or the whole page, which you can mark up. The extension adds the browser details and the steps you took. On sites where recording is on, it also attaches a **session replay** of the last 30–60 seconds, plus the console errors and failed requests. The AI can draft the report, and similar tickets are shown before you file it.
- **Retest fixes.** When a bug you reported is marked Fixed, you get a notification and it appears under **Retest**. Open the page, try it, and click **It's fixed**, or click **Still broken** to send it back. Sending it back attaches a new screenshot, log and replay in one go.
- **Run test cases next to the app.** Work through a test run in the side panel: **Pass**, **Fail**, **Blocked** or **Skip**. A failed case becomes a bug with its steps and expected result filled in, linked to the case and the run.
- **Answer customer tickets.** Your assigned tickets, the ticket agent's diagnosis and its suggested customer reply, ready to edit and send. If the diagnosis found a bug, file it in one click, already linked to the ticket.
- **IT requests and approvals.** Describe what you need in plain words: the AI picks the catalog item and fills in its form. Approvers can approve or reject without leaving the page they're on.
- **Ideas from anywhere.** Select text on any page, right-click, and turn it into a feature request (written up by the AI) or an IT request.
- **Desktop notifications.** You get the same notifications as the bell in the web app (a fix to retest, an SLA about to breach, an approval waiting) even with no ServiceDesk4u tab open.
- **Testing guides** in the side panel, as in v1.

**Status:** v0.2.0. It isn't on the Chrome Web Store yet.

## Using it

1. Click the ServiceDesk4u icon and sign in in one of two ways:
   - with your email and password
   - with **Sign in with the ServiceDesk4u website**, which also works for Google sign-in (see [Signing in with Google](#signing-in-with-google))
2. On the app you're testing, click **Turn on** next to *Record on this site?* Chrome asks you to allow access to that one site. Reload the page once, so the replay and the errors during page load are caught too.
3. When something breaks, start a report in any of these ways:
   - press **Alt+Shift+B**
   - click the icon → **Report a bug on this page**, or **📜** for the whole page
   - right-click → **ServiceDesk4u** → **Report a bug**, or **Report a bug (whole page screenshot)**
4. Mark up the screenshot with **Box**, **Arrow**, **Pen**, **Text** or **Hide** (Hide pixelates anything private). **📷 Retake** and **📜 Whole page** take a new one from the tab you were on. **▶ Watch it first** plays the replay before you send it.
5. Click **Create bug**. Three attachments are uploaded:
   - the screenshot
   - `browser-log.txt`
   - `session-replay.zip`

   Developers click **Watch replay** on the bug's attachments in the web app.

**The side panel** has five tabs. Open it from the icon → **Side panel**, or right-click → **ServiceDesk4u** → **Open the side panel**.

| Tab | What |
|---|---|
| 📋 Guides | Testing guides: tick each step **Done** or flag an **Issue**; report a bug from an issue |
| 🧪 Runs | Test runs in progress: **Pass / Fail / Blocked / Skip**; report a failed case as a bug |
| 🔁 Retest | Bugs you reported that are Fixed, and feature requests ready for review; **It's fixed** or **Still broken** |
| 🎫 Tickets | Customer tickets assigned to you, with the AI diagnosis and suggested reply |
| 🖥️ IT | Approvals waiting for you, your open IT requests, **Raise an IT request**. Only shown where the service desk is in use |

The numbers on the tabs are what's waiting. The popup also shows a green banner when fixes are waiting for you to retest.

**New requests:**

- To start from text on a page, select it, right-click → **ServiceDesk4u** → **New feature request from "…"** or **New IT request from "…"**.
- To start from scratch, use the popup's **Feature idea** or **IT request** buttons.

The request opens in a tab with the AI ready to help.

## Signing in with Google

People who sign in to ServiceDesk4u with Google have no password to type into the extension. Instead, **Sign in with the ServiceDesk4u website** does this:

1. The extension opens `<web app>/connect-extension?ext=<extension id>&state=<one-time code>`. If you're not signed in to the web app, you sign in there the usual way, Google included.
2. The page asks you to confirm with **Connect**.
3. The page gets a session of the extension's own from `POST /api/v1/auth/extension-session`. It's separate from the web app's session, so each can refresh or sign out without affecting the other.
4. The page hands the session to the extension with `chrome.runtime.sendMessage`.
5. The extension accepts it only under these conditions:
   - it comes from the configured web-app address (and the manifest's `externally_connectable` lets only the ServiceDesk4u site and localhost send it at all)
   - it carries the one-time code the extension made
   - it arrives within 10 minutes

   The tab then closes by itself.

To lock this to your published extension, set `VITE_CHROME_EXTENSION_IDS` in the web app's `.env` (comma-separated ids). If it's empty, any id is accepted, because the extension must have started the flow itself.

## What is recorded, and what leaves the browser

Only on sites where you turned recording on (listed under **Settings → Sites being recorded**):

| Recorded | Never recorded |
|---|---|
| `console.error` / `console.warn`, uncaught errors, unhandled promise rejections (each cut to 600 characters) | Anything typed: the step says *Type in the "Email" field*, without the value. In the replay, inputs are masked |
| Requests (`fetch` and XHR): method, address **without its query string**, status and timing | Request or response bodies, headers, cookies |
| Clicks, choices and navigation, as plain steps: *Click the "Save" button* | Password values (the field is named, nothing more) |
| **Session replay** (rrweb): the page's structure and changes, scrolls and mouse movement, for the last 30–60 seconds | Anything inside an element marked `data-servicedesk4u-block` |

How each part is handled:

- **Storage:** the log is kept in `chrome.storage.session` for 20 minutes per tab.
  - The replay stays inside the page and is thrown away as it ages (two 30-second segments are kept).
  - A capture (screenshot, log, replay) waits in IndexedDB until you send or close the report. Only the last 8 are kept.
- **When anything is sent:** nothing goes to ServiceDesk4u until you click **Create bug**, **Draft with AI** or a send button.
- **Checking it first:**
  - the report page shows the whole log under *See exactly what's in it*
  - **▶ Watch it first** plays the replay
  - each attachment can be unticked
- **Privacy settings:** **Settings → Session replay** turns replays off, or hides all page text in them (for pages showing customer data).
- **What the AI sees:** a smaller copy of the marked-up screenshot, plus a short list of the errors and failed requests. It never sees the replay.

Turning a site off gives its permission back to Chrome. The extension can reach two sites without asking: the production ServiceDesk4u API and Cloudinary, where bug attachments are stored (needed to play replays). Your sign-in is kept in `chrome.storage.local`, one per API address.

## Settings

Open them from the popup (**Settings**) or from `chrome://extensions` → ServiceDesk4u → *Extension options*:

- **Production / Test environment.** These are the same addresses as the VS Code extension:

  | Environment | API | Web app |
  |---|---|---|
  | Production | `https://testmate-api-drd1.onrender.com` | `https://www.servicedesk4u.com` |
  | Test | `http://localhost:4000` | `http://localhost:5173` |

  You sign in to each environment separately, and the popup shows a **TEST** badge for the test one.
- **Sites being recorded**, with **Stop recording** for each.
- **Session replay:** on/off, and *Hide all page text in replays*.
- **Desktop notifications:** on/off. Checked once a minute. Urgent ones (SLA, approvals) stay on screen until dismissed.
- **Screenshots on any site:** see [Known limits](#known-limits).
- **Keyboard shortcut:** **Change it** opens `chrome://extensions/shortcuts`.

## Develop

```bash
cd chrome-extension
npm install
npm run build        # bundles to dist/
npm run watch        # rebuilds on change
npm run typecheck
```

**Load it in Chrome:**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `chrome-extension/dist`.
3. After a rebuild, click the reload icon on the extension's card.

**Debug:**

- **Popup, side panel, report and create pages:** right-click → *Inspect*.
- **Service worker:** on the extension's card, click the *service worker* link.
- **Replay recorder:** it runs in the page's own world, so look in the page's DevTools console.

**Package for the Chrome Web Store:** `npm run package` builds a minified `dist/` and zips it as `servicedesk4u-chrome-<version>.zip`. Bump `version` in `static/manifest.json` and `package.json` first. For the store listing you'll need:

- a 1280×800 screenshot
- the privacy policy URL; add a section on the recording and replay described above
- a reason for each permission:

| Permission | Why |
|---|---|
| `activeTab` | screenshot the page when you ask |
| `scripting` | read the window size; record on the sites you allowed |
| `storage` | sign-in, settings, the 20-minute log |
| `sidePanel` | guides, runs, retests, tickets, IT |
| `alarms` | refresh the badge, check for notifications |
| `contextMenus` | the right-click items |
| `notifications` | desktop notifications |
| `res.cloudinary.com` | download attached replays to play them |
| optional site access | recording, one site at a time; optionally screenshots on any site |
| `externally_connectable` | the ServiceDesk4u website hands over a session (Google sign-in) |

**Icons:** `npm run icons` redraws `static/icons/*.png` from the brand mark (Windows, uses System.Drawing).

## How it fits together

| Path | What |
|---|---|
| `src/background/index.ts` | Service worker: messages, right-click menu, shortcut, alarms |
| `src/background/capture.ts` | Screenshot (visible or whole page) + replay + page details + log → IndexedDB, opens `report.html#<id>`; retakes from the report page |
| `src/background/notify.ts` | Desktop notifications: polls `/notifications`, opens the right page on click and marks it read |
| `src/background/connect.ts` | Sign-in through the website (Google): one-time state, `onMessageExternal` |
| `src/background/logs.ts` | The per-tab log: last 60 console entries, 120 requests, 40 steps, 20 minutes |
| `src/background/sites.ts` | Sites with recording on; registers the content scripts for them |
| `src/content/pageHook.ts` | Runs in the page's own world: console, errors, `fetch`/XHR, SPA navigation, the rrweb replay |
| `src/content/recorder.ts` | Runs in the isolated world: turns clicks into steps, passes the replay config in and the replay out |
| `src/report/` | The report page: markup (`annotate.ts`), attachments and replay zip (`attachments.ts`), adding evidence to a reopened bug (`evidence.ts`), the form (`report.ts`) |
| `src/replay/replay.ts` | `replay.html`: plays a replay from a capture or an attached zip, with what happened alongside |
| `src/create/create.ts` | `create.html`: feature request (AI write-up) and IT request (AI intake and catalog form) |
| `src/sidepanel/` | Side panel shell and tabs: guides (`sidepanel.ts`), `runs.ts`, `retest.ts`, `tickets.ts`, `it.ts` |
| `src/popup/popup.ts` | Report buttons, recording, quick requests, retest banner, assigned work |
| `src/options/options.ts` | Environment, recorded sites, replay, notifications, screenshot access |
| `src/shared/api.ts` | API client. The server rotates refresh tokens, so refreshes are serialised across all extension pages with a Web Lock |
| `src/shared/captureStore.ts` | IndexedDB for captures and drafts |
| `src/shared/zip.ts` | Minimal zip writer and reader (CompressionStream) |

**Server and web-app changes made for v2:**

- `POST /api/v1/auth/extension-session` (`server/modules/auth`), with unit tests in `auth.service.spec.js`
- `client/src/pages/auth/ConnectExtensionPage.tsx` (route `/connect-extension`)
- `client/src/components/bugs/SessionReplayDialog.tsx`: **Watch replay** on bug attachments; uses `rrweb-player`, loaded lazily

**Other endpoints used:**

- **Auth and projects:** `auth/login`, `auth/refresh`, `projects`
- **My work:** `my-work` and `my-work/summary`
- **Notifications:** `notifications` and `notifications/:id/read`
- **Testing guides:** `test-guides`, `test-guides/:id/checks/:checkId`, `test-guides/:id/checks/:checkId/links`
- **Test runs:** `test-runs?pending=true`, `test-run-results`, `PATCH test-run-results/:id`
- **Bugs:**
  - `POST bugs`, `GET bugs/:id`
  - `bugs/:id/attachments` (GET and POST)
  - `POST bugs/:id/comments`, `POST bugs/:id/review`
- **Feature requests:** `GET feature-requests/:id`, `POST feature-requests`, `POST feature-requests/:id/review`
- **AI drafts:** `ai/bug-report-draft`, `ai/feature-request-draft`
- **Tickets:** `GET feedback/:id`, `PATCH feedback/:id`, `ticket-agent/tickets/:id/diagnoses`, `ticket-links`, `ticket-links/similar`
- **Service desk:** `service-desk/counts`, `/catalog`, `/ai/intake`, `/requests`, `/approvals`; `requests/:id/approve`, `requests/:id/reject`

Extension pages reach the API from a `chrome-extension://` origin. Hosts in `host_permissions` aren't subject to CORS, so `CORS_ORIGINS` doesn't need the extension's id.

## Limits, and how they're handled

| Limit | What the extension does |
|---|---|
| Chrome only allows a screenshot right after you click the extension (`activeTab`), so reports from the side panel or a later retake could have none | **Retake** on the report page switches back to the tested tab, captures it and returns. If Chrome still refuses, **Allow screenshots on any site** asks once for that permission; you can turn it off in Settings. You can also use Chrome's share picker, upload an image, or paste one |
| `captureVisibleTab` only captures the visible part, and at most twice a second | **Whole page** scrolls and stitches the shots (550 ms apart). Fixed headers are hidden after the first shot. It stops at 16,000 px tall (noted on the report) and restores your scroll position |
| `chrome.storage.session` holds 10 MB, too little for screenshots and replays | Captures go to IndexedDB instead, and only the last 8 are kept |
| The server takes files up to 10 MB | The replay is zipped (about 10× smaller). If it's still too big, it's cut to its last 30-second segment, and if even that is too big it's left out with a note. A screenshot over the limit is sent as a high-quality JPEG |
| CSS-in-JS apps change styles without touching the DOM | The replay recorder runs in the page's own world, so it sees those style changes |
| A service worker can't keep a live connection | Notifications are polled once a minute. The first check after sign-in only records where to start, so you don't get a burst of old ones. At most 3 are shown at once, with the rest rolled into one |
| Google-only accounts have no password | Sign in through the website (above) |

## Known limits

- **Restricted pages.** Chrome never lets extensions record or screenshot `chrome://` pages, the Chrome Web Store or other extensions' pages.
- **Cross-origin iframes** inside a recorded page show as empty boxes in replays.
- **Replay length.** A replay only covers the last 30–60 seconds, and only from when recording was turned on and the page was reloaded.
- **Google sign-in on custom addresses.** Sign-in through the website only works from addresses listed in the manifest's `externally_connectable`: the production site and localhost. For any other web-app address, add it there and rebuild.
- **Notification delay.** Notifications can arrive up to a minute late.
