// src/a11y/a11y.ts
// a11y.html#<scan id>: the results of an accessibility check. Each failed rule
// with its WCAG criterion, how many elements fail it, why and how to fix it,
// the failing elements outlined on the screenshot, and "Show on page". Pick
// the ones to file: one bug per rule (with that rule's elements outlined on
// the screenshot) or one bug for all of them. Rules that already have an open
// bug on this page are flagged and left unticked.
import { BROWSER } from "../shared/browser";
import { type Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { getItem } from "../shared/captureStore";
import { $, clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { confirmSite, siteWarning } from "../shared/projectPlaces";
import { bugsOnPage, setSiteProject, siteProject } from "../shared/siteProject";
import type { A11yImpact, A11yScan, A11yViolation, BugItem, BugPriority, BugSeverity, Project } from "../shared/types";
import { bugPath } from "../shared/work";

const SEVERITY: Record<A11yImpact, BugSeverity> = { critical: "Critical", serious: "Major", moderate: "Minor", minor: "Trivial" };
const PRIORITY: Record<A11yImpact, BugPriority> = { critical: "High", serious: "Medium", moderate: "Low", minor: "Low" };
const BOX = ["#e5322d", "#2563eb", "#16a34a", "#f59e0b", "#9333ea"];

let scan: A11yScan;
let image: HTMLImageElement | null = null;
let selected: A11yViolation | null = null;
const canvas = h("canvas");
const ticked = new Set<string>();
const filed = new Map<string, BugItem>();
const existing = new Map<string, BugItem>();

void start();

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;
  const found = await getItem<A11yScan>("scans", location.hash.slice(1)).catch(() => undefined);
  if (!found) {
    clear($("#right"), h("div", { class: "notice bad" }, "This check has expired. Run it again from the extension's icon."));
    return;
  }
  scan = found;
  $("#page").textContent = `${scan.title ? `${scan.title} — ` : ""}${address(scan.url)}`;
  document.title = `Accessibility: ${scan.title || address(scan.url)} · ServiceDesk4u`;
  for (const v of scan.violations) if (v.impact === "critical" || v.impact === "serious") ticked.add(v.id);
  if (scan.screenshot) {
    image = new Image();
    image.src = scan.screenshot;
    await image.decode().catch(() => (image = null));
  }
  selected = scan.violations[0] ?? null;
  renderLeft();
  let signedIn: boolean | null = null;
  const route = async () => {
    const client = await getClient();
    if (Boolean(client) === signedIn) return;
    signedIn = Boolean(client);
    if (!client) clear($("#right"), summary(), await signInForm(() => void route()));
    else await renderRight(client);
  };
  onAuthChanged(() => void route());
  await route();
}

const address = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
};

// "wcag143" → "1.4.3"; level from "wcag2aa" / "wcag21a" …; "best-practice".
function wcagOf(v: A11yViolation): string {
  const criteria = v.tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => `${m![1]}.${m![2]}.${m![3]}`);
  const level = v.tags.map((t) => /^wcag2\d?(a{1,3})$/.exec(t)?.[1]).find(Boolean)?.toUpperCase();
  if (criteria.length) return `WCAG ${criteria.join(", ")}${level ? ` (Level ${level})` : ""}`;
  return v.tags.includes("best-practice") ? "Best practice" : "Accessibility";
}

// ── Screenshot with the selected rule's elements outlined ───────────────────

function draw(ctx: CanvasRenderingContext2D, v: A11yViolation | null, all = false): void {
  if (!image) return;
  ctx.drawImage(image, 0, 0);
  const scale = image.naturalWidth / scan.viewport.width;
  const rules = all ? scan.violations.filter((x) => ticked.has(x.id)) : v ? [v] : [];
  rules.forEach((rule, ri) => {
    const color = BOX[ri % BOX.length]!;
    rule.nodes.forEach((n, i) => {
      if (!n.rect) return;
      const x = n.rect.x * scale, y = n.rect.y * scale, w = n.rect.w * scale, hgt = n.rect.h * scale;
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.strokeStyle = color;
      ctx.fillStyle = `${color}22`;
      ctx.fillRect(x, y, w, hgt);
      ctx.strokeRect(x, y, w, hgt);
      if (!all) {
        const label = String(i + 1);
        const r = 10 * scale;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = `bold ${11 * scale}px system-ui`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, x, y + 0.5);
      }
    });
  });
}

