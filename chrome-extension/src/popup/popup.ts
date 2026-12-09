// src/popup/popup.ts
// The toolbar popup: report a bug on this page (visible part or the whole
// page), turn recording and replay on for this site, start a feature or IT
// request, open the side panel, fixes waiting for a retest, and the work
// assigned to you.
import { errorText, getClient, onAuthChanged, signOut, storedEmail } from "../shared/api";
import { $, clear, h, openTab } from "../shared/dom";
import { duration } from "../shared/duration";
import { PENDING_SITE_KEY, send, type SiteStatus } from "../shared/messages";
import { pageAware } from "../shared/pageAware";
import { openInspector } from "../shared/openInspector";
import { openSettings } from "../shared/openSettings";
import { recordEverySiteButton } from "../shared/recordEverywhere";
import { EVERY_SITE, cleanLayoutWidths, endpoints, getSettings } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { getSavedGuestTickets, guestMode, openGuestTicketsPanel, setGuestMode } from "../shared/guest";
import { productBox } from "../shared/guestProduct";
import type { WorkItem } from "../shared/types";
import { KIND_ICON, KIND_LABEL, SHOW_TAB_KEY, openSidePanel, workItemPath } from "../shared/work";

const main = $("#main");
$("#settings").addEventListener("click", () => void openSettings());

void render();
onAuthChanged(() => void render());

