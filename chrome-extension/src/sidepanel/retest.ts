// src/sidepanel/retest.ts
// "Retest": bugs you reported that are now Fixed, and feature requests you
// asked for that are ready for review. Open the page, try it, then either
// confirm it (Closed) or send it back (Reopened, with your reason as a
// comment, POST /bugs/:id/review). A bug sent back can get a fresh
// screenshot, browser log and replay attached in one go, so whoever picks it
// up again sees exactly what's still wrong.
import { type Client, errorText } from "../shared/api";
import { clear, h, openTab, timeAgo } from "../shared/dom";
import { send } from "../shared/messages";
import type { Attachment, BugDetail, EvidenceTarget, FeatureRequestItem, WorkItem } from "../shared/types";
import { KIND_ICON, workItemPath } from "../shared/work";
import { activeTab, appLink, empty, loading, problem } from "./ui";

export function mountRetest(pane: HTMLElement, client: Client, onCount: (n: number) => void): void {
  void showList(pane, client, onCount);
}

async function showList(pane: HTMLElement, client: Client, onCount: (n: number) => void): Promise<void> {
  clear(pane, loading("Looking for fixes to check…"));
  let items: WorkItem[];
  try {
    items = (await client.myWork("waiting", 50, "reported")).filter((i) => i.kind === "bug" || i.kind === "feature_request");
  } catch (e) {
    clear(pane, problem(e, () => void showList(pane, client, onCount)));
    return;
  }
  onCount(items.length);
  if (!items.length) {
    clear(pane, empty("✨", "Nothing to retest", "When a bug you reported is fixed, or a feature you asked for is ready, it shows up here for you to check."));
    return;
  }
  clear(
    pane,
    h("p", { class: "muted small" }, "You reported these. They're marked fixed: check them and say whether they really are."),
    items.map((item) =>
      h(
        "button",
        { class: "guide-row", onclick: () => void showItem(pane, client, item, onCount) },
        h("div", { class: "row between" }, h("strong", { class: "grow" }, `${KIND_ICON[item.kind]} ${item.title}`), h("span", { class: "badge ok" }, item.kind === "bug" ? "Fixed" : "Ready")),
        h("span", { class: "muted small" }, [item.code, item.projectName, `updated ${timeAgo(item.updatedAt)}`].filter(Boolean).join(" · "))
      )
    )
  );
}

