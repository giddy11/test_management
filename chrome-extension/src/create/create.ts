// src/create/create.ts
// create.html#<draft id>: turn something you selected on a page (or just an
// idea) into a feature request or an IT request.
//
//   Feature request — pick the project, describe the idea (the selection is
//   the start), let the AI write it up properly, check for similar requests,
//   send it with the page linked (POST /feature-requests).
//
//   IT request — describe what you need in your own words; the AI picks the
//   right catalog item and fills in its form (POST /service-desk/ai/intake);
//   check it, add anything missing and submit (POST /service-desk/requests).
import { Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { deleteDraft, takeDraft } from "../shared/captureStore";
import { $, clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { setSiteProject, siteProject } from "../shared/siteProject";
import { evidenceBlock } from "./evidence";
import type { CatalogCategory, CatalogField, CatalogItem, Draft, FeatureDraft, IntakeSuggestion, Project, RequestPriority, SimilarTicket } from "../shared/types";

const main = $("#main");
const PROJECT_KEY = "sidepanel:project";
let draft: Draft;
let dirty = false;
let sent = false;

window.addEventListener("beforeunload", (e) => {
  if (dirty && !sent) e.preventDefault();
});

void start();

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;

  // #<id> for a saved draft; #feature / #it for a blank one (popup buttons).
  const hash = decodeURIComponent(location.hash.slice(1));
  const saved = hash && hash !== "feature" && hash !== "it" ? await takeDraft(hash).catch(() => undefined) : undefined;
  draft = saved ?? { id: "", kind: hash === "it" ? "it" : "feature", selection: "", url: "", title: "", createdAt: Date.now() };
  const heading = draft.kind === "it" ? "New IT request" : "New feature request";
  $("#heading").textContent = heading;
  document.title = `${heading} · ServiceDesk4u`;

  let signedIn: boolean | null = null;
  const route = async () => {
    const client = await getClient();
    if (Boolean(client) === signedIn) return;
    signedIn = Boolean(client);
    if (!client) clear(main, await signInForm(() => void route()));
    else if (draft.kind === "it") await buildIt(client);
    else await buildFeature(client);
  };
  onAuthChanged(() => void route());
  await route();
}

function sourceBlock(): HTMLElement | null {
  if (!draft.selection && !draft.url) return null;
  return h(
    "div",
    { class: "stack" },
    draft.selection ? h("div", { class: "source small" }, draft.selection) : null,
    draft.url && /^https?:/.test(draft.url) ? h("span", { class: "muted small ellipsis" }, "From ", h("a", { onclick: () => openTab(draft.url) }, draft.title || draft.url)) : null
  );
}

function markDirty(...els: HTMLElement[]): void {
  for (const el of els) el.addEventListener("input", () => (dirty = true));
}

function showDone(heading: string, url: string, note?: string): void {
  sent = true;
  if (draft.id) void deleteDraft(draft.id).catch(() => undefined);
  clear(
    main,
    h(
      "div",
      { class: "done" },
      h("div", { class: "big" }, "✅"),
      h("h2", {}, heading),
      note ? h("div", { class: "notice warn" }, note) : null,
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => openTab(url) }, "Open in ServiceDesk4u"), h("button", { onclick: () => chrome.tabs.getCurrent((t) => t?.id !== undefined && void chrome.tabs.remove(t.id)) }, "Close"))
    )
  );
}

// ── Feature request ──────────────────────────────────────────────────────────

