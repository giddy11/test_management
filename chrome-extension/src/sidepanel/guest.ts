// src/sidepanel/guest.ts
// The side panel for a customer of one of the products, without an account
// (shared/guest.ts): which product, then report a problem on the page, an idea
// or a complaint (written in the report page, report/guest.ts), and their
// tickets. Follows the tab they're on.
import { clear, h, openTab } from "../shared/dom";
import { setGuestMode } from "../shared/guest";
import { productBox } from "../shared/guestProduct";
import { send } from "../shared/messages";
import { endpoints } from "../shared/settings";

export async function mountGuest(root: HTMLElement, onTeamSignIn: () => void): Promise<() => void> {
  const { appUrl } = await endpoints();
  let shownFor = "";

  const paint = async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const capturable = Boolean(tab?.url && /^https?:/i.test(tab.url));
    const key = capturable ? new URL(tab!.url!).host : "";
    if (key === shownFor && root.childElementCount) return; // same site: keep what's typed
    shownFor = key;

    const status = h("div");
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
      root,
      h(
        "div",
        { class: "stack" },
        h("h2", { style: "margin:0" }, "Tell the app's team"),
        h(
          "p",
          { class: "muted small", style: "margin:0" },
          "Using an app that works with ServiceDesk4u? Report a problem, share an idea or make a complaint. No account needed: give your name, email and phone, and the team replies by email."
        ),
        productBox(capturable ? tab?.url : undefined, () => undefined),
        report,
        capturable ? null : h("div", { class: "muted small" }, "Open the app you want to report in this tab first."),
        h("div", { class: "row" }, h("button", { class: "grow", onclick: open("feature_request") }, "💡 An idea"), h("button", { class: "grow", onclick: open("complaint") }, "😟 A complaint")),
        status,
        h(
          "div",
          { class: "card soft stack small" },
          h("strong", {}, "How it works"),
          h("div", {}, "1. Say what it's about in your own words. The AI can write it up clearly for you."),
          h("div", {}, "2. For problems, a screenshot of the page goes with it, which you can mark up, and the page's error messages, so the team can find it quickly."),
          h("div", {}, "3. The team gets it straight away and replies by email. See where things are in My tickets.")
        ),
        h(
          "div",
          { class: "row between small" },
          h("a", { onclick: () => openTab(`${appUrl}/my-tickets`) }, "📋 My tickets"),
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
  };

  await paint();
  // Follow the tab they're on (another app may be another product).
  const onActivated = () => void paint();
  const onUpdated = (_id: number, change: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
    if (tab.active && change.url) void paint();
  };
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  return () => {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
  };
}
