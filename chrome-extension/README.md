# ServiceDesk4u browser extension (Chrome and Edge)

The browser side of ServiceDesk4u, for testers, support agents, approvers and anyone else who reports problems. The [VS Code extension](../vscode-extension/README.md) writes testing guides and investigates bugs from the code. This extension works on the app itself:

- **Report a bug with a replay of what happened.** You get a screenshot of the visible part or the whole page, which you can mark up. The extension adds the browser details and the steps you took. On sites where recording is on, it also attaches a **session replay** of everything since you turned recording on (the last 30 minutes at most), plus the console errors and failed requests, with what the server answered for the failed ones. The AI can draft the report, and similar tickets are shown before you file it.
- **Retest fixes.** When a bug you reported is marked Fixed, you get a notification and it appears under **Retest**. Open the page, try it, and click **It's fixed**, or click **Still broken** to send it back. Sending it back attaches a new screenshot, log and replay in one go.
- **Run test cases next to the app.** Work through a test run in the side panel: **Pass**, **Fail**, **Blocked** or **Skip**. A failed case becomes a bug with its steps and expected result filled in, linked to the case and the run.
- **Answer customer tickets.** Your assigned tickets, the ticket agent's diagnosis and its suggested customer reply, ready to edit and send. If the diagnosis found a bug, file it in one click, already linked to the ticket.
- **IT requests and approvals.** Describe what you need in plain words: the AI picks the catalog item and fills in its form. Approvers can approve or reject without leaving the page they're on.
- **Ideas from anywhere.** Select text on any page, right-click, and turn it into a feature request (written up by the AI) or an IT request.
- **Desktop notifications.** You get the same notifications as the bell in the web app (a fix to retest, an SLA about to breach, an approval waiting) even with no ServiceDesk4u tab open.
- **Testing guides** in the side panel, as in v1.
- **Customers can report without an account.** People who use a product that's in ServiceDesk4u (not its team) open the extension signed out and see **Tell the app's team**: report a problem on the page (screenshot to mark up, the page's address, browser and errors), an idea or a complaint. They give their name, email and phone once, and the AI can write it up from their own words. It goes to that product's **Feedback** in ServiceDesk4u, marked *via browser extension*, and they follow it in **My tickets** with an emailed code. See [Customers without an account](#customers-without-an-account).

New in v3:

- **It knows the page you're on.** The popup and the side panel pick the project that goes with the site, and show **"🐞 N open bugs on this page"** so you check before filing a duplicate. The report page asks *"Already open on this page: is it one of these?"*
- **Record a flow as a test case.** Click through a flow once. You get numbered steps you can edit, with checks (**Shift+Alt+click** any text to check that it's shown). Save it to a suite as a test case, with the AI writing it up if you like, or copy it as **Cypress** or **Playwright** code.
- **Exploratory testing sessions.** Set a charter and a timebox, then test freely. Jot notes as 📝 note, 🐞 bug, ❓ question or 💡 idea. Pages, clicks, console errors, failed requests and screenshots are gathered for you on a timeline. At the end you get a report (download it as HTML or copy it as Markdown), each bug note can become a bug in one click, and the AI drafts test cases from the session. Tick **Record a video of my screen** (or press **Record the screen** while the session runs) and the report plays the video: click any time in the timeline to watch from there, download it as a WebM file, or **Share to a project**, which puts it on the project's **Flow videos** tab in ServiceDesk4u so the team can watch how something is done.
- **Accessibility check.** Runs axe-core on the page against WCAG 2.2 A/AA plus best practices. The failing elements are outlined on a screenshot, each rule comes with its WCAG criterion and how to fix it, and you file them as bugs, one per rule or all together. Rules already filed for that page are flagged.

New in v4:

- **It picks the project for you, and warns about the wrong one.** On every page that files something, the project is picked by itself: first a project that lists the site (team leads add a project's websites on its page in the web app), then the one you last used on that site, then the project the site's recent bugs were filed in. If you pick a project that lists other websites, a warning says so, and **Create bug**, **File bugs** and **Save test case** ask before going ahead. See [Which project](#which-project).
- **Run a test case with AI.** In the Runs tab, **🤖 Run with AI** has an AI agent carry out the case on the page in front of you, clicking, typing and choosing like a tester, and say whether it passed. You watch it work, it asks before anything that can't be undone, and you decide whether to save its verdict. See [Running a case with AI](#running-a-case-with-ai).

**Status:** v0.3.5. 0.3.4 is published in the Chrome Web Store. 0.3.5 is the next upload, to both stores, and has everything since 0.3.0:
- Microsoft Edge (see [Microsoft Edge](#microsoft-edge)).
- **Run with AI**, which needs the server's `POST /api/v1/ai/browser-test-step` deployed first. It waits up to 3 minutes for each action and shows the wait.
- The session replay from the moment recording was turned on (surviving page loads, reset when the site is turned off), and response bodies in the browser log.
- **Record a flow video** (with your voice, if you like) and screen recording in exploratory sessions. Saving a video to a project needs the server's `/api/v1/flow-videos` and migration `1783870000000-AddFlowVideos`.
- **Customers reporting without an account.** Needs the server's `/api/v1/public/feedback/extension/site` and `/:token/draft`, and migration `1783880000000-AddProjectExtensionReports`.
- Failed requests picked up when a report is made, with no recording set up, and one switch to record on **Every site**.
- **New in 0.3.2:** a tab's log and replay are thrown away when it moves to another site, so one website's activity can't be attached to a report about another; and a shorter Settings page for customers, with a Back button. Also in 0.3.2: signed in on the website, signed in here, with nothing to click (see [Signing in by itself](#signing-in-by-itself)). Needs the web app deployed with `VITE_CHROME_EXTENSION_IDS` set. Signing out also ends the session on the server, not only in the browser; for an extension that sat idle that needs the server's `POST /api/v1/auth/logout` accepting the refresh token alone. 0.3.1 has none of this, so replace it wherever it was uploaded.
- **New in 0.3.3:** a session's video no longer stays pinned over the page (a time clicked further down the timeline plays it small in the corner), and long text stays inside the ticket, run and guide cards.
- **New in 0.3.4:** the browser log also keeps what each request sent, with sensitive fields hidden.
- **0.3.5:** the same code as 0.3.4 under a new version number.

(Versions 0.4.0–0.4.2 were built while this was in progress but never uploaded; the numbering went back to 0.3.1 so the stores get the next number after 0.3.0.)

## Using it

Already signed in on the ServiceDesk4u website? Open or reload it once and the extension is signed in too ([how](#signing-in-by-itself)).

1. Otherwise, click the ServiceDesk4u icon and sign in in one of two ways:
   - with your email and password
   - with **Sign in with the ServiceDesk4u website**, which also works for Google sign-in (see [Signing in with Google](#signing-in-with-google))
2. On the app you're testing, click **Turn on** next to *Record on this site?* Chrome asks you to allow access to that one site. Reload the page once, so the replay and the errors during page load are caught too.
3. When something breaks, start a report in any of these ways:
   - press **Alt+Shift+B**
   - click the icon → **Report a bug on this page**, or **📜** for the whole page
   - right-click → **ServiceDesk4u** → **Report a bug**, or **Report a bug (whole page screenshot)**
4. Mark up the screenshot with **Box**, **Arrow**, **Pen**, **Text** or **Hide** (Hide pixelates anything private). **📷 Retake** and **📜 Whole page** take a new one from the tab you were on. **▶ Watch it first** plays the replay before you send it.
   **✨ Draft with AI** turns it into a visual bug report: the AI gets the screenshot, where you marked it (as positions on the page, not the hidden areas), the page's address and viewport size, and the browser log. It fills in the title (the issue), expected and actual, **Evidence** (what the screenshot and the log show) and **Suggested investigation** (where a developer could start: the layout or CSS properties that would explain it, the breakpoint near this viewport width, a related failed request). The suggestions only cite what the evidence shows: one that names a file, a CSS class or id, or a component you didn't show or write is dropped. Evidence and Suggested investigation go into the bug's description, with the page and the viewport.
   **Agent prompt** (below Suggested investigation) builds a ready prompt for a developer's coding agent from the form and the capture: pick what the agent should do (fix this responsive layout issue, investigate this CSS conflict, fix this broken interaction, fix this console error, investigate this failed request, a performance problem, write a regression test), then **🤖 Copy agent prompt** or **Open in VS Code**. The prompt has the objective, the evidence (the page, the viewport, the failed request with its redacted bodies, the console errors and stack, the steps), expected and actual behaviour, and testing requirements. Nothing is sent anywhere.
5. Click **Create bug**. Three attachments are uploaded:
   - the screenshot
   - `browser-log.txt`
   - `session-replay.zip`

   Developers click **Watch replay** on the bug's attachments in the web app.

**The side panel** has six tabs. Open it from the icon → **Side panel**, or right-click → **ServiceDesk4u** → **Open the side panel**. A strip at the top follows the tab you're on: the project for that site (picked for you, see [Which project](#which-project); change it there, and it's remembered for the site) and the open bugs reported on that page.

| Tab | What |
|---|---|
| 📋 Guides | Testing guides: tick each step **Done** or flag an **Issue**; report a bug from an issue |
| 🧪 Runs | Test runs in progress: **Pass / Fail / Blocked / Skip**, or **🤖 Run with AI**; report a failed case as a bug |
| 🔁 Retest | Bugs you reported that are Fixed, and feature requests ready for review; **It's fixed** or **Still broken** |
| 🎫 Tickets | Customer tickets assigned to you, with the AI diagnosis and suggested reply |
| 🖥️ IT | Approvals waiting for you, your open IT requests, **Raise an IT request**. Only shown where the service desk is in use |
| 🧭 Explore | **Record a flow video** (name it → record → save to a project), exploratory sessions, **Record a test**, the accessibility check, and your recent ones of each |

The numbers on the tabs are what's waiting. The popup also shows a green banner when fixes are waiting for you to retest.

**Record a flow as a test case:**

1. On a site with recording on, go to **Explore** → **Record a flow on this page**. The popup's **Record flow** button opens the same place. If recording is off for the site, it offers to turn it on. The toolbar icon shows **REC** on that tab.
2. Do the steps. Text you type is recorded (it's the test data), but passwords never are: the exported tests read them from `PASSWORD` in the environment. To add a check, **Shift+Alt+click** text on the page, or type it into **+ Check**. A page that loads straight after a click is added as an address check.
3. Click **Stop and turn into a test**. `flow.html` opens:
   - **Steps:** reword them, change the typed values, reorder, delete, add checks
   - **📋 Test case:** pick a project and suite, optionally **✨ Write it up with AI**, then **Save test case**
   - **Cypress / Playwright:** **Copy**, or download a `.cy.ts` / `.spec.ts` file. Locators prefer a `data-testid`, then role and name, then a CSS selector that doesn't depend on position. A selector based on position is flagged with a `TODO` comment.

**Exploratory session:** **Explore** → write a charter (*Explore <area> with <resources> to discover <information>*), pick a timebox and **▶ Start session**. Add notes as you go (**Enter** adds). Everything in that browser window goes on the timeline. When the timebox runs out you get a desktop notification, but the session keeps going until you click **■ End session**. Closing the window also ends it, and nothing is lost. `session.html` then shows the timeline with filters, **Report as bug…** on each bug note, **✨ Draft test cases with AI**, **⬇ Download report (HTML)** and **Copy as Markdown**.

**Accessibility check:** start it from the popup (**♿ Accessibility**), right-click → **ServiceDesk4u** → **Check accessibility of this page**, or the Explore tab. `a11y.html` opens with:

- a score and a count of problems by impact
- the screenshot, with the selected rule's elements outlined and numbered
- **Show on page** for each element
- **File N bugs**. Critical and serious rules are ticked to start with. Each bug gets the failing elements, how to fix them, the outlined screenshot and the raw results as JSON.

Severity follows axe's impact: critical → Critical/High, serious → Major/Medium, moderate → Minor/Low, minor → Trivial/Low.

### Which project

The extension picks the project for the page you're on, in this order (`src/shared/siteProject.ts`):

1. **A project that lists the site.** Team leads list a project's websites, and its git repositories for the VS Code extension, on the project's page in the web app: `app.example.com`, `*.example.com` for every subdomain, `localhost:3000`. A site without a port matches any port.
2. **The project you last used on that site** (picked in the strip, or filed in).
3. **The project the site's bugs were filed in** over the last 180 days, if one clearly leads.

1 and 3 come from `GET /api/v1/projects/match`, which gets only the site's host, never the path. The answer is kept for 10 minutes. Hover over the picker to see why a project was picked.

When the chosen project lists its websites and the page isn't one of them, a warning shows under the picker, and **Create bug**, **File bugs** (accessibility) and **Save test case** (flows and sessions) ask *"File it in … anyway?"* first. **Run with AI** won't start on such a page at all, and the server refuses it too. Feature and IT requests aren't checked: an idea can come from any website.

### Running a case with AI

1. Open the app you're testing in the tab, at the page where the case starts (sign in first: the AI never types passwords).
2. In the side panel's **Runs** tab, open the run and the case, and click **🤖 Run with AI**.
3. Optionally add notes, such as test data to use. Leave **📸 Let the AI see screenshots** ticked unless you'd rather it didn't: the AI does better with them. The first time, the browser asks for access to the site (or to all sites, for screenshots).
4. Click **▶ Start**. A badge on the page says the AI is testing it. The side panel lists each action as it happens, and **■ Stop** ends the run at any point.
5. At the end the AI says **Passed**, **Failed** or **Blocked**, with what actually happened. Check it, then **Save as failed** (or whichever is right). A failed or blocked result gets the AI's account as its actual result, noted as found with AI. Nothing is saved until you click.

Each turn, the side panel reads the page (its text and a numbered list of the buttons, links and fields on screen), takes a screenshot if allowed, and sends them with the case to `POST /api/v1/ai/browser-test-step`. The server reads the case's steps and expected result itself, asks the organisation's AI model for one action, and returns it. The side panel carries it out with a page script, waits for the page to settle and goes again.

The limits are kept by the extension, not left to the AI:

- **One tab.** The run pauses while another tab is in front, and ends if the tab is closed.
- **One site.** The AI can only go to addresses on the site it started on, and the run ends if the tab leaves it.
- **No secrets.** Password, card and one-time-code fields are listed without their values, and the AI can't type into them.
- **You approve risky clicks.** Before a click on anything like *Delete*, *Pay*, *Send* or *Publish*, or any action the AI itself says can't be undone, you're asked **Allow it** or **Stop the run**.
- **At most 25 actions** a run, and at most 300 a quarter of an hour per person on the server. Closing the side panel stops the run.

It uses the AI feature **Run test cases with AI** in the web app's AI settings, which charges AI tokens for each action. Pick a model that can see images; one that can't works from the page text alone (the result says so).

Each action is one quick choice, so the server asks the model to keep its thinking low (Gemini 3 and later thinks hard by default, which can take minutes on a page with a screenshot). The server gives the model 75 seconds, and the SDK tries once more if that runs out. The side panel waits up to 3 minutes and shows how long it has been waiting. If a model is still too slow, pick a faster one for this feature under **Settings → AI → Model for each feature**.

**New requests:**

- To start from text on a page, select it, right-click → **ServiceDesk4u** → **New feature request from "…"** or **New IT request from "…"**.
- To start from scratch, use the popup's **Feature idea** or **IT request** buttons.

The request opens in a tab with the AI ready to help.

## Customers without an account

For people who use a product that's in ServiceDesk4u but aren't on its team. Signed out, the popup and the side panel open on **Tell the app's team** (team members press **On the team? Sign in**, and the extension remembers that choice).

1. **Which product.** The product's team switches on **Let customers report from the ServiceDesk4u browser extension** under the project's **Feedback → Public ticket form** in the web app. Then the extension finds the product from the site the customer is on, when exactly one such product lists that site on its project page (only the host is sent, and local addresses like `localhost` are never matched). Otherwise the customer pastes the product's feedback link (`…/feedback/<code>`) once, and it's remembered for that site.
2. **What and who.** *Something's broken*, *An idea or request* or *A complaint*; in their own words; name, email and phone (with the country code). These three are kept in this browser for next time.
3. **✨ Write it up with AI** turns their words (and, for a problem, the screenshot and the page's errors) into a summary and details, with up to 3 questions. It runs on the product's organisation's AI key, sees nothing of the team's other tickets, and is limited to 15 drafts an hour per address.
4. **Send** files it through the product's public ticket form: summary, details, the marked-up screenshot, and a *Technical details* block (page address, browser, errors) unless they untick it. It's marked *via browser extension* in the project's Feedback, and they get the usual confirmation email.

The replay isn't sent with a customer report, and the team tabs (Guides, Runs, Retest, Tickets, IT, Explore) need an account. Where a product's team hasn't switched it on, a pasted link still sends the report, without AI help.

## Signing in by itself

When someone signed in on the website opens or reloads it, the page asks the extension whether it wants a session (`lib/extensionBridge.ts` in the web app, `background/connect.ts` here):

- It says yes when it's signed out, or holds a session the website gave for a different account. It then gets a session of its own, as in the next section, and the website says so in a short message.
- **Sign out** in the extension ends its session on the server and is remembered: the website doesn't sign it back in until the person signs in there themselves.
- Signing out of the website signs out an extension that was signed in this way, and ends that session on the server. One signed in by password or by the button stays.
- Only extension ids listed in `VITE_CHROME_EXTENSION_IDS` are asked. Empty means this is off.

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

To lock this to your published extension, set `VITE_CHROME_EXTENSION_IDS` for the web app (its environment variables on Vercel, or `.env` locally; comma-separated ids), then redeploy. The Chrome Web Store and Edge Add-ons give the extension different ids, so list both. The id is the 32 letters shown on `chrome://extensions` or `edge://extensions` with Developer mode on. If it's empty, this button accepts any id, because the extension must have started the flow itself.

## What is recorded, and what leaves the browser

Only on sites where you turned recording on (listed under **Settings → Sites being recorded**):

| Recorded | Never recorded |
|---|---|
| `console.error` / `console.warn`, uncaught errors, unhandled promise rejections (each cut to 600 characters) | Typing, as you type it: the step says *Type in the "Email" field*, without the value. In the replay, inputs are masked |
| Requests (`fetch` and XHR): method, address **without its query string**, status and timing | Headers, cookies |
| **A short copy of what the page sent** (up to 3,000 characters; each long value cut to 200), so what was typed into a form is here once the page sends it. JSON, form fields and text; files and binary data are only named with their size. Hidden: passwords, tokens, API keys, one-time codes, card, bank-account and identity numbers (by field name, and card numbers by their shape). Follows the same setting as responses | Anything sent to a sign-in, sign-up, password, token or verification address |
| **A short copy of the response** (up to 3,000 characters for a failed request, 1,500 for a successful one), as the Response tab in the browser's inspector shows it. Text types only (JSON, XML, plain text, form data). Values of fields named like a password, token, API key, cookie or card number are replaced with `[hidden]`, and so is anything that looks like a JWT or a bearer token. Set under **Settings → Request and response copies in the browser log**: **every request** (the default), failed requests only, or none. Customers without an account don't see that setting and get the default. Successful answers from sign-in, token and session addresses are always left out | Response bodies that aren't text, and any beyond the limits above |
| Clicks, choices and navigation, as plain steps: *Click the "Save" button* | Password values (the field is named, nothing more) |
| **Session replay** (rrweb): the page's structure and changes, scrolls and mouse movement, since recording was turned on, for the last 30 minutes at most. It carries over page loads | Anything inside an element marked `data-servicedesk4u-block` |

How each part is handled:

- **Storage:** the log is kept in `chrome.storage.session` for 20 minutes per tab.
  - The replay is kept in the extension's IndexedDB for the last 30 minutes at most (40 MB per tab). It's wiped when you turn recording off for the site, close the tab or restart the browser.
  - A capture (screenshot, log, replay) waits in IndexedDB until you send or close the report. Only the last 8 are kept.
- **When anything is sent:** nothing goes to ServiceDesk4u until you click **Create bug**, **Draft with AI** or a send button.
- **Customers without an account:** finding the product sends the site's host only. **Send** sends their name, email, phone, what they wrote and, if left ticked, the screenshot and the page's address, browser and errors, to that product's team. **Write it up with AI** sends what they wrote, a smaller screenshot, the page's address and the errors, never their contact details.
- **Checking it first:**
  - the report page shows the whole log under *See exactly what's in it*
  - **▶ Watch it first** plays the replay
  - each attachment can be unticked
- **Privacy settings:** **Settings → Session replay** turns replays off, or hides all page text in them (for pages showing customer data).
- **What the AI sees:** a smaller copy of the marked-up screenshot, plus a short list of the errors and failed requests. It never sees the replay.
- **Recording a flow** (only while you record one, on that tab) also records what you type, because a test needs its data. Password and card fields are never recorded. **✨ Write it up with AI** sends the step texts, which include those typed values: check them on the Steps list first.
- **Exploratory sessions** keep their timeline and screenshots on this computer (the newest 20 sessions; screenshots as JPEG). Drafting test cases sends the charter, your notes, the page titles and paths, and the step texts. It doesn't send screenshots, errors or requests.
- **Screen recordings** are made only when you press **Start recording** on the *Record a flow video* card (saved with **Save to project**), or tick "Record a video of my screen" / press "Record the screen" in a session (shared with **Share to a project** on its report), and only of what you pick in the browser's own "Choose what to share" dialog. A flow video is recorded by its own ServiceDesk4u tab (`recorder.html`), which opens next to your app when you press Start, so it keeps recording when the side panel is closed; closing that tab stops it. A flow video includes your voice when **Record my voice** is ticked and the tab's sound when **Include the tab's sound** is ticked and you share a tab's audio; session recordings are silent. The microphone is turned off when the recording stops (the browser shows that it's sharing for as long as it lasts). The video is saved in this browser as it's recorded (about 7 MB a minute, 7.5 with your voice; the newest 3 recordings are kept) and is sent nowhere until you press **Save to project** or **Share to a project** (up to 100 MB, about 13 minutes), which uploads it to ServiceDesk4u for everyone on that project. No extra extension permission is needed: the browser asks what to share each time, and for the microphone once.
- **Accessibility checks** run axe-core inside the page. Nothing leaves the browser until you file a bug.
- **Running a case with AI** sends, for each action: the page's address and title, its visible text and a list of its buttons, links and fields with their current values (passwords and similar fields are left out), a screenshot of the visible part if you allowed screenshots, your notes, and what the AI has done so far. They go to ServiceDesk4u and the AI provider your organisation has set up, and aren't stored by ServiceDesk4u.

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
- **Keyboard shortcut:** **Change it** opens `chrome://extensions/shortcuts` (`edge://extensions/shortcuts` in Edge).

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

**Load it in Edge:** the same, from `edge://extensions` (**Developer mode** is a switch on the left).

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
| `sidePanel` | guides, runs, retests, tickets, IT, exploratory sessions and flow recording |
| `alarms` | refresh the badge, check for notifications |
| `contextMenus` | the right-click items |
| `notifications` | desktop notifications |
| `res.cloudinary.com` | download attached replays to play them |
| optional site access | recording, one site at a time or every site at once; optionally screenshots on any site |
| `externally_connectable` | the ServiceDesk4u website hands over a session (Google sign-in) |

**Store images:** `node store/render.mjs` (after `npm run build`) writes the six 1280×800 screenshots (the Chrome Web Store takes five, so leave one out there; Edge takes all six) and the 440×280 and 1400×560 promo tiles to `store/out/` for the Chrome Web Store, and the same set saying "Edge", plus the 300×300 extension logo, to `store/out/edge/` for Edge Add-ons (`node store/render.mjs edge` makes just that set). The screenshots and tiles are 24-bit PNGs with no alpha channel, as the Chrome Web Store asks; the logo has a transparent background. They show the real pages from `dist/`, run in headless Chrome, with `store/shim.js` standing in for the `chrome.*` APIs and the ServiceDesk4u API. The sample data is for a made-up app, `store/app.html`, and nothing is sent anywhere. The accessibility results are a real axe run on that app. `node store/render.mjs --serve` serves the scenes at `http://127.0.0.1:4599/store/frame.html?scene=report` so you can adjust them.

**Icons:** `npm run icons` redraws `static/icons/*.png` from the brand mark (Windows, uses System.Drawing).

## Microsoft Edge

Edge runs Chrome extensions, so the same `dist/` and the same zip go to Edge Add-ons. The side panel, the shortcuts and the optional site access all work as they do in Chrome. The extension checks which browser it runs in (`src/shared/browser.ts`). In Edge its messages say "Edge", **Change it** opens `edge://extensions/shortcuts`, and Edge Add-ons pages are treated like the Chrome Web Store, as pages it can't record.

To publish it:

1. Register for the Microsoft Edge program in [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview). It's free.
2. **Create new extension** and upload `servicedesk4u-chrome-<version>.zip` from `npm run package`.
3. **Availability:** public, all markets.
4. **Properties:** the category (Developer tools), the privacy policy URL `https://www.servicedesk4u.com/privacy`, and the website.
5. **Store listing:** the description (the Chrome one works), the logo `store/out/edge/logo-300.png`, and the screenshots and promo tiles from `store/out/edge/`.
6. **Submit.** In *Notes for certification*, give the testers a test account, because nothing works until they sign in.
7. Once it's published, add the Edge id to `VITE_CHROME_EXTENSION_IDS` next to the Chrome one and redeploy the web app. If the variable is set and the Edge id isn't in it, signing in with Google through the website fails in Edge.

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
| `src/sidepanel/` | Side panel shell and tabs: guides (`sidepanel.ts`), `runs.ts`, `retest.ts`, `tickets.ts`, `it.ts`, `explore.ts` |
| `src/sidepanel/aiRun.ts`, `agentPage.ts` | **Run with AI**: the loop, its limits and its panel (`aiRun.ts`); the page scripts that read the page and carry out an action (`agentPage.ts`, run with `chrome.scripting`, so each function is self-contained) |
| `src/background/a11y.ts` | Accessibility check: screenshot, injects `axe.min.js` (from `axe-core`, MPL-2.0), runs it, measures each failing element → IndexedDB, opens `a11y.html#<id>` |
| `src/background/flow.ts` | The flow being recorded (`chrome.storage.session`), turning recorder actions into steps, saving it to IndexedDB and opening `flow.html#<id>` |
| `src/background/explore.ts` | The running session (`chrome.storage.local`, so it survives a restart): notes, timeline, screenshots (IndexedDB), the timebox alarm |
| `src/a11y/a11y.ts` | `a11y.html`: results, outlines, filing bugs |
| `src/flow/` | `flow.html`: editing steps, saving a test case (`flow.ts`); Cypress and Playwright code (`exporters.ts`) |
| `src/session/session.ts` | `session.html`: timeline, report bug notes, AI test cases, HTML and Markdown export |
| `src/shared/siteProject.ts`, `pageAware.ts` | Picking the project for each site, and the "open bugs on this page" box |
| `src/shared/projectPlaces.ts` | Does a page belong to a project's websites; the warning and the "file it anyway?" question |
| `src/shared/testCases.ts` | The test case form and project → suite picker that flows and sessions share |
| `src/popup/popup.ts` | Report buttons, recording, quick requests, retest banner, assigned work |
| `src/options/options.ts` | Environment, recorded sites, replay, notifications, screenshot access |
| `src/shared/api.ts` | API client. The server rotates refresh tokens, so refreshes are serialised across all extension pages with a Web Lock |
| `src/shared/captureStore.ts` | IndexedDB for captures, drafts and (v3) accessibility checks, flows, sessions and session screenshots |
| `src/shared/zip.ts` | Minimal zip writer and reader (CompressionStream) |

**Server and web-app changes made for v2:**

- `POST /api/v1/auth/extension-session` (`server/modules/auth`), with unit tests in `auth.service.spec.js`
- `client/src/pages/auth/ConnectExtensionPage.tsx` (route `/connect-extension`)
- `client/src/lib/extensionBridge.ts` and `client/src/components/ExtensionAutoConnect.tsx` (signing in by itself)
- `client/src/components/bugs/SessionReplayDialog.tsx`: **Watch replay** on bug attachments; uses `rrweb-player`, loaded lazily

**Server changes made for v3:**

- `GET /api/v1/bugs?searchBy=page&search=<host/path>`: open bugs whose environment or description holds that page address. `%` and `_` are matched literally (`server/modules/bug`).
- `POST /api/v1/ai/test-case-draft`, AI feature `test_case_draft`: one case from a recorded flow, or up to 8 from a session (`server/modules/ai/domain/testCaseDraft.ts`), with tests in `server/modules/ai/tests/testCaseDraft.spec.ts`. The feature shows in the web app's AI settings as *Test cases from the browser (Chrome)*.

**Server and web-app changes made for v4:**

- Projects list where they live: `sites` and `repositories` on `PATCH /api/v1/projects/:id` and in project responses, normalised by `server/modules/project/domain/projectPlaces.ts` (migration `1783850000000-AddProjectSitesAndRepositories`). Team leads edit them on the project page (`client/src/components/projects/ProjectPlacesField.tsx`).
- `GET /api/v1/projects/match?site=<host>` (or `?repository=<git remote>`): the project a site or repository belongs to, from the listed ones, then from where the site's bugs were filed. Tests in `server/modules/project/tests/projectPlaces.spec.ts`.

- `POST /api/v1/ai/browser-test-step`, AI feature `browser_test_agent`: the next action for a test case, from the page outline, an optional screenshot and the actions so far (`server/modules/ai/domain/browserTestAgent.ts`, `services/browserTestAgent.service.ts`). The case is read on the server, and the caller must be able to use AI in its project. Rate limit 300 per 15 minutes per person. Tests in `server/modules/ai/tests/browserTestAgent.spec.ts`.
- `POST /api/v1/ai/browser-test-step` refuses a page that isn't on one of the project's websites, when it lists them.
- `client/src/types/ai.types.ts`: the feature shows in the web app's AI settings as *Run test cases with AI (Chrome, Edge)*.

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
- **AI drafts:** `ai/bug-report-draft`, `ai/feature-request-draft`, `ai/test-case-draft`
- **Customers without an account (no token):** `GET public/feedback/extension/site?site=<host>`, `GET public/feedback/:token`, `POST public/feedback/:token/draft`, `POST public/feedback/:token`
- **Test cases:** `GET test-suites?projectId`, `POST test-cases`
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
| A bug description holds 3,000 characters; environment 255 | Accessibility bugs list up to 8 elements per rule, then 3, then cut. One bug for many rules shows fewer elements per rule until it fits. The full results go in `a11y-results.json` |
| axe can report hundreds of elements for one rule | 25 per rule are kept (the total is shown), and only those on screen are outlined |
| Elements in iframes or shadow DOM can't be outlined or shown | They're listed with their path (`frame → element`), without **Show on page** |
| The side panel can't take screenshots or inject scripts on its own (`activeTab` comes from the icon, the shortcut or the right-click menu) | The check from the side panel works on sites with recording on, and says so otherwise. Session screenshots ask for **capture any page** when you start; without it the session runs with no screenshots |
| A test case takes at least one step and an expected result; the AI takes 120 steps × 300 characters and 8,000 characters of notes | Flows stop at 150 steps. The AI gets the first 120 steps of a flow, or an even spread of a session's steps. Session notes drop page lines first, then get trimmed. The form checks before saving |
| A busy session could fill storage | Up to 300 notes and 600 other events (the dropped count is shown), 80 screenshots per session, the newest 20 sessions and 400 screenshots overall |
| Typing in the same field fires many events | One step per field. Typing in it again replaces the step; **Enter** writes the text down before the key |
| Generated ids (`:r1:`, long hex) change between builds | The recorder skips them for selectors and prefers test ids, `name`, `aria-label` and `href` |
| A page can have thousands of elements, and the AI's request takes at most 40,000 characters of page | **Run with AI** lists the first 300 visible elements (marking the ones you'd scroll to), then the visible text, within 30,000 characters. Each action's screenshot is a JPEG of at most 1280 px wide, made smaller until it fits |

## Known limits

- **Restricted pages.** The browser never lets extensions record or screenshot its own pages (`chrome://`, `edge://`), the extension stores (the Chrome Web Store, Edge Add-ons) or other extensions' pages.
- **Cross-origin iframes** inside a recorded page show as empty boxes in replays.
- **Replay length.** A replay covers the page from when recording was turned on, up to the last 30 minutes and 40 MB per tab; past that the oldest two-minute stretch is dropped first. It carries over page loads and ends when you turn the site off (turning it on again starts a fresh one), close the tab or restart the browser. A report page that is too large for the 10 MB upload limit gets the newest part that fits, and says so. A page that was already open when recording was turned on is recorded from then, not from when it loaded.
- **Google sign-in on custom addresses.** Sign-in through the website only works from addresses listed in the manifest's `externally_connectable`: the production site and localhost. For any other web-app address, add it there and rebuild.
- **Notification delay.** Notifications can arrive up to a minute late.
- **Automated accessibility checks** catch about a third of problems. Keyboard and screen-reader testing are still needed.
- **Flows across sites.** A flow is recorded only on sites with recording on. Steps on another site (a payment page, say) aren't captured.
- **Sessions and page titles.** Without the "capture any page" permission, the browser hides the address and title of tabs on sites without recording on, so those pages don't appear on the timeline.
- **"Open bugs on this page"** matches the page address the extension writes into a bug's environment. Bugs filed elsewhere without it aren't found.
- **Run with AI** works with what's in the page's own document. It can't reach into iframes or closed shadow DOM, drag things, draw, upload files or handle the browser's own dialogs (`alert`, file pickers, sign-in pop-ups). Its clicks and typing are synthetic events, which a few sites ignore. When it gets stuck it should say **Blocked**: check what it did before trusting a verdict.