async function buildFeature(client: Client): Promise<void> {
  clear(main, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your projects…"));
  let projects: Project[];
  try {
    projects = await client.listProjects();
  } catch (e) {
    clear(main, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => void buildFeature(client) }, "Try again"));
    return;
  }
  if (!projects.length) {
    clear(main, h("p", { class: "muted" }, "You're not in any project yet, so there's nowhere to send a feature request."));
    return;
  }
  const { appUrl } = await endpoints();
  const onSite = await siteProject(draft.url);
  const remembered = (await chrome.storage.local.get(PROJECT_KEY))[PROJECT_KEY] as string | undefined;
  const project = h("select", {}, projects.map((p) => h("option", { value: p.id }, p.name)));
  project.value = [onSite, remembered].find((id) => id && projects.some((p) => p.id === id)) ?? projects[0]!.id;
  project.addEventListener("change", () => void chrome.storage.local.set({ [PROJECT_KEY]: project.value }));

  const rough = h("textarea", { rows: 4, maxlength: 3000, placeholder: "What would you like, and why? A sentence or two is enough." });
  rough.value = draft.selection ? `About this: "${draft.selection.slice(0, 1500)}"\n\n` : "";
  const title = h("input", { type: "text", maxlength: 200 });
  const category = h("input", { type: "text", maxlength: 50, placeholder: "e.g. Reporting, Usability" });
  const description = h("textarea", { rows: 10, maxlength: 3000 });
  const includeLink = h("input", { type: "checkbox", checked: /^https?:/.test(draft.url) });
  markDirty(rough, title, category, description);
  // Screenshots and a screen recording, uploaded once the request exists.
  const evidence = evidenceBlock(() => (dirty = true));

  // AI write-up, with follow-up questions answered in place.
  const aiStatus = h("div", { class: "stack" });
  const aiButton = h("button", { class: "primary" }, "✨ Write it up with AI");
  let questions: { question: string; input: HTMLInputElement }[] = [];
  const runAi = async () => {
    if (!rough.value.trim() && !title.value.trim()) {
      rough.focus();
      return;
    }
    aiButton.disabled = true;
    aiButton.textContent = "Writing…";
    try {
      const answers = questions.filter((q) => q.input.value.trim()).map((q) => ({ question: q.question.slice(0, 300), answer: q.input.value.trim().slice(0, 1000) }));
      const result: FeatureDraft = await client.draftFeature({
        projectId: project.value,
        roughDescription: rough.value.trim().slice(0, 3000),
        ...(answers.length ? { answers } : {}),
        form: { title: title.value.trim() || undefined, description: description.value.trim() || undefined, category: category.value.trim() || undefined },
      });
      title.value = result.title.slice(0, 200);
      if (result.category) category.value = result.category.slice(0, 50);
      description.value = result.description.slice(0, 3000);
      for (const [name, el] of [["title", title], ["category", category], ["description", description]] as const) el.closest("label")?.classList.toggle("ai-check", result.needsConfirmation.includes(name));
      void checkSimilar();
      questions = result.followUpQuestions.map((q) => ({ question: q, input: h("input", { type: "text", maxlength: 1000 }) }));
      clear(
        aiStatus,
        result.evidenceSuggestion ? h("div", { class: "small" }, "💡 ", result.evidenceSuggestion) : null,
        questions.length
          ? [h("strong", { class: "small" }, "A few questions would make it better:"), questions.map((q) => h("label", { class: "field" }, q.question, q.input)), h("button", { class: "small", onclick: () => void runAi() }, "Update with my answers")]
          : null
      );
    } catch (e) {
      clear(aiStatus, h("div", { class: "notice bad" }, errorText(e)));
    } finally {
      aiButton.disabled = false;
      aiButton.textContent = "✨ Write it up with AI";
    }
  };
  aiButton.addEventListener("click", () => void runAi());

  // Similar requests already in the project.
  const similarBox = h("div", { class: "similar" });
  let similarSeq = 0;
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  const checkSimilar = async () => {
    const seq = ++similarSeq;
    const text = title.value.trim();
    if (text.length < 8) return clear(similarBox);
    let matches: SimilarTicket[];
    try {
      matches = await client.similarTickets(project.value, text);
    } catch {
      return;
    }
    if (seq !== similarSeq) return;
    clear(
      similarBox,
      matches.length ? h("span", { class: "small muted" }, "Already asked for? These look similar (you can vote for one instead):") : null,
      matches.slice(0, 5).map((m) =>
        h(
          "a",
          { class: "small", onclick: () => openTab(`${appUrl}${m.type === "feature_request" ? `/projects/${m.projectId}/feature-requests/${m.id}` : m.type === "bug" ? `/projects/${m.projectId}/bugs/${m.id}` : `/all-feedback?q=${encodeURIComponent(m.referenceCode)}`}`) },
          h("span", { class: "badge" }, m.referenceCode),
          h("span", { class: "ellipsis grow" }, m.title),
          h("span", { class: "muted" }, m.status.replace(/_/g, " "))
        )
      )
    );
  };
  title.addEventListener("input", () => {
    clearTimeout(similarTimer);
    similarTimer = setTimeout(() => void checkSimilar(), 600);
  });

  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { class: "primary block" }, "Send feature request");
  submit.addEventListener("click", async () => {
    error.classList.add("hidden");
    const t = title.value.trim();
    const d = (description.value.trim() || rough.value.trim()).slice(0, 3000);
    if (!t || !d) {
      error.textContent = !t ? "Give it a title (or let the AI write one)." : "Describe what you'd like.";
      error.classList.remove("hidden");
      return;
    }
    if (evidence.recording()) {
      error.textContent = "Stop the screen recording first, so it can go with the request.";
      error.classList.remove("hidden");
      return;
    }
    submit.disabled = true;
    submit.textContent = "Sending…";
    try {
      const fr = await client.createFeatureRequest({
        projectId: project.value,
        title: t,
        description: d,
        ...(category.value.trim() ? { category: category.value.trim() } : {}),
        ...(includeLink.checked && /^https?:\/\//.test(draft.url) ? { referenceLinks: [draft.url.slice(0, 2000)] } : {}),
      });
      await setSiteProject(draft.url, fr.projectId);
      // The request exists now: a failed upload is reported, not a failed send.
      let note: string | undefined;
      const files = evidence.files();
      if (files.length) {
        submit.textContent = `Uploading ${files.length} attachment${files.length === 1 ? "" : "s"}…`;
        try {
          const up = await client.uploadFeatureRequestAttachments(fr.id, files);
          if (up.videoError) note = `The request was sent, but its screen recording wasn't uploaded: ${up.videoError}`;
        } catch (e) {
          note = `The request was sent, but its attachments weren't: ${errorText(e)} Add them from the request in ServiceDesk4u.`;
        }
      }
      evidence.stop();
      showDone(`${fr.referenceCode} sent`, `${appUrl}/projects/${fr.projectId}/feature-requests/${fr.id}`, note);
    } catch (e) {
      submit.disabled = false;
      submit.textContent = "Send feature request";
      error.textContent = errorText(e);
      error.classList.remove("hidden");
    }
  });

  clear(
    main,
    sourceBlock(),
    h("label", { class: "field" }, "Project", project),
    h("div", { class: "ai-box" }, h("label", { class: "field" }, "Your idea", rough), h("div", { class: "row" }, aiButton, h("span", { class: "muted small" }, "Turns a rough note into a clear request.")), aiStatus),
    h("label", { class: "field" }, "Title", title),
    similarBox,
    h("label", { class: "field" }, "Category", category),
    h("label", { class: "field" }, "Description", description),
    /^https?:/.test(draft.url) ? h("label", { class: "choice small" }, includeLink, h("span", {}, "Link the page I was on")) : null,
    evidence.element,
    error,
    submit
  );
  rough.focus();
  rough.setSelectionRange(rough.value.length, rough.value.length);
}

