// src/layout/layout.ts
// layout.html#<check id>: the results of a responsive layout check. One tab
// per width, showing how many problems it has, with "Check again" for that
// width; that width's stitched screenshot with the selected problem's
// elements outlined and numbered (the dashed line is the screen's edge when
// the page is wider); each problem with what's wrong with each element and
// "Show on page", which shows the page at the problem's width. A filmstrip of
// every width with its problems marked can be downloaded and is attached to
// filed bugs. Pick the problems to file: one bug per problem (with that
// width's screenshot, outlined) or one bug for all of them. Problems already
// reported as open bugs on this page are flagged and left unticked. Filing
// works like the accessibility check (a11y.ts).
import { BROWSER } from "../shared/browser";
import { type Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { getItem } from "../shared/captureStore";
import { send } from "../shared/messages";
import { $, clear, h, openTab } from "../shared/dom";
import { PHONE_BELOW, endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { confirmSite, siteWarning } from "../shared/projectPlaces";
import { bugsOnPage, setSiteProject, siteProject } from "../shared/siteProject";
import type { A11yImpact, BugItem, BugPriority, BugSeverity, LayoutProblem, LayoutProblemKind, LayoutScan, LayoutWidth, Project } from "../shared/types";
import { bugPath } from "../shared/work";

const SEVERITY: Record<A11yImpact, BugSeverity> = { critical: "Critical", serious: "Major", moderate: "Minor", minor: "Trivial" };
const PRIORITY: Record<A11yImpact, BugPriority> = { critical: "High", serious: "Medium", moderate: "Low", minor: "Low" };
const IMPACTS: A11yImpact[] = ["critical", "serious", "moderate", "minor"];
const BOX = ["#e5322d", "#2563eb", "#16a34a", "#f59e0b", "#9333ea"];
const KIND: Record<LayoutProblemKind, string> = {
  hscroll: "Sideways scroll",
  overflow: "Spills out",
  "clipped-text": "Text cut off",
  wrap: "Wrapping",
  unreachable: "Can't reach",
  overlap: "Overlap",
  nav: "Navigation",
  missing: "Disappears",
  viewport: "Not mobile-ready",
};
const IMPACT_COLOR: Record<A11yImpact, string> = { critical: "#b91c1c", serious: "#ea580c", moderate: "#ca8a04", minor: "#6b7280" };
const EXPECTED: Record<LayoutProblemKind, (w: number) => string> = {
  hscroll: (w) => `At ${w}px the page fits the screen: nothing sticks out past the edge and there's no sideways scrolling.`,
  overflow: () => "Every element fits inside its container.",
  "clipped-text": () => "All text can be read, or is visibly shortened with “…”.",
  wrap: () => "Button, link and tab labels stay on one line, or wrap without breaking the layout.",
  unreachable: () => "Every button, link and field can be seen and clicked.",
  overlap: () => "Controls don't overlap: each can be clicked on its own.",
  nav: () => "Every menu link can be reached, through a menu button when the menu is collapsed.",
  missing: () => "The same content and actions are available at every width, or hiding them is intentional.",
  viewport: (w) => `On a ${w}px phone the page is laid out ${w}px wide (width=device-width), not shrunk from a desktop layout.`,
};

let scan: LayoutScan;
let width: LayoutWidth;
let selected: LayoutProblem | null = null;
const images = new Map<number, ImageBitmap>();
const canvas = h("canvas");
const ticked = new Set<string>();
const filed = new Map<string, BugItem>();
const existing = new Map<string, BugItem>();
let paintRight: () => void = () => undefined;
let rechecking: number | null = null; // the width being checked again
let recheckNote: HTMLElement | null = null;
const attachStrip = h("input", { type: "checkbox", checked: true });

void start();

// The check from storage, with its screenshots decoded. Ticks the serious
// problems the first time each is seen.
async function load(): Promise<boolean> {
  const found = await getItem<LayoutScan>("layouts", location.hash.slice(1)).catch(() => undefined);
  if (!found) return false;
  const seen = new Set(scan ? problems().map((p) => p.id) : []);
  scan = found;
  for (const p of problems()) if (!seen.has(p.id) && (p.impact === "critical" || p.impact === "serious") && !p.id.endsWith(":more-overlaps")) ticked.add(p.id);
  for (const image of images.values()) image.close();
  images.clear();
  await Promise.all(
    scan.widths.map(async (w) => {
      const image = w.screenshot ? await createImageBitmap(w.screenshot).catch(() => null) : null;
      if (image) images.set(w.width, image);
    })
  );
  return true;
}

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;
  if (!(await load())) {
    clear($("#right"), h("div", { class: "notice bad" }, "This check has expired. Run it again from the extension's icon."));
    return;
  }
  $("#page").textContent = `${scan.title ? `${scan.title} — ` : ""}${address(scan.url)}`;
  document.title = `Layout: ${scan.title || address(scan.url)} · ServiceDesk4u`;
  // Start on the narrowest width with problems.
  width = scan.widths.find((w) => w.problems.length) ?? scan.widths[0]!;
  selected = width.problems[0] ?? null;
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

const problems = () => scan.widths.flatMap((w) => w.problems);
const widthOf = (n: number) => scan.widths.find((w) => w.width === n);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const address = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
};
const worst = (list: LayoutProblem[]): A11yImpact | null => IMPACTS.find((i) => list.some((p) => p.impact === i)) ?? null;

function select(w: LayoutWidth, p: LayoutProblem | null): void {
  width = w;
  selected = p;
  renderLeft();
  paintRight();
}

// ── The selected width's screenshot, with problems outlined ────────────────

// The screen's right edge, when the page is wider than it: a dashed line.
function screenEdge(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: LayoutWidth, left: number, top: number, scale: number, height: number): void {
  const edge = w.viewportWidth ?? w.width;
  if (w.shotWidth <= edge) return;
  const x = left + edge * scale;
  ctx.save();
  ctx.strokeStyle = "#e5322d";
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.setLineDash([10 * scale, 6 * scale]);
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, top + height);
  ctx.stroke();
  ctx.fillStyle = "#e5322d";
  ctx.font = `bold ${Math.max(10, 12 * scale)}px system-ui`;
  ctx.fillText(`← ${edge}px screen`, x + 6 * scale, top + Math.max(12, 16 * scale));
  ctx.restore();
}