function renderLeft(): void {
  const left = $("#left");
  if (!image) {
    clear(left, h("div", { class: "notice info" }, `No screenshot was taken (${BROWSER} refused it), so the failing elements can't be outlined. Use “Show on page” instead.`));
    return;
  }
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  draw(canvas.getContext("2d")!, selected);
  const visible = selected?.nodes.filter((n) => n.rect).length ?? 0;
  clear(
    left,
    h("div", { class: "shot" }, canvas),
    selected
      ? h("p", { class: "muted small" }, visible ? `${visible} of ${selected.nodeCount} failing element${selected.nodeCount === 1 ? "" : "s"} for “${selected.help}” ${visible === 1 ? "is" : "are"} outlined. The rest are off-screen or hidden.` : `None of the elements failing “${selected.help}” were on screen when the check ran.`)
      : null
  );
}

async function screenshotFor(v: A11yViolation | null, all: boolean): Promise<Blob | null> {
  if (!image) return null;
  const c = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
  draw(c.getContext("2d") as unknown as CanvasRenderingContext2D, v, all);
  return c.convertToBlob({ type: "image/png" });
}

// ── Results and filing ───────────────────────────────────────────────────────

function summary(): HTMLElement {
  const count = (i: A11yImpact) => scan.violations.filter((v) => v.impact === i).length;
  const elements = scan.violations.reduce((n, v) => n + v.nodeCount, 0);
  const rules = scan.violations.length + scan.passes;
  const pct = rules ? Math.round((scan.passes / rules) * 100) : 100;
  const color = pct >= 90 ? "var(--ok)" : pct >= 70 ? "var(--warn)" : "var(--bad)";
  return h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "score" },
      h("div", { class: "ring", style: `--p:${pct};--c:${color}` }, h("span", {}, `${pct}`)),
      h(
        "div",
        {},
        h("strong", {}, scan.violations.length ? `${scan.violations.length} rule${scan.violations.length === 1 ? "" : "s"} failed on ${elements} element${elements === 1 ? "" : "s"}` : "No problems found 🎉"),
        h("div", { class: "muted small" }, `${scan.passes} of ${rules} checks passed · ${scan.engine} · WCAG 2.2 A/AA and best practices`),
        scan.incomplete ? h("div", { class: "muted small" }, `${scan.incomplete} more need a person to check (e.g. contrast over images).`) : null
      )
    ),
    h(
      "div",
      { class: "summary" },
      (["critical", "serious", "moderate", "minor"] as const).map((i) => h("div", { class: `stat ${i}` }, h("div", { class: "n" }, String(count(i))), h("div", { class: "small muted", style: "text-transform:capitalize" }, i)))
    )
  );
}

