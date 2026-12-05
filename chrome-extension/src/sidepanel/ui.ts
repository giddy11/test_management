// src/sidepanel/ui.ts
// Small pieces every side-panel tab uses.
import { type Client, errorText } from "../shared/api";
import { clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { siteProject } from "../shared/siteProject";
import type { Project } from "../shared/types";

export const PROJECT_KEY = "sidepanel:project";

export function loading(text: string): HTMLElement {
  return h("div", { class: "loading" }, h("span", { class: "spinner" }), text);
}

export function problem(e: unknown, retry: () => void): HTMLElement {
  return h("div", { class: "stack" }, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: retry }, "Try again"));
}

export function empty(icon: string, title: string, text: string): HTMLElement {
  return h("div", { class: "empty" }, h("div", { class: "big" }, icon), h("strong", {}, title), h("p", { class: "muted small" }, text));
}

// Opens a page of the web app in a new tab.
export function openInApp(path: string): void {
  void endpoints().then(({ appUrl }) => openTab(`${appUrl}${path}`));
}

export function appLink(path: string, text = "Open in ServiceDesk4u"): HTMLElement {
  return h("a", { class: "small", onclick: () => openInApp(path) }, text);
}

// A project picker remembered across tabs and visits. Calls onPick with the
// project now chosen (straight away for the first one).
export async function projectPicker(client: Client, box: HTMLElement, onPick: (projectId: string, projects: Project[]) => void): Promise<void> {
  clear(box, loading("Loading your projects…"));
  let projects: Project[];
  try {
    projects = await client.listProjects();
  } catch (e) {
    clear(box, problem(e, () => void projectPicker(client, box, onPick)));
    return;
  }
  if (!projects.length) {
    clear(box, h("p", { class: "muted" }, "You're not in any project yet."));
    return;
  }
  // The project of the site you're on, else the one picked last.
  const onSite = await siteProject((await activeTab())?.url);
  const remembered = (await chrome.storage.local.get(PROJECT_KEY))[PROJECT_KEY] as string | undefined;
  const select = h("select", {}, projects.map((p) => h("option", { value: p.id }, p.name)));
  select.value = [onSite, remembered].find((id) => id && projects.some((p) => p.id === id)) ?? projects[0]!.id;
  select.addEventListener("change", () => {
    void chrome.storage.local.set({ [PROJECT_KEY]: select.value });
    onPick(select.value, projects);
  });
  clear(box, h("label", { class: "field" }, "Project", select));
  onPick(select.value, projects);
}

// A row of segments, e.g. passed / failed / blocked out of a total.
export function segmentBar(total: number, parts: { n: number; cls: string }[]): HTMLElement {
  const pct = (n: number) => (total ? `${(n / total) * 100}%` : "0");
  return h("div", { class: "progress", role: "progressbar", "aria-valuemax": total, "aria-valuenow": parts.reduce((s, p) => s + p.n, 0) }, parts.map((p) => h("span", { class: p.cls, style: `width:${pct(p.n)}` })));
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// The page the panel sits next to: what a bug report or a retest is about.
export async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

// Asks once, inline, instead of window.confirm (which blocks the panel).
export function confirmInline(host: HTMLElement, text: string, yes: string, onYes: () => void | Promise<void>): void {
  host.querySelector(":scope > .confirm")?.remove();
  const box = h(
    "div",
    { class: "confirm notice warn" },
    h("div", {}, text),
    h(
      "div",
      { class: "actions", style: "margin-top:6px" },
      h(
        "button",
        {
          class: "primary small",
          onclick: async () => {
            box.remove();
            await onYes();
          },
        },
        yes
      ),
      h("button", { class: "small", onclick: () => box.remove() }, "Cancel")
    )
  );
  host.append(box);
}