// Draws the screenshot `p` is outlined on (or `w`'s, with every ticked
// problem of that width when `p` is null).
function draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: LayoutWidth, p: LayoutProblem | null): boolean {
  const shotOf = widthOf(p?.shotOf ?? w.width) ?? w;
  const image = images.get(shotOf.width);
  if (!image) return false;
  ctx.drawImage(image, 0, 0);
  const scale = image.width / (shotOf.shotWidth || image.width);
  screenEdge(ctx, shotOf, 0, 0, scale, image.height);
  const list = p ? [p] : w.problems.filter((x) => ticked.has(x.id) && !x.shotOf);
  list.forEach((problem, pi) => {
    problem.nodes.forEach((n, i) => {
      if (!n.rect || n.rect.y * scale > image.height) return;
      const color = BOX[(p ? i : pi) % BOX.length]!;
      const x = n.rect.x * scale, y = n.rect.y * scale, bw = n.rect.w * scale, bh = n.rect.h * scale;
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.strokeStyle = color;
      ctx.fillStyle = `${color}22`;
      ctx.fillRect(x, y, bw, bh);
      ctx.strokeRect(x, y, bw, bh);
      if (p) {
        const r = 10 * scale;
        const cx = Math.max(r, x), cy = Math.max(r, y);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = `bold ${11 * scale}px system-ui`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(i + 1), cx, cy + 0.5);
        ctx.textAlign = "start";
        ctx.textBaseline = "alphabetic";
      }
    });
  });
  return true;
}

