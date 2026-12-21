# Edge Add-ons: what to fill in

Everything for the Partner Center submission at https://partner.microsoft.com/dashboard/microsoftedge/overview,
page by page. The images are in `store/out/edge/` (`node store/render.mjs edge` remakes them after `npm run build`).

## Packages

Upload `servicedesk4u-chrome-0.3.10.zip` (from `npm run package`). It's the same zip the Chrome Web Store takes:
Edge runs Chrome extensions as they are.

## Availability

- **Visibility:** Public
- **Markets:** all markets

## Properties

- **Category:** Developer tools
- **Does your extension access, collect or transmit personal information?** Yes
- **Privacy policy URL:** `https://www.servicedesk4u.com/privacy`
- **Website URL:** `https://www.servicedesk4u.com`
- **Support contact details:** `support@thegrowthplug.com` (the support address the site shows, `SUPPORT_EMAIL` in `client/src/components/legal/operator.tsx`)
- **Mature content:** No

## Store listings (English)

**Description** (plain text, about 2,900 characters):

```text
ServiceDesk4u for Edge brings your testing and support work to the page you're on. Teams need a ServiceDesk4u account (servicedesk4u.com); their customers can report without one.

REPORT BUGS THAT DEVELOPERS CAN ACT ON
• Press Alt+Shift+B, click the icon or right-click the page to report a bug.
• Screenshot the visible part or the whole page, then mark it up: box, arrow, pen, text, or hide anything private.
• On sites where you switch recording on, the report includes the steps you took, console errors, failed requests (with what the server answered) and a replay of everything since you switched recording on, so developers see exactly what happened.
• The AI can draft the report for you, and similar tickets are shown before you file, so you don't create duplicates.

KNOWS THE PAGE YOU'RE ON
• Picks the right project for each site automatically.
• Shows the open bugs already reported on this page before you file a new one.

RECORD A FLOW AS A TEST CASE
• Click through a flow once and get numbered steps with checks (Shift+Alt+click any text to check it's shown).
• Save it to a test suite as a test case. The AI can write it up for you.
• Export the same flow as Cypress or Playwright code. Passwords are never recorded.

FLOW VIDEOS: SHOW HOW IT'S DONE
• Name it, press Start, do the steps, press Stop. Watch it back, then save it to your project.
• Talk people through it: your voice is recorded with the video if you like.
• Everyone on the project can watch it in the Flow Videos tab, so nobody has to guess how a flow works.

EXPLORATORY TESTING SESSIONS
• Set a charter and a timebox, then test freely.
• Jot notes as you go: note, bug, question or idea. Pages, clicks, errors and screenshots are gathered on a timeline for you.
• Record your screen as you go, if you like. The session report plays the video from any moment on the timeline, and you can share it to your project so the team can watch how something is done.
• At the end you get a session report (HTML or Markdown), turn each bug note into a bug in one click, and have the AI draft test cases from the session.

ACCESSIBILITY CHECKS
• Check any page against WCAG 2.2 A and AA plus best practices, using axe-core.
• Failing elements are outlined on a screenshot, with the WCAG criterion and how to fix each problem.
• File them as bugs, one per rule or all together. Problems already reported for that page are flagged.

RETEST FIXES AND RUN TEST CASES
• When a bug you reported is fixed, you're notified. Try it and click "It's fixed" or "Still broken"; sending it back attaches fresh evidence.
• Work through test runs in the side panel: Pass, Fail, Blocked or Skip. A failed case becomes a bug with its steps filled in.
• Or let AI run a case for you: it follows the steps on the page, clicking and typing like a tester, asks you before anything that can't be undone, and says whether the case passed. You watch, and you decide what's saved.

FOR CUSTOMERS: TELL THE APP'S TEAM, NO ACCOUNT NEEDED
• Using an app whose team works with ServiceDesk4u? Report a problem, share an idea or make a complaint straight from the page.
• Give your name, email and phone, say what happened in your own words, and let the AI write it up clearly.
• Problems go with a screenshot you can mark up and the page's error messages, so the team can find them fast. They reply by email, and you can follow your tickets any time.

SUPPORT AND IT, TOO
• Answer customer tickets with the AI's diagnosis and suggested reply.
• Raise IT requests in plain words, and approve or reject requests without leaving the page you're on.
• Turn selected text on any page into a feature request or an IT request.
• Desktop notifications for fixes to retest, SLA warnings and approvals.

PRIVACY
• The extension only sees a site after you click it or switch recording on. Edge asks your permission for one site at a time, or once if you choose to record on every site, and you can switch it off whenever you like.
• What it records stays in your browser until you choose to send it. On sites where you switch recording on, the log keeps what the page sent and got back, which can include what you typed; passwords, tokens and card numbers are hidden. Form inputs are masked in replays, and you can hide all page text from replays.
• Screen and voice recordings happen only when you start one, of what you pick in the browser's own prompt, and are uploaded only when you press Save to project.
• Customer reports are sent only when you press Send, to that app's team.
• Nothing is sold or used for advertising.
Full details: https://www.servicedesk4u.com/privacy
```