async function showItem(pane: HTMLElement, client: Client, item: WorkItem, onCount: (n: number) => void): Promise<void> {
  const back = h("button", { class: "link small", onclick: () => void showList(pane, client, onCount) }, "← Back");
  clear(pane, back, loading("Opening…"));
  let bug: BugDetail | null = null;
  let feature: FeatureRequestItem | null = null;
  let attachments: Attachment[] = [];
  try {
    if (item.kind === "bug") [bug, attachments] = await Promise.all([client.getBug(item.id), client.bugAttachments(item.id).catch(() => [])]);
    else feature = await client.getFeatureRequest(item.id);
  } catch (e) {
    clear(pane, back, problem(e, () => void showItem(pane, client, item, onCount)));
    return;
  }

  const title = bug?.title ?? feature?.title ?? item.title;
  const code = bug?.referenceCode ?? feature?.referenceCode ?? item.code ?? "";
  const description = bug?.description ?? feature?.description ?? "";
  const pageUrl = firstUrl([bug?.environment, description].filter(Boolean).join("\n"));
  const replays = attachments.filter((a) => /^session-replay.*\.zip$/i.test(a.fileName));
  const images = attachments.filter((a) => a.mimeType.startsWith("image/"));
  const outcome = h("div", { class: "stack" });

  const verdict = (): HTMLElement => {
    const fixed = h("button", { class: "ok on", onclick: () => void confirmFixed() }, "✓ It's fixed");
    const broken = h("button", { class: "bad", onclick: () => askWhy() }, "✕ Still broken");
    return h("div", { class: "verdict" }, fixed, broken);
  };

  const confirmFixed = async () => {
    clear(outcome, loading("Saving…"));
    try {
      if (bug) await client.reviewBug(bug.id, true);
      else await client.reviewFeatureRequest(item.id, true);
      clear(outcome, h("div", { class: "notice ok" }, `🎉 Confirmed. ${code} is closed.`), h("button", { onclick: () => void showList(pane, client, onCount) }, "Next"));
    } catch (e) {
      clear(outcome, h("div", { class: "notice bad" }, errorText(e)), verdict());
    }
  };

  const askWhy = () => {
    const reason = h("textarea", { rows: 4, maxlength: 1800, placeholder: "What's still wrong? What did you do, and what happened?" });
    const withEvidence = h("input", { type: "checkbox", checked: Boolean(bug) });
    const sendBack = h("button", { class: "bad on" }, "Send it back");
    sendBack.addEventListener("click", async () => {
      const why = reason.value.trim();
      if (!why) {
        reason.focus();
        return;
      }
      sendBack.disabled = true;
      sendBack.textContent = "Sending…";
      try {
        if (bug) await client.reviewBug(bug.id, false, why);
        else await client.reviewFeatureRequest(item.id, false, why);
      } catch (e) {
        sendBack.disabled = false;
        sendBack.textContent = "Send it back";
        outcome.append(h("div", { class: "notice bad" }, errorText(e)));
        return;
      }
      const done = h("div", { class: "notice warn" }, `${code} is reopened with your note.`);
      clear(outcome, done, h("button", { onclick: () => void showList(pane, client, onCount) }, "Next"));
      if (bug && withEvidence.checked) {
        // Screenshot, log and replay of the page as it is now, added to the bug.
        const target: EvidenceTarget = { kind: "bug", id: bug.id, projectId: bug.projectId, referenceCode: code, title, note: why };
        const tab = await activeTab();
        const reply = await send({ type: "capture", tabId: tab?.id, evidenceFor: target });
        done.append(h("div", {}, reply.ok ? "Mark up the screenshot in the new tab to show what's still wrong." : `Couldn't capture the page: ${reply.error}`));
      }
    });
    clear(
      outcome,
      h("label", { class: "field" }, "What's still wrong", reason),
      bug ? h("label", { class: "choice small" }, withEvidence, h("span", {}, "Attach a screenshot, browser log and replay of the page I'm on")) : null,
      h("div", { class: "actions" }, sendBack, h("button", { class: "small", onclick: () => clear(outcome, verdict()) }, "Cancel"))
    );
    reason.focus();
  };

  clear(
    pane,
    h("div", { class: "row between" }, back, appLink(workItemPath(item))),
    h("div", { class: "head" }, h("span", { class: "muted small" }, code), h("h1", {}, title)),
    pageUrl ? h("button", { class: "primary block", onclick: () => void openPage(pageUrl) }, "↗ Open the page to retest") : null,
    replays.length
      ? h(
          "div",
          { class: "row wrap" },
          replays.map((a, i) =>
            h("button", { class: "small", onclick: () => openTab(chrome.runtime.getURL(`replay.html#url=${encodeURIComponent(a.fileUrl)}&title=${encodeURIComponent(`${code} ${title}`)}`)) }, `▶ Watch ${replays.length > 1 ? `replay ${i + 1}` : "how it went wrong"}`)
          )
        )
      : null,
    h("details", { class: "about", open: !pageUrl }, h("summary", {}, item.kind === "bug" ? "What was wrong" : "What was asked for"), h("div", { class: "note small", style: "margin-top:6px" }, description.slice(0, 3000))),
    bug?.stepsToReproduce.length ? h("details", { class: "about" }, h("summary", {}, "Steps to reproduce"), h("ol", { class: "small" }, bug.stepsToReproduce.map((s) => h("li", {}, s)))) : null,
    bug?.expectedBehavior ? h("div", { class: "expected-box small" }, h("strong", {}, "Should: "), bug.expectedBehavior) : null,
    images.length ? h("div", { class: "thumbs" }, images.slice(0, 6).map((a) => h("img", { src: a.fileUrl, alt: a.fileName, title: a.fileName, onclick: () => openTab(a.fileUrl) }))) : null,
    h("h2", {}, "Is it fixed?"),
    outcome
  );
  clear(outcome, verdict());
}

// The page a bug was found on: the extension writes "Page: <url>" into its
// reports; otherwise the first web address in the bug.
function firstUrl(text: string): string | null {
  const page = /Page:\s*(https?:\/\/\S+)/i.exec(text)?.[1] ?? /(https?:\/\/[^\s)>\]]+)/i.exec(text)?.[1];
  return page ? page.replace(/[.,;]+$/, "") : null;
}

// A new tab, not the current one (it may hold unsaved work). The side panel
// stays open beside it.
async function openPage(url: string): Promise<void> {
  await chrome.tabs.create({ url });
}
