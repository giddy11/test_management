# ServiceDesk4u Chrome extension

The browser side of ServiceDesk4u, for testers and anyone else who reports bugs. The [VS Code extension](../vscode-extension/README.md) writes testing guides and investigates bugs from the code. This extension works on the app being tested:

- **Report a bug from the page you're on.** You get a screenshot you can mark up, the browser and window details, and the steps you took. On sites where you've turned recording on, it also attaches the console errors and failed requests from the last 20 minutes. The AI can draft the report, and similar tickets are shown before you file it.
- **Testing guides in the side panel.** Follow a guide next to the app, tick each step **Done** or flag an **Issue**, and report a bug from the issue with the step already filled in. The bug is linked to that step.
- **Your work at a glance.** The toolbar badge counts the open items assigned to you. The popup lists them; guides open in the side panel and everything else opens in the web app.

**Status:** first version (v0.1.0). It isn't on the Chrome Web Store yet.

## Using it

1. Click the ServiceDesk4u icon and sign in with your ServiceDesk4u email and password. Accounts that only use Google sign-in can't sign in here yet, the same as in VS Code.
2. On the app you're testing, click **Turn on** next to *Record on this site?* Chrome asks you to allow access to that one site. Reload the page so errors during page load are caught too.
3. When something breaks, start a report in any of these ways:
   - press **Alt+Shift+B**
   - click the icon → **Report a bug on this page**
   - right-click the page → **Report a bug on this page**

   A report tab opens with the screenshot.
4. Mark up the screenshot: **Box**, **Arrow**, **Pen**, **Text**, and **Hide**, which pixelates anything private. Then fill in the form yourself, or write a sentence under *What went wrong?* and click **Draft with AI**.
5. Click **Create bug**. The screenshot and `browser-log.txt` are uploaded as attachments.

Testing guides: click the icon → **Testing guides**, or right-click → **Open testing guides**, or click a guide under *Assigned to you*.

## What is recorded, and what leaves the browser

Only on sites where you turned recording on (listed under **Settings → Sites being recorded**):

| Recorded | Never recorded |
|---|---|
| `console.error` / `console.warn`, uncaught errors, unhandled promise rejections (each cut to 600 characters) | Anything typed: the step says *Type in the "Email" field*, without the value |
| Requests (`fetch` and XHR): method, address **without its query string**, status and timing | Request or response bodies, headers, cookies |
| Clicks, choices and navigation, as plain steps: *Click the "Save" button* | Password values (the field is named, nothing more) |

- **Storage:** the log is kept in memory (`chrome.storage.session`) for 20 minutes per tab, and is gone when the tab or Chrome closes.
- **When anything is sent:** nothing goes to ServiceDesk4u until you click **Create bug** or **Draft with AI**.
- **Checking it first:** the report page shows the whole log under *See exactly what's in it*, and you can untick the screenshot or the log.
- **What the AI sees:** a smaller copy of the marked-up screenshot, plus a short list of the errors and failed requests.

Turning a site off gives its permission back to Chrome. The only site the extension can reach without asking is the production ServiceDesk4u API. Your sign-in is kept in `chrome.storage.local`, one per API address.

## Settings

Open them from the popup (**Settings**) or from `chrome://extensions` → ServiceDesk4u → *Extension options*:

- **Production / Test environment.** These are the same addresses as the VS Code extension: `https://testmate-api-drd1.onrender.com` and `https://www.servicedesk4u.com` for production, and `http://localhost:4000` and `http://localhost:5173` for test.
  - Switching to a server other than production asks Chrome for access to it.
  - You sign in to each environment separately, and the popup shows a **TEST** badge.
- **Sites being recorded**, with **Stop recording** for each.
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

- **Popup:** right-click the popup → *Inspect*.
- **Side panel and report page:** right-click → *Inspect*.
- **Service worker:** on the extension's card, click the *service worker* link.

**Package for the Chrome Web Store:** `npm run package` builds a minified `dist/` and zips it as `servicedesk4u-chrome-<version>.zip`. Bump `version` in `static/manifest.json` first. For the store listing you'll need:

- a 1280×800 screenshot
- the privacy policy URL; add a section on the recording described above
- a reason for each permission:

| Permission | Why |
|---|---|
| `activeTab` | screenshot the page when you ask |
| `scripting` | read the window size; record on the sites you allowed |
| `storage` | sign-in, settings, the 20-minute log |
| `sidePanel` | testing guides |
| `alarms` | refresh the badge |
| `contextMenus` | the right-click items |
| optional site access | recording, one site at a time |

**Icons:** `npm run icons` redraws `static/icons/*.png` from the brand mark (Windows, uses System.Drawing).

## How it fits together

| Path | What |
|---|---|
| `src/background/index.ts` | Service worker: messages, right-click menu, shortcut, badge alarm |
| `src/background/capture.ts` | Screenshot + page details + log → `chrome.storage.session`, opens `report.html#<id>` |
| `src/background/logs.ts` | The per-tab log: last 60 console entries, 120 requests, 40 steps, 20 minutes |
| `src/background/sites.ts` | Sites with recording on; registers the content scripts for them |
| `src/content/pageHook.ts` | Runs in the page's own world: console, errors, `fetch`/XHR, SPA navigation |
| `src/content/recorder.ts` | Runs in the isolated world: turns clicks and changes into steps, passes everything on |
| `src/report/` | The report page: screenshot markup (`annotate.ts`), the log file (`logText.ts`), the form (`report.ts`) |
| `src/sidepanel/sidepanel.ts` | Testing guides: list, steps, ticks, report from an issue |
| `src/popup/popup.ts` | Report button, recording on/off for this site, assigned work |
| `src/options/options.ts` | Environment and recorded sites |
| `src/shared/api.ts` | API client. The server rotates refresh tokens, so refreshes are serialised across all extension pages with a Web Lock |

Server endpoints used (no server changes were needed):

- `POST /auth/login`, `POST /auth/refresh`
- `GET /projects`
- `GET /my-work/summary`, `GET /my-work`
- `GET /test-guides`, `GET /test-guides/:id`
- `PUT /test-guides/:id/checks/:checkId` and `PUT /test-guides/:id/checks/:checkId/links`
- `GET /ticket-links/similar`
- `POST /ai/bug-report-draft`
- `POST /bugs`, `POST /bugs/:id/attachments`

Extension pages reach the API from a `chrome-extension://` origin. Hosts in `host_permissions` aren't subject to CORS, so `CORS_ORIGINS` doesn't need the extension's id.

## Known limits (v1)

- **Screenshots from the side panel.** Chrome only lets an extension screenshot a page right after you click its icon, use its shortcut or right-click the page. When a report starts from a guide step in the side panel, the report page may have no screenshot. Click **Take a screenshot** (Chrome's share picker), upload an image or paste one, or press Alt+Shift+B on the page.
- **Visible area only.** No full-page screenshots or screen recordings yet.
- **Single-sign-on accounts can't sign in.** Google-only accounts have no password to use here.
- **Test-case runs aren't covered.** Only guides appear in the side panel: *My work* doesn't list test-case runs yet.