function renderLeft(): void {
  const left = $("#left");
  const tabs = h(
    "div",
    { class: "widths" },
    scan.widths.map((w) => {
      const level = worst(w.problems);
      return h(
        "button",
        { class: `width${w === width ? " active" : ""}`, title: w.error ? `Not checked: ${w.error}` : `${plural(w.problems.length, "problem")} at ${w.width}px`, onclick: () => select(w, w.problems[0] ?? null) },
        h("strong", {}, `${w.width}px`),
        w.error ? h("span", { class: "impact minor" }, "not checked") : w.problems.length ? h("span", { class: `impact ${level}` }, String(w.problems.length)) : h("span", { class: "ok-mark" }, "✓")
      );
    })
  );
  const tools = h(
    "div",
    { class: "row between small" },
    h(
      "span",
      { class: "muted" },
      `${width.width}px${width.phone ? " as a phone or tablet" : ""}, checked ${new Date(width.checkedAt ?? scan.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
    ),
    h(
      "span",
      { class: "row", style: "gap:6px" },
      scan.tabId !== null
        ? h(
            "button",
            { class: "small", disabled: rechecking !== null, title: `Check the page at ${width.width}px again, after a fix, and update this report`, onclick: () => void recheck(width.width) },
            rechecking === width.width ? `Checking ${width.width}px…` : `↻ Check ${width.width}px again`
          )
        : null,
      h("button", { class: "small", disabled: !images.size, title: "Every width side by side, with its problems marked", onclick: () => void downloadStrip() }, "⬇ Filmstrip")
    )
  );
  recheckNote ??= h("div");
  const shotOf = widthOf(selected?.shotOf ?? width.width) ?? width;
  const image = images.get(shotOf.width);
  if (!image) {
    clear(left, tabs, tools, recheckNote, h("div", { class: "notice info" }, width.error ? `${width.width}px couldn't be checked: ${width.error}` : "No screenshot was taken at this width, so the problems can't be outlined. Use “Show on page” instead."));
    return;
  }
  canvas.width = image.width;
  canvas.height = image.height;
  draw(canvas.getContext("2d")!, width, selected);
  const shot = h("div", { class: "shot" }, canvas);
  const outlined = selected?.nodes.filter((n) => n.rect && n.rect.y < shotOf.shotHeight).length ?? 0;
  const caption = selected
    ? [
        selected.shotOf ? `Outlined on the ${selected.shotOf}px screenshot, where ${selected.nodes.length === 1 ? "it still shows" : "they still show"}. ` : "",
        selected.nodes.length
          ? outlined
            ? `${outlined} of ${plural(selected.nodeCount, "element")} outlined.${outlined < selected.nodeCount ? " The rest are further down the page or not listed." : ""}`
            : "None of these are in the screenshot (it covers the top of the page)."
          : "Nothing to outline: this is about the whole page.",
      ].join("")
    : width.problems.length
      ? "Pick a problem to outline it."
      : `Nothing to fix at ${width.width}px.`;
  clear(left, tabs, tools, recheckNote, shot, h("p",{ class: "muted small" }, caption, ` Screenshot: ${shotOf.width}px wide, ${shotOf.shotHeight < shotOf.pageHeight ? `the top ${shotOf.shotHeight}px of a ${shotOf.pageHeight}px page` : "the whole page"}.`));
  // Scroll the picture to the first outlined element.
  const first = selected?.nodes.find((n) => n.rect)?.rect;
  requestAnimationFrame(() => {
    const k = canvas.clientWidth / canvas.width;
    shot.scrollTop = first ? Math.max(0, first.y * k - 60) : 0;
  });
}

async function screenshotFor(w: LayoutWidth, p: LayoutProblem | null): Promise<Blob | null> {
  const image = images.get(p?.shotOf ?? w.width);
  if (!image) return null;
  const c = new OffscreenCanvas(image.width, image.height);
  if (!draw(c.getContext("2d")!, w, p)) return null;
  return c.convertToBlob({ type: "image/png" });
}

// ── Checking one width again ────────────────────────────────────────────────

// After a fix: the background checks that width on the page's tab again
// (switching to it, as the page has to be on screen), updates the check, and
// comes back here. What was ticked and filed stays.
async function recheck(w: number): Promise<void> {
  rechecking = w;
  recheckNote ??= h("div");
  clear(recheckNote, h("div", { class: "notice info small" }, h("span", { class: "spinner" }), ` Checking ${w}px on the page's tab. It comes back here when it's done.`));
  renderLeft();
  const reply = await send({ type: "layout:recheck", scanId: scan.id, width: w });
  rechecking = null;
  if (!reply.ok) {
    clear(recheckNote, h("div", { class: "notice bad small" }, reply.error ?? "The check didn't run."));
    renderLeft();
    return;
  }
  const before = width.problems.length;
  await load();
  width = widthOf(w) ?? scan.widths[0]!;
  selected = width.problems.find((p) => p.id === selected?.id) ?? width.problems[0] ?? null;
  const after = width.problems.length;
  clear(recheckNote, h("div", { class: "notice ok small" }, `Checked ${w}px again: ${plural(after, "problem")}${after < before ? `, ${before - after} fewer than before` : after > before ? `, ${after - before} more than before` : ""}.`));
  renderLeft();
  paintRight();
}

// ── Filmstrip: every width side by side, problems marked ───────────────────

const CROP_SCREENS = 2; // how much of each width's page the filmstrip shows
async function filmstrip(): Promise<Blob | null> {
  const frames = scan.widths.filter((w) => images.has(w.width) && w.shotWidth);
  if (!frames.length) return null;
  const crop = (w: LayoutWidth) => Math.min(w.shotHeight, w.height * CROP_SCREENS);
  const tallest = Math.max(...frames.map(crop));
  const s = Math.min(1, 900 / tallest);
  const PAD = 24, GAP = 24, TITLE = 44, HEAD = 40, FOOT = 30;
  const frameW = (w: LayoutWidth) => Math.round(w.shotWidth * s);
  const stripW = PAD * 2 + frames.reduce((n, w) => n + frameW(w), 0) + GAP * (frames.length - 1);
  const stripH = PAD + TITLE + HEAD + Math.round(tallest * s) + FOOT + PAD;
  const c = new OffscreenCanvas(Math.max(stripW, 640), stripH);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#111827";
  ctx.font = "bold 18px system-ui";
  ctx.fillText(fit(`${scan.title || address(scan.url)}`, 90), PAD, PAD + 18);
  ctx.font = "13px system-ui";
  ctx.fillStyle = "#6b7280";
  ctx.fillText(`${address(scan.url)} · checked ${new Date(scan.createdAt).toLocaleString()} · ServiceDesk4u responsive layout check`, PAD, PAD + 38);
  let x = PAD;
  const top = PAD + TITLE;
  for (const w of frames) {
    const image = images.get(w.width)!;
    const k = image.width / w.shotWidth;
    const ch = crop(w);
    const fw = frameW(w);
    const own = w.problems.filter((p) => !p.shotOf);
    const level = worst(w.problems);
    // Header: the width, and how many problems, coloured by the worst.
    ctx.fillStyle = "#111827";
    ctx.font = "bold 16px system-ui";
    ctx.fillText(`${w.width}px${w.phone ? " 📱" : ""}`, x, top + 18);
    ctx.font = "bold 13px system-ui";
    ctx.fillStyle = w.error ? "#6b7280" : level ? IMPACT_COLOR[level] : "#16a34a";
    ctx.fillText(w.error ? "not checked" : w.problems.length ? plural(w.problems.length, "problem") : "✓ no problems", x, top + 34);
    const y0 = top + HEAD;
    ctx.drawImage(image, 0, 0, image.width, ch * k, x, y0, fw, ch * s);
    ctx.strokeStyle = "#d1d5db";
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 0.5, y0 - 0.5, fw + 1, ch * s + 1);
    screenEdge(ctx, w, x, y0, s, ch * s);
    // Every problem's elements, coloured by impact, worst drawn last (on top).
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y0, fw, ch * s);
    ctx.clip();
    for (const p of [...own].reverse()) {
      ctx.strokeStyle = IMPACT_COLOR[p.impact];
      ctx.fillStyle = `${IMPACT_COLOR[p.impact]}22`;
      ctx.lineWidth = 2;
      for (const n of p.nodes) {
        if (!n.rect || n.rect.y > ch) continue;
        ctx.fillRect(x + n.rect.x * s, y0 + n.rect.y * s, n.rect.w * s, n.rect.h * s);
        ctx.strokeRect(x + n.rect.x * s, y0 + n.rect.y * s, n.rect.w * s, n.rect.h * s);
      }
    }
    ctx.restore();
    const below = own.reduce((n, p) => n + p.nodes.filter((nd) => nd.rect && nd.rect.y > ch).length, 0);
    if (below) {
      ctx.fillStyle = "#6b7280";
      ctx.font = "12px system-ui";
      ctx.fillText(`+${below} further down`, x, y0 + ch * s + 16);
    }
    x += fw + GAP;
  }
  // Legend.
  let lx = PAD;
  const ly = stripH - PAD - 4;
  ctx.font = "12px system-ui";
  for (const i of IMPACTS) {
    ctx.fillStyle = IMPACT_COLOR[i];
    ctx.fillRect(lx, ly - 10, 12, 12);
    ctx.fillStyle = "#374151";
    ctx.fillText(i, lx + 16, ly);
    lx += 16 + ctx.measureText(i).width + 18;
  }
  ctx.fillStyle = "#6b7280";
  ctx.fillText(`Each width shows the top ${CROP_SCREENS} screens of the page. The dashed line is the screen's edge.`, lx + 6, ly);
  const png = await c.convertToBlob({ type: "image/png" });
  // The server takes files up to 10 MB.
  return png.size < 8_000_000 ? png : c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}