**Extension store logo:** `store/out/edge/logo-300.png` (300×300, transparent background)

**Small promotional tile:** `store/out/edge/tile-small.png` (440×280)

**Large promotional tile:** `store/out/edge/tile-marquee.png` (1400×560)

**Screenshots**, in this order (1280×800):

1. `store/out/edge/01-report.png`
2. `store/out/edge/02-side-panel.png`
3. `store/out/edge/03-flow.png`
4. `store/out/edge/04-session.png`
5. `store/out/edge/05-accessibility.png`
6. `store/out/edge/06-run-with-ai.png` (Edge takes up to ten; the Chrome Web Store only five, so leave one out there)

**YouTube video URL:** leave empty.

**Search terms** (optional), one per box:

```text
bug report
test management
session replay
exploratory testing
accessibility checker
test case recorder
service desk
```

The short description shown under the name comes from the manifest:
"Report bugs with a replay, turn flows into tests, run exploratory sessions and accessibility checks, right from the page."

## Submit: notes for certification

The testers can't try anything without an account, so make one for them before you submit. Put it in an
organisation with a project, a few bugs and a test suite, so the side panel isn't empty. Then fill in the
two placeholders below.

```text
The extension is the browser companion to ServiceDesk4u (https://www.servicedesk4u.com), a test management and service desk platform. It needs a ServiceDesk4u account. Please use this test account:

Email: <REVIEWER EMAIL>
Password: <REVIEWER PASSWORD>

How to try it:
1. Click the toolbar icon and sign in with the email and password above.
2. Open any website, for example https://example.com. Click the icon, then "Report a bug on this page": the screenshot opens on the report page, where you can mark it up and file the bug in the "Demo" project.
3. Right-click the page and choose ServiceDesk4u > "Check accessibility of this page" to see the accessibility results.
4. Open the side panel (icon > "Side panel"). The Explore tab starts an exploratory testing session or records a flow as a test case.
5. Recording (steps, console errors and the replay) is optional and per site: in the popup, click "Record on <site>". Edge asks for access to that one site only.

Permissions: activeTab takes the screenshot when you click. Site access is optional and requested only when you turn recording on or run a test case with AI: for one site at a time, or for all sites if you choose "Every site" to record everywhere. "All sites" is also requested if you turn on "Screenshots on any site" in Settings, or let the AI see screenshots when you run a test case with AI. All code, including axe-core, is in the package; the API returns data only. "Run with AI" (side panel > Runs > a test case) gets each next action from the API as data, such as "click element 4" or "type this text into element 2", and carries it out with the extension's own packaged code, on the one tab and site the tester started it on. The debugger permission is used only by the responsive layout check (right-click or popup), to show the page at other widths and screenshot it: it is attached only to the tab the check was started on, and only while the check runs or the tester is viewing the page at one of those widths.
```

Change "Demo" in step 2 to the name of the project you give the account.

## After it's published

- Copy the extension id from Partner Center (it differs from the Chrome Web Store id). On Vercel, add it to the
  web app's `VITE_CHROME_EXTENSION_IDS` next to the Chrome id, comma-separated, and redeploy. Without it, the
  website doesn't sign the Edge extension in by itself, and if the variable holds only the Chrome id, "Sign in
  with the ServiceDesk4u website" fails in Edge with "This link isn't valid". Email and password work either way.
- Later updates: bump `version` in `static/manifest.json` and `package.json`, run `npm run package`, and upload
  the same zip to both stores.
