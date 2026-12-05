// src/report/done.ts
// What the report page shows once the bug (or the new evidence) is saved.
import { clear, h, openTab } from "../shared/dom";

export function showDone(right: HTMLElement, heading: string, url: string, warnings: string[]): void {
  clear(
    right,
    h(
      "div",
      { class: "done" },
      h("div", { class: "big" }, "✅"),
      h("h2", {}, heading.includes(" ") ? heading : `${heading} created`),
      warnings.map((w) => h("div", { class: "notice warn" }, w)),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => openTab(url) }, "Open in ServiceDesk4u"), h("button", { onclick: closeThisTab }, "Close"))
    )
  );
}

export function closeThisTab(): void {
  chrome.tabs.getCurrent((tab) => {
    if (tab?.id !== undefined) void chrome.tabs.remove(tab.id);
  });
}