async function downloadStrip(): Promise<void> {
  const blob = await filmstrip();
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const host = (() => {
    try {
      return new URL(scan.url).hostname;
    } catch {
      return "page";
    }
  })();
  h("a", { href: url, download: `layout-filmstrip-${host}.${blob.type === "image/png" ? "png" : "jpg"}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ── Results and filing ───────────────────────────────────────────────────────

function summary(): HTMLElement {
  const all = problems();
  const bad = scan.widths.filter((w) => w.problems.length);
  const checked = scan.widths.filter((w) => !w.error);
  return h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "score" },
      h(
        "div",
        {},
        h("strong", {}, all.length ? `${plural(all.length, "problem")} at ${bad.map((w) => `${w.width}`).join(", ")}px` : "No layout problems found 🎉"),
        h("div", { class: "muted small" }, `Checked at ${checked.map((w) => w.width).join(", ")}px wide${scan.phone ? ` (under ${PHONE_BELOW}px as a phone or tablet)` : ""} · ${scan.browser}`),
        scan.widths.some((w) => w.error) ? h("div", { class: "muted small" }, `Not checked: ${scan.widths.filter((w) => w.error).map((w) => `${w.width}px (${w.error})`).join("; ")}`) : null
      )
    ),
    h(
      "div",
      { class: "summary" },
      scan.widths.map((w) => {
        const level = worst(w.problems);
        return h(
          "button",
          { class: `stat ${level ?? "none"}${w === width ? " active" : ""}`, onclick: () => select(w, w.problems[0] ?? null) },
          h("div", { class: "n" }, w.error ? "–" : String(w.problems.length)),
          h("div", { class: "small muted" }, `${w.width}px`)
        );
      })
    )
  );
}

async function renderRight(client: Client): Promise<void> {
  const right = $("#right");
  if (!problems().length) {
    paintRight = () => clear(right, summary(), h("div", { class: "notice ok" }, "Nothing stuck out, overlapped, got cut off or disappeared at these widths. Automated checks don't see everything: a quick look at each width is still worth it."));
    paintRight();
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
  const mode = h("select", {}, h("option", { value: "each" }, "One bug per problem"), h("option", { value: "one" }, "One bug for all of them"));
  const fileButton = h("button", { class: "primary block" });
  const status = h("div", { class: "stack" });
  const head = h("div");
  const list = h("div", { class: "stack" });
  const { appUrl } = await endpoints();

  const refreshButton = () => {
    const n = [...ticked].filter((id) => !filed.has(id)).length;
    fileButton.disabled = !n || !project.value;
    fileButton.textContent = !project.value ? "Choose a project to file bugs" : n === 0 ? "Tick the problems to file" : mode.value === "one" ? `File 1 bug for ${plural(n, "problem")}` : `File ${plural(n, "bug")}`;
  };

  paintRight = () => {
    const ticks = problems().filter((p) => ticked.has(p.id) && !filed.has(p.id)).length;
    clear(head, summary(), h("div", { class: "row between small" }, h("strong", {}, width.error ? `${width.width}px wasn't checked` : `${plural(width.problems.length, "problem")} at ${width.width}px`), h("span", { class: "muted" }, `${ticks} ticked across all widths`)));
    clear(
      list,
      width.error ? h("div", { class: "notice warn" }, width.error) : null,
      !width.error && !width.problems.length ? h("div", { class: "notice ok" }, `Nothing to fix at ${width.width}px.`) : null,
      width.problems.map((p) => {
        const done = filed.get(p.id);
        const dup = existing.get(p.id);
        const box = h("input", { type: "checkbox", checked: ticked.has(p.id), disabled: Boolean(done) || p.id.endsWith(":more-overlaps"), title: "File this one" });
        box.addEventListener("click", (e) => e.stopPropagation());
        box.addEventListener("change", () => {
          if (box.checked) ticked.add(p.id);
          else ticked.delete(p.id);
          refreshButton();
          paintRight();
          if (!selected) renderLeft();
        });
        return h(
          "div",
          {
            class: `rule${selected?.id === p.id ? " selected" : ""}${done ? " filed" : ""}`,
            onclick: () => select(width, p),
          },
          h(
            "div",
            { class: "head" },
            box,
            h(
              "div",
              { class: "grow stack", style: "gap:4px" },
              h("div", { class: "row between" }, h("strong", {}, p.title), h("span", { class: `impact ${p.impact}` }, p.impact)),
              h("span", { class: "muted small" }, `${KIND[p.kind]} · ${p.width}px · ${plural(p.nodeCount, "element")}`),
              done ? h("a", { class: "small", onclick: () => openTab(`${appUrl}${bugPath(done.projectId, done.id)}`) }, `✅ Filed as ${done.referenceCode}`) : null,
              !done && dup ? h("a", { class: "small", style: "color:var(--warn)", onclick: (e: Event) => (e.stopPropagation(), openTab(`${appUrl}${bugPath(dup.projectId, dup.id)}`)) }, `Already open: ${dup.referenceCode} ${dup.title}`) : null
            )
          ),
          selected?.id === p.id
            ? h(
                "div",
                { class: "stack small", style: "gap:6px" },
                h("div", {}, p.detail),
                p.nodes.map((n, i) =>
                  h(
                    "div",
                    { class: "node" },
                    h(
                      "div",
                      { class: "row between" },
                      h("strong", {}, `${i + 1}. ${n.label}`),
                      scan.tabId !== null ? h("button", { class: "link small", onclick: (e: Event) => (e.stopPropagation(), void showOnPage(n.selector, p.shotOf ?? p.width, e.currentTarget as HTMLButtonElement)) }, "Show on page") : null
                    ),
                    h("div", {}, n.note),
                    h("code", {}, n.selector)
                  )
                ),
                p.nodeCount > p.nodes.length ? h("span", { class: "muted" }, `…and ${p.nodeCount - p.nodes.length} more like these.`) : null
              )
            : null
        );
      })
    );
  };

  // Problems already reported as open bugs on this page.
  const findExisting = async () => {
    existing.clear();
    if (project.value) {
      const open = await bugsOnPage(client, project.value, scan.url).catch(() => []);
      for (const p of problems()) {
        const title = bugTitle(p).toLowerCase().slice(0, 60);
        const match = open.find((b) => b.title.toLowerCase().includes(title));
        if (match) {
          existing.set(p.id, match);
          ticked.delete(p.id);
        }
      }
    }
    paintRight();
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
    const picked = problems().filter((p) => ticked.has(p.id) && !filed.has(p.id));
    if (!picked.length || !project.value) return;
    if (!confirmSite(projects.find((p) => p.id === project.value), scan.url)) return;
    fileButton.disabled = true;
    clear(status);
    try {
      if (mode.value === "one") {
        fileButton.textContent = "Filing…";
        const bug = await fileAll(client, project.value, picked);
        for (const p of picked) filed.set(p.id, bug);
      } else {
        for (const [i, p] of picked.entries()) {
          fileButton.textContent = `Filing ${i + 1} of ${picked.length}…`;
          filed.set(p.id, await fileProblem(client, project.value, p));
          paintRight();
        }
      }
      await setSiteProject(scan.url, project.value);
      status.append(h("div", { class: "notice ok" }, "Filed. Each bug has the width, the elements and what's wrong with them, and the screenshot with them outlined."));
    } catch (e) {
      status.append(h("div", { class: "notice bad" }, errorText(e)));
    }
    paintRight();
    refreshButton();
  });

  clear(
    right,
    head,
    list,
    h(
      "div",
      { class: "file-bar" },
      h("div", { class: "row" }, h("label", { class: "field grow" }, "Project", project), h("label", { class: "field" }, "How", mode)),
      h("label", { class: "row small", style: "gap:6px;font-weight:400" }, attachStrip, "Attach a filmstrip of every width"),
      siteNote,
      fileButton,
      status
    )
  );
  await findExisting();
}