// ── IT request ───────────────────────────────────────────────────────────────

async function buildIt(client: Client): Promise<void> {
  clear(main, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading the service catalog…"));
  let catalog: CatalogCategory[];
  try {
    catalog = await client.catalog();
  } catch (e) {
    clear(main, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => void buildIt(client) }, "Try again"));
    return;
  }
  const items = catalog.flatMap((c) => c.items);
  if (!items.length) {
    clear(main, h("p", { class: "muted" }, "Your organisation's IT catalog is empty, so there's nothing to request yet."));
    return;
  }
  const { appUrl } = await endpoints();

  const need = h("textarea", { rows: 4, maxlength: 3000, placeholder: "e.g. I need access to the finance shared drive for the month-end report" });
  need.value = draft.selection ? `${draft.selection.slice(0, 2500)}\n\n` : "";
  const itemSelect = h(
    "select",
    {},
    h("option", { value: "" }, "Choose what you need…"),
    catalog.filter((c) => c.items.length).map((c) => h("optgroup", { label: c.name }, c.items.map((i) => h("option", { value: i.id }, i.name))))
  );
  const title = h("input", { type: "text", maxlength: 200 });
  const description = h("textarea", { rows: 5, maxlength: 10000 });
  const priority = h("select", {}, (["low", "medium", "high", "critical"] as RequestPriority[]).map((p) => h("option", { value: p }, p[0]!.toUpperCase() + p.slice(1))));
  priority.value = "medium";
  const justification = h("textarea", { rows: 3, maxlength: 5000, placeholder: "Why you need it: approvers read this" });
  const justificationLabel = h("label", { class: "field hidden" }, "Business justification", justification);
  const itemInfo = h("div", { class: "small muted" });
  const fieldsBox = h("div", { class: "fields hidden" });
  let fieldInputs: { field: CatalogField; read: () => unknown; el: HTMLElement }[] = [];
  markDirty(need, title, description, justification);

  const renderItem = (item: CatalogItem | undefined, values: Record<string, unknown> = {}) => {
    justificationLabel.classList.toggle("hidden", !item?.needsApproval);
    clear(itemInfo, item?.description ?? "", item?.needsApproval ? h("span", { class: "badge warn", style: "margin-left:6px" }, "Needs approval") : null);
    fieldInputs = (item?.formSchema ?? []).map((f) => fieldInput(f, values[f.key]));
    fieldsBox.classList.toggle("hidden", !fieldInputs.length);
    clear(fieldsBox, fieldInputs.length ? h("strong", { class: "small" }, `${item!.name}: details`) : null, fieldInputs.map((f) => f.el));
  };
  itemSelect.addEventListener("change", () => renderItem(items.find((i) => i.id === itemSelect.value)));

  // AI intake.
  const aiStatus = h("div", { class: "stack" });
  const aiButton = h("button", { class: "primary" }, "✨ Fill in the form for me");
  aiButton.addEventListener("click", async () => {
    const text = need.value.trim();
    if (text.length < 10) {
      clear(aiStatus, h("div", { class: "notice warn" }, "Describe what you need in a sentence or two first."));
      need.focus();
      return;
    }
    aiButton.disabled = true;
    aiButton.textContent = "Reading…";
    try {
      const s: IntakeSuggestion = await client.intake(text);
      const item = items.find((i) => i.id === s.itemId);
      if (item) itemSelect.value = item.id;
      title.value = s.title.slice(0, 200);
      description.value = s.description.slice(0, 10000);
      priority.value = s.priority;
      renderItem(item, s.formValues);
      clear(
        aiStatus,
        item ? h("div", { class: "notice ok" }, `Picked “${item.name}”. `, h("span", { class: "why" }, s.reason)) : h("div", { class: "notice warn" }, "Couldn't match this to anything in the catalog. Choose the closest item below. ", h("span", { class: "why" }, s.reason)),
        s.missingInfo.length ? h("div", { class: "notice warn" }, h("strong", {}, "Still needed: "), s.missingInfo.join(" · ")) : null
      );
      dirty = true;
    } catch (e) {
      clear(aiStatus, h("div", { class: "notice bad" }, errorText(e)));
    } finally {
      aiButton.disabled = false;
      aiButton.textContent = "✨ Fill in the form for me";
    }
  });

  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { class: "primary block" }, "Submit request");
  submit.addEventListener("click", async () => {
    error.classList.add("hidden");
    const item = items.find((i) => i.id === itemSelect.value);
    const problems: string[] = [];
    if (!item) problems.push("Choose what you need (or let the AI pick).");
    if (!title.value.trim()) problems.push("Give it a short title.");
    const formValues: Record<string, unknown> = {};
    for (const f of fieldInputs) {
      const v = f.read();
      const blank = v === undefined || v === "" || (Array.isArray(v) && !v.length);
      if (f.field.required && (blank || (f.field.type === "checkbox" && v !== true))) problems.push(`${f.field.label} is required.`);
      if (!blank) formValues[f.field.key] = v;
    }
    if (item?.needsApproval && !justification.value.trim()) problems.push("Say why you need it: it goes to an approver.");
    if (problems.length) {
      error.textContent = problems.join(" ");
      error.classList.remove("hidden");
      return;
    }
    const desc = [description.value.trim() || need.value.trim(), /^https?:/.test(draft.url) ? `Raised from: ${draft.url}` : ""].filter(Boolean).join("\n\n");
    submit.disabled = true;
    submit.textContent = "Submitting…";
    try {
      const req = await client.createRequest({
        catalogItemId: item!.id,
        title: title.value.trim(),
        ...(desc ? { description: desc.slice(0, 10000) } : {}),
        ...(justification.value.trim() ? { businessJustification: justification.value.trim() } : {}),
        priority: priority.value as RequestPriority,
        formValues,
      });
      showDone(`${req.reference} submitted`, `${appUrl}/requests/${req.id}`);
    } catch (e) {
      submit.disabled = false;
      submit.textContent = "Submit request";
      error.textContent = errorText(e);
      error.classList.remove("hidden");
    }
  });

  clear(
    main,
    sourceBlock(),
    h("div", { class: "ai-box" }, h("label", { class: "field" }, "What do you need?", need), h("div", { class: "row" }, aiButton, h("span", { class: "muted small" }, "Picks the right request type and fills in its form.")), aiStatus),
    h("label", { class: "field" }, "Request type", itemSelect),
    itemInfo,
    h("label", { class: "field" }, "Title", title),
    h("div", { class: "two" }, h("label", { class: "field" }, "Priority", priority), h("span")),
    h("label", { class: "field" }, "Details", description),
    justificationLabel,
    fieldsBox,
    error,
    submit
  );
  need.focus();
  need.setSelectionRange(need.value.length, need.value.length);
}

