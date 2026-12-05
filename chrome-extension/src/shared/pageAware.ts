// src/shared/pageAware.ts
// "📍 Project · 3 open bugs on this page": the project this site belongs to
// (picked for you, see siteProject.ts; change it here) and the bugs already
// open on this exact page, so nobody files the same one twice. Warns when the
// chosen project lists other websites. Used by the popup and the side panel.
import { type Client } from "./api";
import { clear, h, openTab } from "./dom";
import { endpoints } from "./settings";
import { siteWarning } from "./projectPlaces";
import { bugsOnPage, PICK_REASON, setSiteProject, siteHost, sitePick } from "./siteProject";
import type { BugItem, Project } from "./types";
import { bugPath } from "./work";

// Projects change rarely; one list per page load is plenty.
let projectsPromise: Promise<Project[]> | null = null;
const projectsOf = (client: Client) => (projectsPromise ??= client.listProjects().catch((e) => ((projectsPromise = null), Promise.reject(e))));

export interface PageAwareOptions {
  // Called with the project chosen for the site (or found already set).
  onProject?: (projectId: string) => void;
  maxBugs?: number;
}

export function pageAware(client: Client, tab: { url?: string }, opts: PageAwareOptions = {}): HTMLElement {
  const box = h("div", { class: "page-aware hidden" });
  void fill(box, client, tab.url ?? "", opts);
  return box;
}

async function fill(box: HTMLElement, client: Client, url: string, opts: PageAwareOptions): Promise<void> {
  const host = siteHost(url);
  if (!host) return; // chrome://, file://, the new-tab page
  let projects: Project[];
  try {
    projects = await projectsOf(client);
  } catch {
    return;
  }
  if (!projects.length) return;
  const pick = await sitePick(url);
  const known = pick && projects.some((p) => p.id === pick.projectId) ? pick.projectId : null;

  const select = h("select", { class: "small", title: `The project ${host} belongs to` }, h("option", { value: "" }, `Which project is ${host}?`), projects.map((p) => h("option", { value: p.id }, p.name)));
  select.value = known ?? "";
  if (known && pick) select.title = `${PICK_REASON[pick.reason]} (${host})`;
  const warn = h("div");
  const check = () => {
    const w = siteWarning(projects.find((p) => p.id === select.value), url);
    clear(warn, w ? h("div", { class: "notice warn small" }, `⚠ ${w}`) : null);
  };
  check();
  const bugs = h("div", { class: "page-bugs" });
  select.addEventListener("change", async () => {
    select.title = `The project ${host} belongs to`;
    check();
    await setSiteProject(url, select.value || null);
    if (select.value) opts.onProject?.(select.value);
    void showBugs(bugs, client, select.value, url, opts.maxBugs ?? 4);
  });

  clear(box, h("div", { class: "row" }, h("span", { title: "This site's project" }, "📍"), select), warn, bugs);
  box.classList.remove("hidden");
  if (known) {
    opts.onProject?.(known);
    await showBugs(bugs, client, known, url, opts.maxBugs ?? 4);
  }
}

async function showBugs(box: HTMLElement, client: Client, projectId: string, url: string, max: number): Promise<void> {
  if (!projectId) return clear(box);
  clear(box, h("span", { class: "muted small" }, "Looking for bugs on this page…"));
  let items: BugItem[];
  try {
    items = await bugsOnPage(client, projectId, url);
  } catch {
    return clear(box);
  }
  if (!items.length) {
    clear(box, h("span", { class: "muted small" }, "✓ No open bugs reported on this page."));
    return;
  }
  const { appUrl } = await endpoints();
  const more = items.length - max;
  clear(
    box,
    h("strong", { class: "small" }, `🐞 ${items.length}${items.length === 20 ? "+" : ""} open bug${items.length === 1 ? "" : "s"} on this page`),
    items.slice(0, max).map((b) =>
      h(
        "a",
        { class: "page-bug small", title: "Open in ServiceDesk4u", onclick: () => openTab(`${appUrl}${bugPath(b.projectId, b.id)}`) },
        h("span", { class: "badge" }, b.referenceCode),
        h("span", { class: "ellipsis grow" }, b.title),
        h("span", { class: "muted" }, b.status)
      )
    ),
    more > 0 ? h("span", { class: "muted small" }, `and ${more} more`) : null
  );
}