// Switches to the page and shows it at the width the problem was found at
// (or the width it's outlined on), with the element outlined. The page goes
// back to normal when you switch tabs again, or after a minute.
async function showOnPage(selector: string, at: number, button: HTMLButtonElement): Promise<void> {
  if (scan.tabId === null) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = `Showing at ${at}px…`;
  const widthAt = widthOf(at);
  const reply = await send({ type: "layout:show", tabId: scan.tabId, width: at, phone: widthAt?.phone ?? false, selector }).catch((e: unknown) => ({ ok: false, error: errorText(e) }));
  button.disabled = false;
  button.textContent = label;
  if (!reply.ok) alert(`Couldn't show it: ${reply.error ?? "the page may have been reloaded or closed"}`);
}

// ── Bug content ─────────────────────────────────────────────────────────────

const fit = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
const bugTitle = (p: LayoutProblem) => `Layout at ${p.width}px: ${p.title}`;
const widthsChecked = () => scan.widths.map((w) => w.width).join(", ");
const environment = (widths: number[]) => fit([scan.browser, `${widths.map((w) => `${w}px${widthOf(w)?.phone ? " phone" : ""}`).join(", ")} wide viewport (emulated)`, address(scan.url).replace(/^https?:\/\//, "")].join(" · "), 255);
const footer = () => `Page: ${address(scan.url)}\nFound by the ServiceDesk4u ${BROWSER} extension's responsive layout check (widths ${widthsChecked()}px).`;

function problemText(p: LayoutProblem, maxNodes: number): string {
  const w = widthOf(p.width);
  return [
    p.detail,
    `Width: ${p.width}px (viewport ${w?.height ?? "?"}px tall)${p.shotOf ? ` · outlined on the ${p.shotOf}px screenshot` : ""}`,
    p.nodeCount ? `Elements (${p.nodeCount}):` : "",
    ...p.nodes.slice(0, maxNodes).map((n) => `- ${n.label} — ${fit(n.note, 200)}\n  ${fit(n.selector, 200)}`),
    p.nodeCount > Math.min(maxNodes, p.nodes.length) ? `- …and ${p.nodeCount - Math.min(maxNodes, p.nodes.length)} more` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function fileProblem(client: Client, projectId: string, p: LayoutProblem): Promise<BugItem> {
  let description = `${problemText(p, 8)}\n\n${footer()}`;
  if (description.length > 3000) description = `${problemText(p, 3)}\n\n${footer()}`;
  const first = p.nodes[0];
  const bug = await client.createBug({
    projectId,
    title: fit(bugTitle(p), 200),
    description: fit(description, 3000),
    stepsToReproduce: [
      fit(`Open ${address(scan.url)}`, 500),
      widthOf(p.width)?.phone ? `Open it on a phone ${p.width}px wide (or DevTools' device toolbar at ${p.width}px with a phone selected)` : `Make the browser window ${p.width}px wide (or use DevTools' device toolbar at ${p.width}px)`,
      fit(first ? `Look at ${first.label} (${first.selector})` : "Scroll sideways along the page", 500),
    ],
    expectedBehavior: fit(EXPECTED[p.kind](p.width), 2000),
    actualBehavior: fit(first ? `${p.title}. ${first.note}.` : p.title, 2000),
    environment: environment([p.width]),
    severity: SEVERITY[p.impact],
    priority: PRIORITY[p.impact],
  });
  await attach(client, bug.id, [p], true);
  return bug;
}

async function fileAll(client: Client, projectId: string, picked: LayoutProblem[]): Promise<BugItem> {
  const top = worst(picked) ?? "minor";
  const widths = [...new Set(picked.map((p) => p.width))].sort((a, b) => a - b);
  let perProblem = 4;
  const build = () => [`${plural(picked.length, "layout problem")} on this page at ${widths.join(", ")}px.`, ...picked.map((p, i) => `${i + 1}. ${bugTitle(p)}\n${problemText(p, perProblem)}`), footer()].join("\n\n");
  let description = build();
  while (description.length > 3000 && perProblem > 1) {
    perProblem--;
    description = build();
  }
  const bug = await client.createBug({
    projectId,
    title: fit(`Layout: ${plural(picked.length, "problem")} at ${widths.join(", ")}px on ${scan.title || address(scan.url)}`, 200),
    description: fit(description, 3000),
    stepsToReproduce: [fit(`Open ${address(scan.url)}`, 500), `Make the browser window ${widths.join("px, then ")}px wide (or use DevTools' device toolbar)`, "Look at the outlined elements in the attached screenshots"],
    expectedBehavior: "The page fits and works at every width: nothing scrolls sideways, overlaps, gets cut off or disappears.",
    actualBehavior: fit(picked.map((p) => `${p.width}px: ${p.title}`).join("; "), 2000),
    environment: environment(widths),
    severity: SEVERITY[top],
    priority: PRIORITY[top],
  });
  await attach(client, bug.id, picked, false);
  return bug;
}

// One outlined screenshot per problem (filed one by one) or per width (all
// together), and the details as JSON.
async function attach(client: Client, bugId: string, picked: LayoutProblem[], single: boolean): Promise<void> {
  const files: { name: string; blob: Blob }[] = [];
  if (single) {
    const p = picked[0]!;
    const shot = await screenshotFor(widthOf(p.width)!, p);
    if (shot) files.push({ name: `layout-${p.width}px-${p.kind}.png`, blob: shot });
  } else {
    for (const w of scan.widths) {
      const here = picked.filter((p) => p.width === w.width);
      if (!here.length) continue;
      const shot = await screenshotFor(w, here.length === 1 ? here[0]! : null);
      if (shot) files.push({ name: `layout-${w.width}px.png`, blob: shot });
    }
  }
  if (attachStrip.checked) {
    const strip = await filmstrip().catch(() => null);
    if (strip) files.push({ name: `layout-filmstrip.${strip.type === "image/png" ? "png" : "jpg"}`, blob: strip });
  }
  const details = {
    page: address(scan.url),
    checkedAt: new Date(scan.createdAt).toISOString(),
    browser: scan.browser,
    phone: scan.phone,
    widths: scan.widths.map(({ screenshot: _s, problems: _p, raw: _r, ...w }) => w),
    problems: picked,
  };
  files.push({ name: "layout-results.json", blob: new Blob([JSON.stringify(details, null, 2)], { type: "application/json" }) });
  await client.uploadBugAttachments(bugId, files).catch(() => undefined);
}