async function renderRight(client: Client): Promise<void> {
  const right = $("#right");
  if (!scan.violations.length) {
    clear(right, summary(), h("div", { class: "notice ok" }, "axe found nothing to fix on this page. Automated checks catch about a third of accessibility problems, so keyboard and screen-reader testing is still worth doing."));
    return;
  }
  let projects: Project[] = [];
  try {
    projects = await client.listProjects();
  } catch (e) {
    clear(right, summary(), h("div", { class: "notice bad" }, errorText(e)));
    return;
  }
  const onSite = await siteProject(scan.url);
  const project = h("select", {}, h("option", { value: "" }, "Choose a project…"), projects.map((p) => h("option", { value: p.id }, p.name)));
  project.value = onSite && projects.some((p) => p.id === onSite) ? onSite : projects.length === 1 ? projects[0]!.id : "";
  const mode = h("select", {}, h("option", { value: "each" }, "One bug per rule"), h("option", { value: "one" }, "One bug for all of them"));
  const fileButton = h("button", { class: "primary block" });
  const status = h("div", { class: "stack" });
  const list = h("div", { class: "stack" });
  const { appUrl } = await endpoints();

  const refreshButton = () => {
    const n = [...ticked].filter((id) => !filed.has(id)).length;
    fileButton.disabled = !n || !project.value;
    fileButton.textContent = !project.value ? "Choose a project to file bugs" : n === 0 ? "Tick the rules to file" : mode.value === "one" ? `File 1 bug for ${n} rule${n === 1 ? "" : "s"}` : `File ${n} bug${n === 1 ? "" : "s"}`;
  };

  const paintList = () => {
    clear(
      list,
      scan.violations.map((v) => {
        const done = filed.get(v.id);
        const dup = existing.get(v.id);
        const box = h("input", { type: "checkbox", checked: ticked.has(v.id), disabled: Boolean(done), title: "File this one" });
        box.addEventListener("click", (e) => e.stopPropagation());
        box.addEventListener("change", () => {
          if (box.checked) ticked.add(v.id);
          else ticked.delete(v.id);
          refreshButton();
        });
        const card = h(
          "div",
          {
            class: `rule${selected?.id === v.id ? " selected" : ""}${done ? " filed" : ""}`,
            onclick: () => {
              selected = v;
              renderLeft();
              paintList();
            },
          },
          h(
            "div",
            { class: "head" },
            box,
            h(
              "div",
              { class: "grow stack", style: "gap:4px" },
              h("div", { class: "row between" }, h("strong", {}, v.help), h("span", { class: `impact ${v.impact ?? "minor"}` }, v.impact ?? "minor")),
              h("span", { class: "muted small" }, `${wcagOf(v)} · ${v.nodeCount} element${v.nodeCount === 1 ? "" : "s"} · `, h("code", {}, v.id)),
              done ? h("a", { class: "small", onclick: () => openTab(`${appUrl}${bugPath(done.projectId, done.id)}`) }, `✅ Filed as ${done.referenceCode}`) : null,
              !done && dup ? h("a", { class: "small", style: "color:var(--warn)", onclick: (e: Event) => (e.stopPropagation(), openTab(`${appUrl}${bugPath(dup.projectId, dup.id)}`)) }, `Already open: ${dup.referenceCode} ${dup.title}`) : null
            )
          ),
          selected?.id === v.id
            ? h(
                "div",
                { class: "stack small", style: "gap:6px" },
                h("div", {}, v.description, " ", h("a", { onclick: (e: Event) => (e.stopPropagation(), openTab(v.helpUrl)) }, "How to fix ↗")),
                v.nodes.map((n, i) =>
                  h(
                    "div",
                    { class: "node" },
                    h(
                      "div",
                      { class: "row between" },
                      h("strong", {}, `${i + 1}. `, h("code", {}, n.target)),
                      scan.tabId !== null && !n.target.includes(" → ") ? h("button", { class: "link small", onclick: (e: Event) => (e.stopPropagation(), void showOnPage(n.target)) }, "Show on page") : null
                    ),
                    h("code", {}, n.html),
                    n.failureSummary ? h("div", { class: "muted", style: "white-space:pre-wrap" }, n.failureSummary) : null
                  )
                ),
                v.nodeCount > v.nodes.length ? h("span", { class: "muted" }, `…and ${v.nodeCount - v.nodes.length} more like these.`) : null
              )
            : null
        );
        return card;
      })
    );
  };

  // Rules already reported as open bugs on this page.
  const findExisting = async () => {
    existing.clear();
    if (project.value) {
      const open = await bugsOnPage(client, project.value, scan.url).catch(() => []);
      for (const v of scan.violations) {
        const match = open.find((b) => b.title.toLowerCase().includes(v.help.toLowerCase().slice(0, 60)));
        if (match) {
          existing.set(v.id, match);
          ticked.delete(v.id);
        }
      }
    }
    paintList();
    refreshButton();
  };
  const siteNote = h("div");
  const checkSite = () => {
    const w = siteWarning(projects.find((p) => p.id === project.value), scan.url);
    clear(siteNote, w ? h("div", { class: "notice warn small" }, `⚠ ${w}`) : null);
  };
  checkSite();
  project.addEventListener("change", () => {
    checkSite();
    void findExisting();
  });
  mode.addEventListener("change", refreshButton);

  fileButton.addEventListener("click", async () => {
    const rules = scan.violations.filter((v) => ticked.has(v.id) && !filed.has(v.id));
    if (!rules.length || !project.value) return;
    if (!confirmSite(projects.find((p) => p.id === project.value), scan.url)) return;
    fileButton.disabled = true;
    clear(status);
    try {
      if (mode.value === "one") {
        fileButton.textContent = "Filing…";
        const bug = await fileOne(client, project.value, rules);
        for (const v of rules) filed.set(v.id, bug);
      } else {
        for (const [i, v] of rules.entries()) {
          fileButton.textContent = `Filing ${i + 1} of ${rules.length}…`;
          filed.set(v.id, await fileRule(client, project.value, v));
          paintList();
        }
      }
      await setSiteProject(scan.url, project.value);
      status.append(h("div", { class: "notice ok" }, `Filed. Each bug has the failing elements, how to fix them and the screenshot with them outlined.`));
    } catch (e) {
      status.append(h("div", { class: "notice bad" }, errorText(e)));
    }
    paintList();
    refreshButton();
  });

  clear(
    right,
    summary(),
    list,
    h(
      "div",
      { class: "file-bar" },
      h("div", { class: "row" }, h("label", { class: "field grow" }, "Project", project), h("label", { class: "field" }, "How", mode)),
      siteNote,
      fileButton,
      status
    )
  );
  await findExisting();
}

async function showOnPage(selector: string): Promise<void> {
  if (scan.tabId === null) return;
  try {
    await chrome.tabs.update(scan.tabId, { active: true });
    await chrome.scripting.executeScript({
      target: { tabId: scan.tabId },
      args: [selector],
      func: (sel: string) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) return alert("That element isn't on the page any more.");
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        const before = el.style.outline;
        const offset = el.style.outlineOffset;
        el.style.outline = "4px solid #e5322d";
        el.style.outlineOffset = "2px";
        setTimeout(() => {
          el.style.outline = before;
          el.style.outlineOffset = offset;
        }, 4000);
      },
    });
  } catch (e) {
    alert(`Couldn't show it: ${errorText(e)}. The page may have been reloaded or closed.`);
  }
}