async function render(): Promise<void> {
  const { environment, apiUrl, appUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;

  const client = await getClient();
  if (!client) {
    // Signed out: a customer of one of the products (no account), or a team
    // member who chose to sign in here before.
    if ((await guestMode()) === "customer") return renderGuest();
    clear(
      main,
      await signInForm(() => void send({ type: "badge:refresh" })),
      h("p", { class: "muted small" }, "Not on the team? ", h("a", { onclick: async () => (await setGuestMode("customer"), void render()) }, "Report without an account"))
    );
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const email = await storedEmail(apiUrl);

  const site = h("div", { class: "card soft" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Checking this page…"));
  const work = h("section", { class: "stack" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your work…"));

  const capturable = Boolean(tab?.url && /^https?:/i.test(tab.url));
  const doCapture = async (button: HTMLButtonElement, fullPage: boolean) => {
    const label = button.textContent;
    report.disabled = whole.disabled = true;
    button.textContent = fullPage ? "Scrolling…" : "Capturing…";
    const reply = await send({ type: "capture", tabId: tab?.id, fullPage });
    if (reply.ok) window.close();
    else {
      report.disabled = whole.disabled = false;
      button.textContent = label;
      site.prepend(h("div", { class: "notice bad" }, reply.error));
    }
  };
  const report: HTMLButtonElement = h(
    "button",
    { class: "primary grow report", disabled: !capturable, title: capturable ? "Screenshot this page and write the bug" : "Open the page you're testing first", onclick: () => void doCapture(report, false) },
    "🐞 Report a bug on this page"
  );
  const whole: HTMLButtonElement = h("button", { class: "report-alt", disabled: !capturable, title: "Screenshot the whole page, top to bottom", onclick: () => void doCapture(whole, true) }, "📜");
  const create = (kind: "feature" | "it") => async () => {
    await send({ type: "create:open", kind, url: capturable ? tab?.url : "", title: capturable ? tab?.title : "" });
    window.close();
  };
  const retest = h("div");
  const a11y: HTMLButtonElement = h(
    "button",
    {
      disabled: !capturable,
      title: capturable ? "Check this page against WCAG 2.2 A/AA (axe-core) and file what fails" : "Open the page you want to check first",
      onclick: async () => {
        a11y.disabled = true;
        a11y.lastChild!.textContent = "Checking…";
        const reply = await send({ type: "a11y:scan", tabId: tab?.id });
        if (reply.ok) window.close();
        else {
          a11y.disabled = false;
          a11y.lastChild!.textContent = "Accessibility";
          site.prepend(h("div", { class: "notice bad" }, reply.error));
        }
      },
    },
    h("span", { class: "icon" }, "♿"),
    h("span", {}, "Accessibility")
  );
  const layoutWidths = cleanLayoutWidths((await getSettings()).layoutWidths);
  const layoutLabel = "📐 Check layout on phone, tablet and laptop";
  const layout: HTMLButtonElement = h(
    "button",
    {
      class: "block",
      disabled: !capturable,
      title: capturable ? `Show this page at ${layoutWidths.join(", ")}px wide and find what breaks: sideways scrolling, overlaps, cut-off buttons, menus and content that disappear` : "Open the page you want to check first",
      onclick: async () => {
        layout.disabled = true;
        layout.textContent = `Checking ${layoutWidths.length} widths…`;
        const reply = await send({ type: "layout:check", tabId: tab?.id });
        if (reply.ok) window.close();
        else {
          layout.disabled = false;
          layout.textContent = layoutLabel;
          site.prepend(h("div", { class: "notice bad" }, reply.error));
        }
      },
    },
    layoutLabel
  );
  const explore = () => {
    if (!tab) return;
    void openSidePanel(tab.windowId).then(() => window.close());
    void chrome.storage.session.set({ [SHOW_TAB_KEY]: { tab: "explore", at: Date.now() } });
  };

  clear(
    main,
    h(
      "div",
      { class: "who" },
      h("span", { class: "muted ellipsis" }, email ?? "Signed in"),
      h("button", { class: "link small", onclick: async () => (await signOut(), void send({ type: "badge:refresh" })) }, "Sign out")
    ),
    h("div", { class: "stack" }, h("div", { class: "split" }, report, whole), h("div", { class: "muted small" }, "Shortcut: ", h("span", { class: "kbd" }, "Alt"), "+", h("span", { class: "kbd" }, "Shift"), "+", h("span", { class: "kbd" }, "B"), " · 📜 whole page · or right-click the page")),
    site,
    h(
      "button",
      {
        class: "block",
        disabled: !capturable,
        title: "See what this page's requests send and get back, as it happens",
        onclick: () => tab?.id !== undefined && void openInspector(tab.id).then(() => window.close()),
      },
      "🔍 Inspect requests (developers)"
    ),
    layout,
    tab ? pageAware(client, tab) : null,
    retest,
    h(
      "div",
      { class: "quick" },
      h("button", { onclick: () => tab && void openSidePanel(tab.windowId).then(() => window.close()) }, h("span", { class: "icon" }, "🗂️"), "Side panel"),
      h("button", { onclick: create("feature") }, h("span", { class: "icon" }, "💡"), "Feature idea"),
      h("button", { onclick: create("it") }, h("span", { class: "icon" }, "🖥️"), "IT request"),
      a11y,
      h("button", { onclick: explore, title: "Look for bugs in a timed session, save a path as a repeatable test, or check accessibility" }, h("span", { class: "icon" }, "🧭"), "Explore"),
      h("button", { onclick: explore, title: "Save one path as a repeatable test, with Cypress and Playwright code" }, h("span", { class: "icon" }, "⏺️"), "Record flow")
    ),
    work
  );

  if (tab?.id !== undefined) void renderSite(site, tab);
  void renderWork(work, appUrl, tab?.windowId);
  if (tab) void renderRetest(retest, tab.windowId);
}

// For a customer of one of the products, without an account: report a problem
// on this page (screenshot and the page's errors), an idea or a complaint, to
// the product's team (report/guest.ts does the rest).
async function renderGuest(): Promise<void> {
  const [[tab], savedTickets] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    getSavedGuestTickets(),
  ]);
  const capturable = Boolean(tab?.url && /^https?:/i.test(tab.url));
  const site = h("div", { class: "card soft" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Checking this page…"));
  const status = h("div");
  const report: HTMLButtonElement = h(
    "button",
    { class: "primary block", disabled: !capturable, title: capturable ? "Screenshot this page and tell the team what's wrong" : "Open the app you want to report first" },
    "🐞 Something's broken on this page"
  );
  report.addEventListener("click", async () => {
    clear(status);
    report.disabled = true;
    report.textContent = "Capturing…";
    const reply = await send({ type: "capture", tabId: tab?.id, fullPage: false });
    if (reply.ok) return window.close();
    report.disabled = false;
    report.textContent = "🐞 Something's broken on this page";
    status.append(h("div", { class: "notice bad" }, reply.error));
  });
  const open = (type: "feature_request" | "complaint") => () => {
    const page = capturable && tab?.url ? `&page=${encodeURIComponent(tab.url)}` : "";
    void chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?type=${type}${page}`), ...(tab ? { windowId: tab.windowId, index: tab.index + 1 } : {}) });
    window.close();
  };
  const openMyTickets = () => {
    if (tab?.windowId !== undefined) {
      void openGuestTicketsPanel(tab.windowId).then(() => window.close());
    }
  };
  clear(
    main,
    h(
      "div",
      { class: "stack" },
      h("h2", { style: "margin:0" }, "Tell the app's team"),
      h("p", { class: "muted small", style: "margin:0" }, "Report a problem, share an idea or make a complaint about an app you use. No account needed: see status and replies right here."),
      productBox(capturable ? tab?.url : undefined, () => undefined),
      report,
      h("div", { class: "row" }, h("button", { class: "grow", onclick: open("feature_request") }, "💡 An idea"), h("button", { class: "grow", onclick: open("complaint") }, "😟 A complaint")),
      status,
      capturable ? site : null,
      // The inspector needs no account: it only reads this tab's own log. (Only
      // its "Explain" buttons need one, and they say so.)
      h(
        "button",
        {
          class: "block",
          disabled: !capturable,
          title: capturable ? "See what this page's requests send and get back, and its console errors, as they happen" : "Open the app you want to look at first",
          onclick: () => tab?.id !== undefined && void openInspector(tab.id).then(() => window.close()),
        },
        "🔍 Inspect requests (developers)"
      ),
      h(
        "button",
        { class: "block", onclick: openMyTickets },
        "🎫 My tickets",
        savedTickets.length ? h("span", { class: "badge brand" }, String(savedTickets.length)) : null
      ),
      h(
        "div",
        { class: "row between small" },
        h("span", { class: "muted" }, "No code needed"),
        h("a", { onclick: async () => (await setGuestMode("team"), void render()) }, "On the team? Sign in")
      )
    )
  );
  if (capturable && tab?.id !== undefined) void renderSite(site, tab);
}

// Fixes to the bugs you reported, waiting for you to check them.
async function renderRetest(box: HTMLElement, windowId: number): Promise<void> {
  const client = await getClient();
  const summary = await client?.myWorkSummary().catch(() => null);
  if (!summary) return;
  const n = summary.reported.filter((k) => k.kind === "bug" || k.kind === "feature_request").reduce((s, k) => s + k.waiting, 0);
  if (!n) return;
  clear(
    box,
    h(
      "button",
      {
        class: "retest-banner",
        onclick: () => {
          // Open first (needs the click), then say which tab.
          void openSidePanel(windowId).then(() => window.close());
          void chrome.storage.session.set({ [SHOW_TAB_KEY]: { tab: "retest", at: Date.now() } });
        },
      },
      h("span", { class: "icon" }, "🔁"),
      h("span", { class: "grow" }, h("strong", {}, `${n} fix${n === 1 ? " is" : "es are"} waiting for you`), h("div", { class: "small" }, "Check they work, or send them back with a replay.")),
      h("span", {}, "→")
    )
  );
}

async function renderSite(card: HTMLElement, tab: chrome.tabs.Tab): Promise<void> {
  let status: SiteStatus;
  try {
    status = await send({ type: "site:status", tabId: tab.id! });
  } catch (e) {
    clear(card, h("span", { class: "muted small" }, errorText(e)));
    return;
  }
  const host = tab.url ? new URL(tab.url).host : "";
  if (!status.pattern) {
    clear(card, h("span", { class: "muted small" }, "Recording isn't available on this page."));
    return;
  }
  const pattern = status.pattern;

  if (status.enabled) {
    const { errors, failedRequests, steps } = status.counts;
    const replayLength = status.replay && status.replaySeconds >= 5 ? ` · replay ${duration(status.replaySeconds)}` : "";
    clear(
      card,
      h(
        "div",
        { class: "row between" },
        h("div", { class: "grow" }, h("div", {}, h("span", { class: "badge ok" }, status.replay ? "● Recording + replay" : "● Recording"), " ", h("strong", {}, status.everywhere ? "every site" : host)), h("div", { class: "muted small" }, `${errors} error${errors === 1 ? "" : "s"} · ${failedRequests} failed request${failedRequests === 1 ? "" : "s"} · ${steps} step${steps === 1 ? "" : "s"} so far${replayLength}`)),
        h(
          "button",
          {
            class: "small",
            onclick: async () => {
              await send({ type: "site:disable", pattern: status.everywhere ? EVERY_SITE : pattern });
              void renderSite(card, tab);
            },
          },
          status.everywhere ? "Turn off everywhere" : "Turn off"
        )
      ),
      // What the latest error was, not only how many: the stack is in the inspector.
      errors && status.lastError
        ? h(
            "div",
            { class: "notice bad small", style: "margin-top:6px" },
            h("div", { class: "muted" }, "Latest error"),
            h("div", { style: "word-break:break-word" }, status.lastError),
            tab.id !== undefined ? h("a", { onclick: () => void openInspector(tab.id!).then(() => window.close()) }, "See it with its stack in the inspector →") : null
          )
        : null
    );
    return;
  }

  const turnOn = h(
    "button",
    {
      class: "small",
      onclick: async () => {
        // Chrome asks the user. The popup can close while Chrome's prompt is
        // up, so the background finishes the job from permissions.onAdded too.
        // Not awaited: permissions.request has to run while this still counts
        // as the click.
        void chrome.storage.session.set({ [PENDING_SITE_KEY]: { pattern, tabId: tab.id } });
        const granted = await chrome.permissions.request({ origins: [pattern] });
        if (!granted) return;
        const reply = await send({ type: "site:enable", pattern, tabId: tab.id });
        if (!reply.ok) card.append(h("div", { class: "notice bad" }, reply.error ?? "Couldn't turn recording on."));
        else {
          await renderSite(card, tab);
          card.append(h("div", { class: "notice info small" }, "Recording from now on. Reload the page to also catch errors while it loads."));
        }
      },
    },
    "Turn on"
  );
  clear(
    card,
    h(
      "div",
      { class: "row between" },
      h("div", { class: "grow" }, h("div", {}, "Record on ", h("strong", {}, host), "?"), h("div", { class: "muted small" }, "Console errors, your clicks, a short replay and what requests sent and got back are kept in your browser, for bugs you report. Passwords and card numbers are hidden.")),
      turnOn
    ),
    h("div", { class: "row between small", style: "margin-top:6px" }, h("span", { class: "muted" }, "Or catch errors everywhere, without turning it on per site:"), recordEverySiteButton({ tabId: tab.id, label: "Every site", onDone: () => void renderSite(card, tab) }))
  );
}

async function renderWork(section: HTMLElement, appUrl: string, windowId?: number): Promise<void> {
  const client = await getClient();
  if (!client) return;
  let items: WorkItem[];
  try {
    items = await client.myWork("open", 8);
  } catch (e) {
    clear(section, h("div", { class: "notice bad" }, errorText(e)));
    return;
  }

  const open = (item: WorkItem) => {
    if (item.kind === "guide" && item.projectId && windowId !== undefined) {
      void openSidePanel(windowId, { guideId: item.id, projectId: item.projectId }).then(() => window.close());
    } else {
      openTab(`${appUrl}${workItemPath(item)}`);
      window.close();
    }
  };

  clear(
    section,
    h("div", { class: "row between" }, h("h2", {}, "Assigned to you"), h("a", { onclick: () => openTab(`${appUrl}/my-work`) }, "See all")),
    items.length
      ? h(
          "div",
          { class: "work" },
          items.map((item) =>
            h(
              "button",
              { class: "work-item", title: KIND_LABEL[item.kind], onclick: () => open(item) },
              h("span", { class: "icon" }, KIND_ICON[item.kind]),
              h(
                "span",
                { class: "grow" },
                h("div", { class: "title ellipsis" }, item.title),
                h(
                  "div",
                  { class: "muted small ellipsis" },
                  [item.code, item.status.replace(/_/g, " "), item.steps ? `${item.steps.done}/${item.steps.total} steps` : null, item.dueDate ? `due ${item.dueDate}` : null].filter(Boolean).join(" · ")
                )
              )
            )
          )
        )
      : h("p", { class: "muted" }, "Nothing open is assigned to you. 🎉")
  );
}
