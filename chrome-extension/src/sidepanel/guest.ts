// src/sidepanel/guest.ts
// The side panel for a customer of one of the products, without an account
// (shared/guest.ts): two tabs right inside the extension — "Report" (file a
// problem, idea or complaint on the active page) and "My tickets" (every
// ticket they've raised, status updates, replies and ratings, with no web-page
// redirect or email code needed).
import { errorText } from "../shared/api";
import { clear, h } from "../shared/dom";
import { duration } from "../shared/duration";
import { GUEST_VIEW_KEY, getGuestEmailSession, getSavedGuestTickets, setGuestMode } from "../shared/guest";
import { productBox } from "../shared/guestProduct";
import { type GuestTicketsView, mountGuestTickets } from "../shared/guestTickets";
import { PENDING_SITE_KEY, send, type SiteStatus } from "../shared/messages";
import { recordEverySiteButton } from "../shared/recordEverywhere";
import { EVERY_SITE } from "../shared/settings";

type GuestTab = "report" | "tickets";

interface PendingGuestView {
  view: GuestTab;
  ticketId?: string;
  at: number;
}

export async function mountGuest(root: HTMLElement, onTeamSignIn: () => void): Promise<() => void> {
  const nav = document.querySelector<HTMLElement>("#tabs");
  const reportPane = h("div", { class: "pane" });
  const ticketsPane = h("div", { class: "pane hidden" });
  const countBadge = h("span", { class: "count hidden" });

  let activeTab: GuestTab = "report";
  let shownFor = "";
  let ticketsView: GuestTicketsView | null = null;
  let handledAt = 0;

  const updateCount = async () => {
    const [saved, session] = await Promise.all([getSavedGuestTickets(), getGuestEmailSession()]);
    const n = saved.length;
    if (n > 0) {
      countBadge.textContent = n > 99 ? "99+" : String(n);
      countBadge.classList.remove("hidden");
    } else if (!session) {
      countBadge.classList.add("hidden");
    }
  };

  const selectTab = (tab: GuestTab, ticketId?: string) => {
    activeTab = tab;
    reportPane.classList.toggle("hidden", tab !== "report");
    ticketsPane.classList.toggle("hidden", tab !== "tickets");
    if (nav) {
      for (const b of nav.querySelectorAll<HTMLElement>(".tab")) {
        b.classList.toggle("on", b.dataset.tab === tab);
      }
    }
    if (tab === "tickets") {
      if (!ticketsView) {
        ticketsView = mountGuestTickets(ticketsPane, {
          initialTicketId: ticketId,
          onNewReport: () => selectTab("report"),
        });
      } else if (ticketId) {
        void ticketsView.openTicket(ticketId);
      } else {
        void ticketsView.refresh();
      }
    }
  };

  if (nav) {
    clear(
      nav,
      h(
        "button",
        { class: "tab on", "data-tab": "report", onclick: () => selectTab("report") },
        h("span", { class: "icon" }, "💬"),
        h("span", {}, "Report")
      ),
      h(
        "button",
        { class: "tab", "data-tab": "tickets", onclick: () => selectTab("tickets") },
        h("span", { class: "icon" }, "🎫"),
        h("span", {}, "My tickets"),
        countBadge
      )
    );
    nav.classList.remove("hidden");
  }

  clear(root, reportPane, ticketsPane);

  const paintReport = async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const capturable = Boolean(tab?.url && /^https?:/i.test(tab.url));
    const key = capturable ? new URL(tab!.url!).host : "__none__";
    if (key === shownFor && reportPane.childElementCount) return; // same site: keep what's typed
    shownFor = key;

    const status = h("div");
    const siteCard = h("div", { class: "card soft" }, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Checking this page…"));
    const report: HTMLButtonElement = h("button", { class: "primary block", disabled: !capturable }, "🐞 Something's broken on this page");
    report.addEventListener("click", async () => {
      clear(status);
      report.disabled = true;
      report.textContent = "Capturing…";
      const reply = await send({ type: "capture", tabId: tab?.id, fullPage: false });
      report.disabled = false;
      report.textContent = "🐞 Something's broken on this page";
      if (!reply.ok) status.append(h("div", { class: "notice bad" }, reply.error));
    });
    const open = (type: "feature_request" | "complaint") => () => {
      const page = capturable && tab?.url ? `&page=${encodeURIComponent(tab.url)}` : "";
      void chrome.tabs.create({ url: chrome.runtime.getURL(`report.html?type=${type}${page}`), ...(tab ? { windowId: tab.windowId, index: tab.index + 1 } : {}) });
    };

    clear(
      reportPane,
      h(
        "div",
        { class: "stack" },
        h("h2", { style: "margin:0" }, "Tell the app's team"),
        h(
          "p",
          { class: "muted small", style: "margin:0" },
          "Using an app that works with ServiceDesk4u? Report a problem, share an idea or make a complaint. No account needed: give your name, email and phone, and track replies right here."
        ),
        productBox(capturable ? tab?.url : undefined, () => undefined),
        report,
        capturable ? null : h("div", { class: "muted small" }, "Open the app you want to report in this tab first."),
        h("div", { class: "row" }, h("button", { class: "grow", onclick: open("feature_request") }, "💡 An idea"), h("button", { class: "grow", onclick: open("complaint") }, "😟 A complaint")),
        status,
        capturable ? siteCard : null,
        h(
          "div",
          { class: "card soft stack small" },
          h("strong", {}, "How it works"),
          h("div", {}, "1. Failed requests on the page are attached for you. Turn recording on above to also catch console errors, responses and a replay — or record a screen video on the report page."),
          h("div", {}, "2. Say what it's about in your own words. The AI can write it up clearly for you."),
          h("div", {}, "3. See status updates and reply to the support team in the My tickets tab above.")
        ),
        h(
          "div",
          { class: "row between small" },
          h("a", { onclick: () => selectTab("tickets") }, "📋 My tickets"),
          h(
            "a",
            {
              onclick: async () => {
                await setGuestMode("team");
                onTeamSignIn();
              },
            },
            "On the team? Sign in"
          )
        )
      )
    );
    if (capturable && tab?.id !== undefined) void renderGuestSite(siteCard, tab);
  };

  const applyPendingView = (req: PendingGuestView | undefined) => {
    if (!req || req.at <= handledAt) return false;
    void chrome.storage.session.remove(GUEST_VIEW_KEY);
    if (Date.now() - req.at > 60_000) return false;
    handledAt = req.at;
    selectTab(req.view, req.ticketId);
    return true;
  };

  const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "session" && changes[GUEST_VIEW_KEY]?.newValue) {
      applyPendingView(changes[GUEST_VIEW_KEY].newValue as PendingGuestView);
    }
    if (area === "local" && changes["guest:tickets"]) {
      void updateCount();
      if (activeTab === "tickets" && ticketsView) void ticketsView.refresh();
    }
  };
  chrome.storage.onChanged.addListener(onStorageChanged);

  await Promise.all([paintReport(), updateCount()]);
  const pending = (await chrome.storage.session.get(GUEST_VIEW_KEY))[GUEST_VIEW_KEY] as PendingGuestView | undefined;
  applyPendingView(pending);

  // Follow the tab they're on (another app may be another product).
  const onActivated = () => void paintReport();
  const onUpdated = (_id: number, change: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
    if (tab.active && change.url) void paintReport();
  };
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  return () => {
    ticketsView?.dispose();
    if (nav) nav.classList.add("hidden");
    chrome.storage.onChanged.removeListener(onStorageChanged);
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
  };
}