// ── Bug content ─────────────────────────────────────────────────────────────

const fit = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
const firstLine = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 2).join(" ");
const environment = () => fit([scan.browser, `${scan.viewport.width}×${scan.viewport.height} viewport`, address(scan.url).replace(/^https?:\/\//, "")].join(" · "), 255);
const footer = () => `Page: ${address(scan.url)}\nFound by ${scan.engine} with the ServiceDesk4u ${BROWSER} extension.`;

function ruleText(v: A11yViolation, maxNodes: number): string {
  return [
    `${v.description}`,
    `Rule: ${v.id} (${v.impact ?? "minor"}) · ${wcagOf(v)}`,
    `Failing elements (${v.nodeCount}):`,
    ...v.nodes.slice(0, maxNodes).map((n) => `- ${n.target}${n.failureSummary ? ` — ${fit(firstLine(n.failureSummary), 200)}` : ""}`),
    v.nodeCount > maxNodes ? `- …and ${v.nodeCount - maxNodes} more` : "",
    `How to fix: ${v.helpUrl}`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function fileRule(client: Client, projectId: string, v: A11yViolation): Promise<BugItem> {
  const impact = v.impact ?? "minor";
  let description = `${ruleText(v, 8)}\n\n${footer()}`;
  if (description.length > 3000) description = `${ruleText(v, 3)}\n\n${footer()}`;
  const bug = await client.createBug({
    projectId,
    title: fit(`Accessibility: ${v.help}`, 200),
    description: fit(description, 3000),
    stepsToReproduce: [fit(`Open ${address(scan.url)}`, 500), fit(`Find ${v.nodes[0]?.target ?? "the element"}`, 500), "Check it with the keyboard, a screen reader or the browser's accessibility inspector"],
    expectedBehavior: fit(`Meets ${wcagOf(v)}: ${v.help}.`, 2000),
    actualBehavior: fit(v.nodes[0]?.failureSummary || v.description, 2000),
    environment: environment(),
    severity: SEVERITY[impact],
    priority: PRIORITY[impact],
  });
  await attach(client, bug.id, v, false);
  return bug;
}

async function fileOne(client: Client, projectId: string, rules: A11yViolation[]): Promise<BugItem> {
  const worst = rules.map((v) => v.impact ?? "minor").sort((a, b) => ["critical", "serious", "moderate", "minor"].indexOf(a) - ["critical", "serious", "moderate", "minor"].indexOf(b))[0]!;
  let perRule = 4;
  const build = () => [`${rules.length} accessibility rule${rules.length === 1 ? "" : "s"} failed on this page.`, ...rules.map((v, i) => `${i + 1}. ${v.help}\n${ruleText(v, perRule)}`), footer()].join("\n\n");
  let description = build();
  while (description.length > 3000 && perRule > 1) {
    perRule--;
    description = build();
  }
  const bug = await client.createBug({
    projectId,
    title: fit(`Accessibility: ${rules.length} issue${rules.length === 1 ? "" : "s"} on ${scan.title || address(scan.url)}`, 200),
    description: fit(description, 3000),
    stepsToReproduce: [fit(`Open ${address(scan.url)}`, 500), "Run an accessibility check (axe) on the page"],
    expectedBehavior: "The page meets WCAG 2.2 Level A and AA.",
    actualBehavior: fit(rules.map((v) => `${v.help} (${v.nodeCount})`).join("; "), 2000),
    environment: environment(),
    severity: SEVERITY[worst],
    priority: PRIORITY[worst],
  });
  await attach(client, bug.id, null, true);
  return bug;
}

async function attach(client: Client, bugId: string, v: A11yViolation | null, all: boolean): Promise<void> {
  const shot = await screenshotFor(v, all);
  const files: { name: string; blob: Blob }[] = [];
  if (shot) files.push({ name: v ? `a11y-${v.id}.png` : "a11y-issues.png", blob: shot });
  const details = (v ? [v] : scan.violations.filter((x) => ticked.has(x.id))).map((x) => ({ ...x, nodes: x.nodes.map(({ rect: _r, ...n }) => n) }));
  files.push({ name: "a11y-results.json", blob: new Blob([JSON.stringify({ page: address(scan.url), engine: scan.engine, checkedAt: new Date(scan.createdAt).toISOString(), violations: details }, null, 2)], { type: "application/json" }) });
  await client.uploadBugAttachments(bugId, files).catch(() => undefined);
}
