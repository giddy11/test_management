// Feature requests for the "Dev Inspect" debugging extension — taken from the
// browser-debugging feature brainstorm (ChatGPT share, 8 Dec 2026). Imported with
// scripts/importFeatureRequests.js. `priority` follows the brainstorm's phase
// table (P0 → 1-5, P1 → 6-10, P2 → 11-13); everything else is left unprioritised.
const CATEGORY = "Browser Extension";
const SOURCE = "\n\nSource: Dev Inspect browser-extension feature brainstorm (8 Dec 2026).";

const f = (module, title, body, priority = null) => ({
  category: CATEGORY,
  module,
  title,
  description: body.trim() + SOURCE,
  priority,
});

const SMART = "Smart debugging";
const VISUAL = "Visual debugging";
const BEHAVIOUR = "Frontend & application behaviour";
const AI = "AI-powered development";
const PERF = "Performance & quality";
const EXTRA = "Extra ideas";
const CORE = "Core platform";

module.exports = [
  f(CORE, "Dev Inspect foundation: browser extension + VS Code companion", `
A developer's debugging command centre: bring Console, Network, Elements, Application, VS Code, Postman and the AI coding assistant into one workflow instead of jumping between them.

Chosen architecture: a Chrome extension that talks to a VS Code extension (or local companion service), so browser debugging and source-code fixing happen together.

Problems it is designed around:
• Works locally but breaks in production.
• API returns 400/401/403/404/500 and you must work out why.
• A button does nothing when clicked.
• Page differs from the Figma design; breaks on mobile but not desktop.
• Request succeeds but the UI doesn't update.
• Fixing one bug introduces another.
• Console error with no obvious source file.
• 30 minutes spent reproducing a reported bug.
• Visual problem but unknown responsible CSS rule.

Proposed sections: Overview (errors, warnings, health), Bug Tracker, Network, Inspector (DOM/CSS), Responsive, Performance, AI Assistant, Prompt Studio, Test Runner, History.

Technical approach:
• Chrome Manifest V3, React + TypeScript, Tailwind CSS.
• Chrome Extension APIs; content scripts for DOM inspection.
• chrome.debugger / DevTools APIs for network monitoring; DevTools custom panels where possible.
• IndexedDB storage; configurable AI provider.
• VS Code extension or local companion service for source integration; source maps for traceability.

Guardrails:
• Redact sensitive headers, cookies, tokens and personal data by default.
• Developers control what is sent to AI providers.
• Never collect passwords or auth credentials.
• Keep monitoring lightweight so the extension doesn't slow the app.
• Chrome DevTools already has AI assistance, profiling and a recorder — don't recreate them; connect the workflow into one coherent experience.

Product promise: "Don't just inspect your bugs. Understand them, fix them and verify the solution."
`),

  // ── A. Smart debugging ────────────────────────────────────────────────────
  f(SMART, "AI Error Detective", `
Monitor browser errors and explain them in plain English. (High priority — P0: console error monitoring + AI error explanation.)

What it should do:
• Capture JavaScript console errors.
• Identify the file and line responsible.
• Explain what caused the error and the likely root cause.
• Suggest possible fixes.
• Generate a prompt the developer can send to their coding agent.
• Group similar errors.

Example — "Cannot read properties of undefined (reading 'map')":
• Problem: .map() is called on a variable that is currently undefined.
• Likely cause: the API response hasn't arrived, or the expected property doesn't exist.
• Where to investigate: the component receiving the API response.
• Suggested fix: check the data structure and handle the loading state.
• Agent prompt: auto-generated with the error, stack trace and relevant context.
`, 1),

  f(SMART, "Network Request Intelligence", `
A smarter Network inspector for apps that make hundreds of API requests. (P0 — solves everyday API problems.)

Features:
• Capture all API requests; group them by endpoint.
• Identify failed requests and requests that fail repeatedly.
• Show request/response payloads and request duration; highlight slow requests.
• Identify duplicate API calls.
• Compare successful and failed requests.
• Generate a cURL command.
• Replay a request with editable parameters.
• Explain why a request might have failed.

Request Journey — e.g. user clicks Login:
1. Login button clicked.
2. Validation executed.
3. API request initiated.
4. Server returned 401.
5. Frontend received the response.
6. Error message displayed.
Shows the whole story instead of inspecting individual events separately.
`, 2),

  f(SMART, "API Response Comparison", `
Compare two API responses — e.g. an endpoint that worked yesterday but fails after a backend update. (P1 — helps frontend/backend teams working independently.)

Example (previous vs current):
• userId: 123 → 123
• fullName: Gideon → Gideon
• email: present → missing
• role: Admin → User

Highlight:
• Added properties.
• Removed properties.
• Changed data types.
• Null values.
• Unexpected response structures.
`, 6),

  f(SMART, "API Contract Validator", `
Let developers define or import the expected API response structure and compare actual responses against it.

Detect:
• Missing required fields.
• Incorrect data types (e.g. frontend expects userId as a number, backend returns a string — flag it).
• Unexpected null values.
• Incorrect status codes.
• Response structure changes.
`),

  // ── B. Visual debugging ───────────────────────────────────────────────────
  f(VISUAL, "Click-to-Debug Element Inspector", `
Click any element on a page and get an intelligent debugging report — not just HTML and CSS, an actual explanation. (High priority.)

For the selected element show:
• HTML structure; parent and child relationships.
• Applied CSS, computed styles, inherited styles, CSS specificity.
• Event listeners (where accessible).
• Dimensions and position; responsive visibility.
• Potential accessibility problems.

"Explain this element" — AI explanation plus a suggested fix, e.g.:
"This button is not visible because its parent container has overflow: hidden and a fixed height. The button itself has a valid display property, but its parent is clipping it."
`),

  f(VISUAL, "CSS Conflict Detector", `
Explain why the CSS you wrote isn't taking effect because another style overrides it. (P1 — solves visual debugging problems.)

Identify:
• Overridden CSS rules.
• Conflicting selectors and specificity conflicts.
• Unused styles affecting the selected element.
• Inherited properties causing unexpected behaviour.
• Layout constraints causing overflow.

Example: you set .sidebar { width: 280px; } but .layout .sidebar { width: 350px; } overrides it — the extension should explain why your original rule loses.
`, 5),

  f(VISUAL, "Visual Bug Reporter", `
Click "Report Visual Bug" to turn something wrong on screen into a structured bug report. (P0 — screenshot bug reporter; also useful for QA teams and client-reported bugs.)

The extension should:
• Capture the current webpage.
• Let the developer highlight the affected area and add annotations/comments.
• Capture viewport dimensions and the current URL.
• Collect relevant console errors and network failures.
• Generate a structured bug report.

Example report:
• Issue: Dashboard sidebar overlaps the main content.
• Page: /dashboard/analytics
• Viewport: 1366 × 768
• Expected: Sidebar stays fixed without covering the content.
• Actual: Main content starts underneath the sidebar.
• Evidence: Screenshot with highlighted area.
• Suggested investigation: sidebar width, main content margin, responsive breakpoints.
`, 4),

  f(VISUAL, "Responsive Design Detective", `
Inspect the app at different viewport sizes automatically instead of manually resizing the browser. (P1 — improves UI testing.)

Detect:
• Horizontal scrolling.
• Elements overflowing their containers.
• Unexpected text wrapping.
• Buttons becoming inaccessible.
• Overlapping elements.
• Broken navigation menus.
• Components disappearing unexpectedly.

Output: a report of which viewport sizes have problems.
`, 8),

  // ── C. Frontend & application behaviour ───────────────────────────────────
  f(BEHAVIOUR, "User Interaction Recorder", `
Record what a user does on a page and the browser events behind it, then replay the flow to reproduce bugs. (P1 — makes bugs reproducible.)

Example: open dashboard → Customers → open a record → Edit → change email → Save → nothing happens.

It should answer:
• Was the button actually clicked?
• Was an event listener triggered?
• Was a request sent? Did it fail?
• Did the application state change?
• Did the UI update?

Replay recorded user flows to help reproduce bugs.
`, 7),

  f(BEHAVIOUR, "Frontend State Inspector", `
For when the API works but the frontend shows the wrong data. (P2 — deeper framework debugging.)

Help developers understand:
• Component state changes and props passed between components.
• State updates after API calls.
• Unexpected undefined values.
• Repeated component renders.
• Components rendering with stale data.

For React apps, integrate with React DevTools or supported framework debugging hooks. Clearly distinguish what can be inspected generically from what requires framework integration.
`, 10),

  f(BEHAVIOUR, "Duplicate Request Detector", `
Spot the same endpoint being called several times when opening one page.

Identify:
• Repeated GET requests.
• Duplicate POST submissions.
• Requests triggered by unnecessary re-renders.
• Repeated requests when navigating between tabs.
• Multiple requests fetching identical data.

Show the frequency, timing and possible source of each duplicate call.
`),

  f(BEHAVIOUR, "Loading State and UI Feedback Inspector", `
Catch screens where developers forgot to handle an application state — especially dashboards, admin platforms and apps with many API integrations.

For every API-driven screen, check:
• Loading — is a loader displayed?
• Success — is the returned data displayed?
• Empty — is there a useful empty state?
• Error — is an error message displayed?
• Timeout — does the user get feedback?
• Offline — does the app handle disconnection?
`),

  // ── D. AI-powered development ─────────────────────────────────────────────
  f(AI, "One-Click AI Debugging (Investigate with AI)", `
Gather the debugging context first, then ask AI — instead of asking it to fix a problem with too little information. (Potential differentiator.)

On "Investigate with AI", collect:
• Console errors and relevant stack traces.
• Failed network requests with request/response payloads.
• Current URL and browser viewport.
• Selected DOM element and relevant CSS.
• Recorded user interactions, if available.

Send to the configured AI provider; it should return:
• What is happening?
• Why is it happening?
• Which files should be investigated?
• What is the recommended solution?
• What are the possible side effects?
• How should the fix be tested?
`),

  f(AI, "Agent Prompt Generator (Prompt Studio)", `
A major feature, not a small utility: generate agent-ready prompts tailored to the debugging situation. (P0 — connects debugging to coding agents.)

Prompt types:
• Fix this console error.
• Investigate this failed API request.
• Fix this responsive layout issue.
• Investigate this CSS conflict.
• Fix this broken user interaction.
• Investigate this performance problem.
• Write a regression test for this bug.
• Review whether an existing fix introduced another issue.

Each prompt includes the available evidence, expected behaviour, actual behaviour and testing requirements. Copy it, or send it to a supported coding agent.
`, 3),

  f(AI, "AI Fix Verification", `
Prove that an AI-applied fix actually works. (P1 — closes the debugging loop.)

Flow:
1. Capture the original bug.
2. Generate a debugging prompt.
3. Apply the fix through the coding agent.
4. Reload the application.
5. Repeat the original interaction.
6. Check whether the error still occurs.
7. Compare before-and-after results.

Report:
• Original issue reproduced?
• Original error resolved?
• New errors introduced?
• API behaviour changed?
• UI behaviour improved?
• Regression tests passed?

Never claim a bug is fixed simply because the console error disappeared.
`, 9),

  f(AI, "Code-to-Browser Traceability", `
Click a broken button in Chrome and trace it back to source — especially valuable alongside the VS Code companion.

Connect: Browser element → Event handler → Component → Source file → API request

Where source maps and framework integrations permit it. Saves considerable time in large applications.
`),

  // ── E. Performance & quality ──────────────────────────────────────────────
  f(PERF, "Performance Bottleneck Detector", `
Give actionable explanations, not just performance numbers.

Identify:
• Slow API requests.
• Long JavaScript execution.
• Large network resources and heavy assets.
• Unnecessary re-renders.
• Layout shifts.
• Slow page interactions.
• Potential memory leaks.
`),

  f(PERF, "Memory Leak Watcher", `
Monitor memory usage during a recorded user journey. (P2 — advanced performance debugging.)

Look for:
• Consistent memory growth.
• Detached DOM nodes.
• Unreleased event listeners.
• Objects retained unexpectedly.
• Components that fail to clean up resources.

Let developers compare memory snapshots before and after repeating an interaction.
`, 11),

  f(PERF, "Accessibility Inspector", `
Check:
• Missing accessible names.
• Images without alternative text.
• Form fields without labels.
• Keyboard navigation problems.
• Poor colour contrast.
• Incorrect heading hierarchy.
• Inaccessible interactive elements.

Give each finding a severity level and a suggested correction.
`),

  f(PERF, "Security and Privacy Inspector", `
Help developers spot frontend security and privacy concerns:
• Mixed-content requests.
• Insecure cookie configurations.
• Missing security headers.
• Sensitive information exposed in frontend responses.
• Unexpected third-party requests.
• Potentially exposed credentials or tokens.

Mask sensitive values by default and avoid collecting or transmitting authentication information unnecessarily.
`),

  // ── Extra ideas ───────────────────────────────────────────────────────────
  f(EXTRA, "Bug Timeline", `
Record every important event on a timeline so developers can see what happened immediately before an error — clicks, API calls and state changes where supported.
`),

  f(EXTRA, "API Mocking Studio", `
Simulate API behaviour without changing the backend:
• Successful responses.
• Failed requests.
• Empty responses.
• Slow APIs.
• Different response payloads.
`),

  f(EXTRA, "Before and After UI Comparison", `
Compare screenshots taken before and after a code change. Highlight changed areas, layout shifts and unexpected visual differences.
`),

  f(EXTRA, "Storage Inspector", `
Inspect localStorage, sessionStorage, IndexedDB and cookies. Help identify stale data, unexpected values and storage-related bugs.
`),

  f(EXTRA, "Project Debugging Dashboard", `
Long-term developer insights per project. (P2 — project analytics.)

Track:
• The most common errors.
• Endpoints with frequent failures.
• Recurring bugs.
• Issues that have not been resolved.
`, 12),

  f(EXTRA, "Debugging Notebook", `
Save observations, screenshots, API responses, error explanations and notes against a particular page or bug.
`),

  f(EXTRA, "Cross-Browser Difference Detector", `
Identify differences across supported browsers in rendering, CSS behaviour, JavaScript errors and application functionality. (P2 — more comprehensive QA.)
`, 13),

  // ── What makes it stand out ───────────────────────────────────────────────
  f(CORE, "Debugging Context Engine", `
Strongest recommendation: don't just collect errors — understand how they relate.

Example sequence:
1. A button was clicked.
2. An API request was triggered.
3. The API returned an error.
4. The frontend failed to update.
5. The user saw an empty screen.

Instead of five unrelated events, connect them into one investigation.
`),

  f(CORE, "Bug lifecycle: Reproduce → Investigate → Fix → Verify → Close", `
Every bug gets a lifecycle:
• Reproduce — capture the exact interaction that causes the problem.
• Investigate — collect browser evidence and analyse the root cause.
• Generate fix — create a detailed prompt for the developer's coding agent.
• Verify — repeat the original interaction and compare results.
• Close — save the evidence; mark the bug resolved only after verification.

Many AI tools suggest code changes; few reliably connect the original browser failure to evidence that the fix resolved it. This is the key differentiator (Automated Bug Verification).
`),

  f(CORE, "Developer Memory (past debugging sessions)", `
Remember previous debugging sessions for each project and surface them when the same problem returns, e.g.:

"You encountered this same API error three times previously. The previous investigation identified an incorrect response mapping."

Especially useful on large applications.
`),
];
