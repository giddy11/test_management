// store/shim.js — lets the extension's real pages (dist/*.html) run in an
// ordinary tab for the Chrome Web Store and Edge Add-ons screenshots. serve.mjs injects it before the
// page's own script. It stands in for the chrome.* APIs the pages use, answers
// the ServiceDesk4u API with sample data (fetch is never sent anywhere), seeds
// IndexedDB with a capture, a flow, a session and an accessibility check, and
// then does what a person would (draw a box, click "Draft with AI").
// ?scene=ai (frame.html): the side panel opens a test run and clicks "Run with
// AI"; a scripted stand-in for the AI fills in the form in the app frame next
// to it (chrome.scripting runs there) and fails the case on the error toast.
(() => {
  const API = "https://testmate-api-drd1.onrender.com";
  const PAGE = "https://app.novatech.example/contacts";
  const P1 = "8d0f3c1e-1b7a-4c41-9a51-6f2b9d3e7a01";
  const P2 = "8d0f3c1e-1b7a-4c41-9a51-6f2b9d3e7a02";
  const S1 = "5a1c9e20-7d3b-4f8e-8c2a-1e9b7d4c6a01";
  const S2 = "5a1c9e20-7d3b-4f8e-8c2a-1e9b7d4c6a02";
  const page = location.pathname.split("/").pop();
  const now = Date.now();
  const min = 60_000;
  // render.mjs makes the Edge images by giving the page an Edge user agent.
  const BROWSER = /\bEdg\//.test(navigator.userAgent) ? "Edge" : "Chrome";

  // ── Sample data ─────────────────────────────────────────────────────────────
  const projects = [
    { id: P1, name: "NovaTech Portal", sites: ["app.novatech.example", "staging.novatech.example"] },
    { id: P2, name: "NovaTech Mobile", sites: ["m.novatech.example"] },
  ];
  const suites = [
    { id: S1, name: "Contacts", caseCount: 24 },
    { id: S2, name: "Sign-in and accounts", caseCount: 18 },
  ];
  const openBugs = [
    { id: "b-214", referenceCode: "BUG-214", projectId: P1, title: "Contact list doesn't refresh after a CSV import", status: "Open", severity: "Minor", createdAt: new Date(now - 3 * 86400_000).toISOString() },
    { id: "b-221", referenceCode: "BUG-221", projectId: P1, title: "Phone field accepts letters", status: "In Progress", severity: "Trivial", createdAt: new Date(now - 86400_000).toISOString() },
    { id: "b-226", referenceCode: "BUG-226", projectId: P1, title: "Accessibility: Images must have alternative text", status: "Open", severity: "Major", createdAt: new Date(now - 5 * 3600_000).toISOString() },
  ];
  const bugDraft = {
    title: "Saving a new contact fails with error 500 when the email has a subdomain",
    description:
      "Saving the New contact form shows \"Couldn't save contact\" and nothing is saved. POST /api/contacts returns 500 and the console logs a TypeError from the email validator. It happens with emails like chidi.okafor@kestrel.example but not with plain domains.",
    stepsToReproduce: ["Open Contacts", "Fill in the New contact form with the email chidi.okafor@kestrel.example", "Click \"Save contact\""],
    expectedBehavior: "The contact is saved and appears at the top of the list.",
    actualBehavior: "A \"Couldn't save contact (Error 500)\" message appears and the contact isn't saved.",
    environment: `${BROWSER} 131 · Windows 11 · 1280×800 · app.novatech.example/contacts`,
    severity: "Major",
    priority: "High",
    severityReason: "Blocks adding contacts for a common kind of email address.",
    evidenceSuggestion: "",
    followUpQuestions: [],
    needsConfirmation: [],
    imagesIgnored: false,
    creditsCharged: 1,
  };
  const R1 = "3e7b1d90-2c4a-4b8f-9d1e-7a5c3b2e1f01";
  const TC1 = "9b2e4c71-5d3a-4e8f-a1b2-c3d4e5f60a01";
  const SCENE = (() => {
    try {
      return new URLSearchParams(parent.location.search).get("scene");
    } catch {
      return null;
    }
  })();
  const runs = [{ id: R1, name: "Release 2.14 regression", projectId: P1, status: "in_progress", createdByName: "Ngozi Eze", testers: [], createdAt: new Date(now - 2 * 3600_000).toISOString() }];
  const result = (id, testCaseId, caseTitle, caseSteps, caseExpectedResult, status = null, casePriority = "High") =>
    ({ id, runId: R1, testCaseId, caseTitle, caseDescription: null, casePriority, caseSteps, caseExpectedResult, status, actualResult: null, notes: null });
  const runResults = [
    result("rr1", TC1, "Add a new contact with a company", ["Open Contacts", 'Type "Chidi Okafor" in Full name', 'Type "chidi.okafor@kestrel.example" in Email', 'Choose "Kestrel Logistics" in Company', "Click Save contact"], "The contact is saved and shown first in the list."),
    result("rr2", "tc2", "Search finds contacts by company", ['Type "Kestrel" in the search box'], "Only contacts at Kestrel Logistics are listed.", null, "Medium"),
    result("rr3", "tc3", "Sign in with a work email", ["Open the sign-in page", "Sign in as a tester"], "The dashboard opens.", "pass"),
  ];
  // The AI, scripted: one action per call, worked out from the page outline
  // the side panel sends (so the refs are the real ones), then a verdict.
  const aiStep = (body) => {
    const outline = body.page?.outline ?? "";
    const ref = (name) => Number(outline.match(new RegExp(String.raw`^\[(\d+)\] \S+ "${name}"`, "m"))?.[1] ?? 0);
    const base = { thought: "", caseStep: 0, action: "finish", ref: 0, text: "", key: "", direction: "", url: "", irreversible: false, verdict: "", actual: "", summary: "" };
    const plan = [
      { thought: "The Contacts page is open. Step 2: the Full name field.", caseStep: 2, action: "type", ref: ref("Full name"), text: "Chidi Okafor" },
      { thought: "Step 3: the email address.", caseStep: 3, action: "type", ref: ref("Email"), text: "chidi.okafor@kestrel.example" },
      { thought: "Step 4: Kestrel Logistics in the Company dropdown.", caseStep: 4, action: "select", ref: ref("Company"), text: "Kestrel Logistics" },
      { thought: "Step 5: save the contact.", caseStep: 5, action: "click", ref: ref("Save contact") },
    ];
    const n = body.history?.length ?? 0;
    if (n < plan.length) return { ...base, ...plan[n] };
    return /Couldn't save contact/.test(outline)
      ? { ...base, thought: "An error message is on screen and the contact isn't in the list.", caseStep: 5, verdict: "fail", summary: "The form was filled in as the case says, but saving failed.", actual: "Clicking Save contact shows \"Couldn't save contact: Something went wrong. Please try again. (Error 500)\" and the email field is marked in red. The contact isn't added to the list." }
      : { ...base, thought: "The contact was saved.", caseStep: 5, verdict: "pass", summary: "Every step worked and the contact was saved." };
  };
  const sessionCases = {
    cases: [
      { title: "Save a contact whose email has a subdomain", description: "Regression check for the error 500 found in the session.", steps: ["Open Contacts", "Fill in New contact with the email name@team.company.example", "Click Save contact"], expectedResult: "The contact is saved and shown first in the list.", priority: "High", tags: ["contacts", "regression"], basedOn: "BUG note at 6:12" },
      { title: "Import contacts from CSV refreshes the list", description: "", steps: ["Open Contacts", "Import a CSV with 3 new contacts", "Look at the list without reloading"], expectedResult: "The 3 contacts appear in the list straight away.", priority: "Medium", tags: ["contacts", "import"], basedOn: "QUESTION note at 11:40" },
      { title: "Search finds contacts by company", description: "", steps: ["Type \"Kestrel\" in the search box"], expectedResult: "Only contacts at Kestrel Logistics are listed.", priority: "Medium", tags: ["search"], basedOn: "Steps 14–16" },
    ],
    followUpQuestions: [],
    creditsCharged: 1,
  };

  // ── chrome.* stand-in ──────────────────────────────────────────────────────
  let seeded;
  const ready = new Promise((r) => (seeded = r));
  const listeners = [];
  const areas = {
    local: {
      [`tokens:${API}`]: { accessToken: "sample", refreshToken: "sample" },
      [`email:${API}`]: "ada.obi@novatech.example",
      "sidepanel:tab": SCENE === "ai" ? "runs" : "explore",
      "sidepanel:project": P1,
      "testCases:suite": S1,
    },
    session: {},
    sync: {},
  };
  const area = (name) => ({
    async get(keys) {
      await ready;
      const store = areas[name];
      if (keys == null) return { ...store };
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      const out = {};
      for (const k of list) if (k in store) out[k] = structuredClone(store[k]);
        else if (keys && typeof keys === "object" && !Array.isArray(keys)) out[k] = keys[k];
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: areas[name][k], newValue: v };
        areas[name][k] = structuredClone(v);
      }
      listeners.forEach((fn) => fn(changes, name));
    },
    async remove(keys) {
      const changes = {};
      for (const k of [].concat(keys)) {
        changes[k] = { oldValue: areas[name][k] };
        delete areas[name][k];
      }
      listeners.forEach((fn) => fn(changes, name));
    },
  });
  const event = () => ({ addListener() {}, removeListener() {} });
  const tab = { id: 7, windowId: 1, index: 0, active: true, status: "complete", url: PAGE, title: "Contacts · NovaTech Portal" };
  window.chrome = {
    storage: { local: area("local"), session: area("session"), sync: area("sync"), onChanged: { addListener: (fn) => listeners.push(fn), removeListener() {} } },
    runtime: {
      id: "servicedesk4u-store",
      getManifest: () => ({ version: "0.3.0", name: "ServiceDesk4u" }),
      getURL: (p) => `/dist/${p}`,
      sendMessage: async () => ({ ok: true, shot: false }),
      onMessage: event(),
      openOptionsPage() {},
      lastError: undefined,
    },
    tabs: {
      query: async () => [tab],
      get: async () => tab,
      getCurrent: async () => ({ ...tab, id: 99 }),
      create: async () => tab,
      update: async () => tab,
      remove: async () => undefined,
      sendMessage: async () => undefined,
      onActivated: event(),
      onUpdated: event(),
      onRemoved: event(),
    },
    windows: { getCurrent: async () => ({ id: 1 }), get: async () => ({ id: 1, state: "normal" }) },
    permissions: { request: async () => true, contains: async () => true, onAdded: event(), onRemoved: event() },
    // Runs the function in the sample app when it's in the frame next to this
    // one (frame.html), as chrome.scripting would in the tab.
    scripting: {
      async executeScript({ func, args = [] }) {
        let app;
        try {
          app = [...parent.document.querySelectorAll("iframe")].find((f) => f.src.includes("/store/app.html"))?.contentWindow;
        } catch {
          /* not in frame.html */
        }
        if (!app || !func) return [];
        const result = await app.eval(`(${func.toString()})`)(...args);
        return [{ frameId: 0, result: result === undefined ? undefined : JSON.parse(JSON.stringify(result)) }];
      },
    },
    sidePanel: { open: async () => undefined },
  };

  // ── The API, answered here ─────────────────────────────────────────────────
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== new URL(API).origin) return realFetch(input, init);
    const method = (init.method || "GET").toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const ok = (data) => new Response(JSON.stringify({ success: true, message: "OK", data, errors: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    const slow = (ms) => new Promise((r) => setTimeout(r, ms));
    if (path === "/projects") return ok(projects);
    // The project is picked from the site it lists, not a remembered choice.
    if (path === "/projects/match") {
      const hit = projects.find((p) => p.sites.includes(url.searchParams.get("site")));
      return ok({ projectId: hit?.id ?? null, source: hit ? "listed" : null });
    }
    if (path === "/test-suites") return ok(suites);
    if (path === "/bugs" && url.searchParams.get("searchBy") === "page") return ok(openBugs);
    if (path === "/ticket-links/similar")
      return ok([{ type: "bug", id: "b-198", projectId: P1, referenceCode: "BUG-198", title: "Contact form shows error 500 on save", status: "Fixed", score: 0.81, occurrenceCount: 2 }]);
    if (path === "/ai/bug-report-draft" && method === "POST") return slow(300).then(() => ok(bugDraft));
    if (path === "/ai/test-case-draft" && method === "POST") return slow(300).then(() => ok(sessionCases));
    if (path === "/my-work/summary")
      return ok({
        assigned: [{ kind: "ticket", open: 3, waiting: 0, done: 0 }],
        reported: [{ kind: "bug", open: 4, waiting: 2, done: 9 }],
      });
    if (path === "/service-desk/counts") return new Response("{}", { status: 404 });
    if (path === "/test-runs") return ok(runs);
    if (path === "/test-run-results") return ok(runResults);
    if (path.startsWith("/test-run-results/") && method === "PATCH") return ok({ ...runResults.find((r) => path.endsWith(r.id)), ...JSON.parse(init.body || "{}") });
    if (path === "/ai/browser-test-step" && method === "POST")
      return slow(900).then(() => ok({ step: aiStep(JSON.parse(init.body || "{}")), provider: "anthropic", model: "claude-sonnet-5-5", creditsCharged: 3, imagesIgnored: false }));
    return ok([]);
  };

  // ── IndexedDB, as captureStore.ts lays it out ─────────────────────────────
  const req = (r) => new Promise((res, rej) => ((r.onsuccess = () => res(r.result)), (r.onerror = () => rej(r.error))));
  function openDb() {
    const r = indexedDB.open("servicedesk4u", 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const name of ["captures", "scans", "flows", "sessions", "shots"]) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: "id" }).createIndex("createdAt", "createdAt");
      if (!d.objectStoreNames.contains("drafts")) d.createObjectStore("drafts", { keyPath: "id" });
    };
    return req(r);
  }
  async function put(db, store, items) {
    const tx = db.transaction(store, "readwrite");
    for (const it of items) tx.objectStore(store).put(it);
    await new Promise((res, rej) => ((tx.oncomplete = res), (tx.onerror = () => rej(tx.error))));
  }
  const dataUrl = async (src) => {
    const blob = await (await realFetch(src)).blob();
    return new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.readAsDataURL(blob);
    });
  };

  async function seed() {
    const db = await openDb();
    const [plain, failed] = await Promise.all([dataUrl("/store/out/raw/app.png"), dataUrl("/store/out/raw/app-error.png")]);
    const t0 = now - 14 * min;
    await put(db, "captures", [
      {
        id: "cap1",
        createdAt: now,
        tabId: 7,
        url: PAGE,
        title: "Contacts · NovaTech Portal",
        screenshot: failed,
        screenshotError: null,
        browser: `${BROWSER} 131 · Windows 11`,
        page: { viewport: { width: 1280, height: 800 }, screen: { width: 1920, height: 1080 }, devicePixelRatio: 1, language: "en-GB" },
        log: {
          console: [{ t: now - 4000, level: "exception", message: "TypeError: Cannot read properties of undefined (reading 'split') at validateEmail (contacts.js:212)", url: PAGE }],
          network: [
            { t: now - 9000, method: "GET", url: "https://app.novatech.example/api/contacts", status: 200, ms: 182 },
            { t: now - 4100, method: "POST", url: "https://app.novatech.example/api/contacts", status: 500, ms: 431 },
          ],
          steps: [
            { t: now - 30000, text: "Open /contacts", url: PAGE },
            { t: now - 22000, text: 'Type in the "Full name" field', url: PAGE },
            { t: now - 15000, text: 'Type in the "Email" field', url: PAGE },
            { t: now - 5000, text: 'Click the "Save contact" button', url: PAGE },
          ],
        },
        recording: true,
        guide: null,
        selectionText: null,
        run: null,
        evidenceFor: null,
        fullPage: false,
        replay: "[]",
        replayInfo: { events: 846, seconds: 54 },
      },
    ]);
    await put(db, "shots", [
      { id: "shot1", createdAt: t0 + 6 * min, sessionId: "sess1", url: PAGE, dataUrl: failed },
      { id: "shot2", createdAt: t0 + 2 * min, sessionId: "sess1", url: PAGE, dataUrl: plain },
    ]);
    const ev = (m, kind, text, extra = {}) => ({ id: `e${m}${kind}`, t: t0 + m * min, kind, text, url: PAGE, ...extra });
    const session = {
      id: "sess1",
      createdAt: t0,
      endedAt: t0 + 26 * min,
      charter: "Explore adding and importing contacts with unusual data to discover how errors are handled",
      timeboxMin: 30,
      projectId: P1,
      windowId: 1,
      autoShots: true,
      shotCount: 9,
      dropped: 0,
      browser: `${BROWSER} 131 · Windows 11`,
      events: [
        ev(0, "start", "Explore adding and importing contacts"),
        ev(0.2, "page", "Contacts · NovaTech Portal"),
        ev(2, "shot", "Screenshot", { shotId: "shot2" }),
        ev(3.5, "step", 'Type in the "Full name" field'),
        ev(4, "note", "Accents and apostrophes in names save fine (Lucía, O'Neil)."),
        ev(5.8, "step", 'Click the "Save contact" button'),
        ev(5.9, "request", "POST https://app.novatech.example/api/contacts → 500"),
        ev(5.9, "error", "TypeError: Cannot read properties of undefined (reading 'split')"),
        ev(6.2, "bug", "Saving fails with error 500 when the email has a subdomain (chidi.okafor@kestrel.example). Plain domains work.", { shotId: "shot1" }),
        ev(11.7, "question", "After a CSV import the list doesn't refresh until I reload. Is that expected?"),
        ev(15, "idea", "Warn about a duplicate email before saving, not after."),
        ev(18, "bug", "Phone field accepts letters and saves them."),
        ev(26, "end", "Session ended"),
      ],
    };
    const running = { ...session, id: "sess-live", createdAt: now - 18 * min - 25_000, endedAt: null, events: session.events.slice(0, 11).map((e) => ({ ...e, t: e.t - t0 + now - 18 * min })) };
    areas.local["explore:active"] = running;
    await put(db, "sessions", [session]);

    const step = (i, kind, text, target, value, extra = {}) => ({ id: `a${i}`, t: now - (20 - i) * 4000, kind, text, target, value, url: PAGE, ...extra });
    const T = (o) => ({ stable: true, tag: "input", ...o });
    await put(db, "flows", [
      {
        id: "flow1",
        createdAt: now - 3 * min,
        endedAt: now - 2 * min,
        tabId: 7,
        startUrl: PAGE,
        title: "Add a new contact",
        actions: [
          step(0, "navigate", `Open ${PAGE}`, null, PAGE),
          step(1, "click", 'Click the "New contact" button', T({ css: '[data-testid="new-contact"]', testIdAttr: "data-testid", testId: "new-contact", tag: "button", role: "button", name: "New contact" })),
          step(2, "fill", 'Type "Chidi Okafor" in the "Full name" field', T({ css: 'input[name="fullName"]', role: "textbox", label: "Full name" }), "Chidi Okafor"),
          step(3, "fill", 'Type "chidi@kestrel.example" in the "Email" field', T({ css: "#email", role: "textbox", label: "Email" }), "chidi@kestrel.example"),
          step(4, "select", 'Choose "Kestrel Logistics" in "Company"', T({ css: 'select[name="company"]', tag: "select", role: "combobox", label: "Company" }), "Kestrel Logistics"),
          step(5, "click", 'Click the "Save contact" button', T({ css: "form > button", stable: false, tag: "button", role: "button", name: "Save contact" })),
          step(6, "expectText", 'Check the page shows "Contact saved"', null, "Contact saved"),
          step(7, "expectUrl", "Check the address is /contacts", null, "/contacts"),
        ],
      },
    ]);

    const axe = await (await realFetch("/store/out/raw/axe.json")).json();
    await put(db, "scans", [{ id: "scan1", createdAt: now, tabId: 7, url: PAGE, title: "Contacts · NovaTech Portal", browser: `${BROWSER} 131 · Windows 11`, screenshot: plain, ...axe }]);
    db.close();
  }
  seed().then(seeded, (e) => {
    console.error("seed failed", e);
    seeded();
  });

  // ── Doing what a person would ──────────────────────────────────────────────
  const wait = async (find, ms = 8000) => {
    for (let t = 0; t < ms; t += 100) {
      const el = find();
      if (el) return el;
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  };
  const byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text));
  const pointer = (el, type, x, y) => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX: r.left + x * r.width, clientY: r.top + y * r.height, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  };
  const scenes = {
    async "report.html"() {
      const canvas = await wait(() => document.querySelector("#shot canvas"));
      if (canvas) {
        canvas.setPointerCapture = () => {};
        // A box round the error, drawn as a person would.
        pointer(canvas, "pointerdown", 0.7, 0.86);
        pointer(canvas, "pointermove", 0.85, 0.93);
        pointer(canvas, "pointermove", 0.995, 0.985);
        pointer(canvas, "pointerup", 0.995, 0.985);
      }
      const rough = await wait(() => document.querySelector('textarea[placeholder^="In your own words"]'));
      if (rough) {
        rough.value = "Saving a new contact fails with error 500";
        rough.dispatchEvent(new Event("input", { bubbles: true }));
      }
      (await wait(() => byText("button", "Draft with AI")))?.click();
    },
    async "flow.html"() {
      // Name the test case (the form starts as "<page title>: "), then show the code.
      const title = await wait(() => document.querySelector('#right input[type="text"][maxlength="200"]'));
      if (title) {
        title.value = "Add a new contact with a company";
        title.dispatchEvent(new Event("input", { bubbles: true }));
      }
      (await wait(() => byText(".tabs button", "Playwright")))?.click();
    },
    async "a11y.html"() {
      (await wait(() => byText(".rule strong", "color contrast")))?.closest(".rule")?.click();
    },
    async "session.html"() {
      const go = await wait(() => {
        const b = byText("button", "Draft test cases");
        return b && !b.disabled && document.querySelector("#right select:not([disabled]) + *, #right select") ? b : null;
      });
      await new Promise((r) => setTimeout(r, 600)); // suites loaded
      go?.click();
    },
  };
  // The ai scene's side panel: open the run, then Run with AI on its first case.
  scenes["sidepanel.html"] = async () => {
    if (SCENE !== "ai") return;
    (await wait(() => byText(".guide-row", runs[0].name)))?.click();
    (await wait(() => byText("button", "Run with AI")))?.click();
    await new Promise((r) => setTimeout(r, 300)); // the panel looks up the tab
    (await wait(() => byText("button", "Start")))?.click();
    // Keep the AI's card in view, and show what it did once it's done.
    // (Not scrollIntoView: that would scroll frame.html too.)
    const card = await wait(() => byText(".card.soft strong", "The AI is running")?.closest(".card"));
    const toCard = () => {
      if (!card) return;
      let box = card.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      box ??= document.scrollingElement;
      // frame.html's window runs 48 px past the bottom of the 800-px image.
      box.scrollTop += card.getBoundingClientRect().bottom - Math.min(box.getBoundingClientRect?.().bottom ?? innerHeight, innerHeight) + 48 + 8;
    };
    const follow = setInterval(toCard, 200);
    await wait(() => byText(".card.soft strong", "The AI says"), 30000);
    clearInterval(follow);
    const log = document.querySelector(".card.soft details");
    if (log) log.open = true;
    toCard();
  };
  if (scenes[page]) addEventListener("load", () => void scenes[page]());
})();