async function renderGuestSite(card: HTMLElement, tab: chrome.tabs.Tab): Promise<void> {
  let site: SiteStatus;
  try {
    site = await send({ type: "site:status", tabId: tab.id! });
  } catch (e) {
    clear(card, h("span", { class: "muted small" }, errorText(e)));
    return;
  }
  const host = tab.url ? new URL(tab.url).host : "";
  if (!site.pattern) {
    clear(card, h("span", { class: "muted small" }, "Recording isn't available on this page."));
    return;
  }
  const pattern = site.pattern;

  if (site.enabled) {
    const { errors, failedRequests, steps } = site.counts;
    const replayLength = site.replay && site.replaySeconds >= 5 ? ` · replay ${duration(site.replaySeconds)}` : "";
    clear(
      card,
      h(
        "div",
        { class: "row between" },
        h(
          "div",
          { class: "grow" },
          h("div", {}, h("span", { class: "badge ok" }, site.replay ? "● Recording + replay" : "● Recording"), " ", h("strong", {}, site.everywhere ? "every site" : host)),
          h("div", { class: "muted small" }, `${errors} error${errors === 1 ? "" : "s"} · ${failedRequests} failed request${failedRequests === 1 ? "" : "s"} · ${steps} step${steps === 1 ? "" : "s"}${replayLength}`)
        ),
        h(
          "button",
          {
            class: "small",
            onclick: async () => {
              await send({ type: "site:disable", pattern: site.everywhere ? EVERY_SITE : pattern });
              void renderGuestSite(card, tab);
            },
          },
          site.everywhere ? "Turn off everywhere" : "Turn off"
        )
      )
    );
    return;
  }

  const turnOn = h(
    "button",
    {
      class: "small",
      onclick: async () => {
        void chrome.storage.session.set({ [PENDING_SITE_KEY]: { pattern, tabId: tab.id } });
        const granted = await chrome.permissions.request({ origins: [pattern] });
        if (!granted) return;
        const reply = await send({ type: "site:enable", pattern, tabId: tab.id });
        if (!reply.ok) card.append(h("div", { class: "notice bad small" }, reply.error ?? "Couldn't turn recording on."));
        else {
          await renderGuestSite(card, tab);
          card.append(h("div", { class: "notice info small" }, "Recording network logs, responses & replay from now on. Reload the page to catch loading requests too."));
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
      h(
        "div",
        { class: "grow" },
        h("div", {}, "Record on ", h("strong", {}, host), "?"),
        h("div", { class: "muted small" }, "Captures network requests & responses, console errors and a session replay in your browser so you can attach them to reports.")
      ),
      turnOn
    ),
    h("div", { class: "row between small", style: "margin-top:6px" }, h("span", { class: "muted" }, "Or catch errors on every site you use:"), recordEverySiteButton({ tabId: tab.id, label: "Every site", onDone: () => void renderGuestSite(card, tab) }))
  );
}