// One field of a catalog item's form.
function fieldInput(field: CatalogField, initial: unknown): { field: CatalogField; read: () => unknown; el: HTMLElement } {
  const label = `${field.label}${field.required ? " *" : ""}`;
  const help = field.helpText ? h("span", { class: "hint" }, field.helpText) : null;
  switch (field.type) {
    case "textarea": {
      const el = h("textarea", { rows: 3, maxlength: 5000 });
      el.value = initial === undefined || initial === null ? "" : String(initial);
      return { field, read: () => el.value.trim(), el: h("label", { class: "field" }, label, help, el) };
    }
    case "number": {
      const el = h("input", { type: "number" });
      el.value = typeof initial === "number" || (typeof initial === "string" && initial !== "") ? String(initial) : "";
      return { field, read: () => (el.value === "" ? undefined : Number(el.value)), el: h("label", { class: "field" }, label, help, el) };
    }
    case "date": {
      const el = h("input", { type: "date" });
      el.value = typeof initial === "string" && /^\d{4}-\d{2}-\d{2}/.test(initial) ? initial.slice(0, 10) : "";
      return { field, read: () => el.value, el: h("label", { class: "field" }, label, help, el) };
    }
    case "select": {
      const el = h("select", {}, h("option", { value: "" }, "—"), (field.options ?? []).map((o) => h("option", { value: o }, o)));
      el.value = typeof initial === "string" && field.options?.includes(initial) ? initial : "";
      return { field, read: () => el.value, el: h("label", { class: "field" }, label, help, el) };
    }
    case "multiselect": {
      const chosen = new Set(Array.isArray(initial) ? initial.map(String) : []);
      const boxes = (field.options ?? []).map((o) => ({ o, box: h("input", { type: "checkbox", checked: chosen.has(o) }) }));
      return {
        field,
        read: () => boxes.filter((b) => b.box.checked).map((b) => b.o),
        el: h("div", { class: "field" }, h("strong", { class: "small" }, label), help, h("div", { class: "multi small" }, boxes.map((b) => h("label", {}, b.box, b.o)))),
      };
    }
    case "checkbox": {
      const el = h("input", { type: "checkbox", checked: initial === true || initial === "true" });
      return { field, read: () => el.checked, el: h("label", { class: "choice" }, el, h("span", {}, label, help ? h("div", { class: "muted small" }, field.helpText ?? "") : null)) };
    }
    default: {
      const el = h("input", { type: "text", maxlength: 1000 });
      el.value = initial === undefined || initial === null ? "" : String(initial);
      return { field, read: () => el.value.trim(), el: h("label", { class: "field" }, label, help, el) };
    }
  }
}
