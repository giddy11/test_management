// src/shared/recordEverywhere.ts
// One switch to record on every site (console errors, failed requests, clicks
// and the replay), so nobody has to turn it on site by site or open the
// browser's developer tools to find what went wrong. Chrome asks the user for
// "all sites" access first. Call straight from a click: permissions.request
// needs the user gesture.
import { h } from "./dom";
import { PENDING_SITE_KEY, send } from "./messages";
import { EVERY_SITE } from "./settings";

export async function recordEverySite(tabId?: number): Promise<{ ok: boolean; error?: string }> {
  // Not awaited: the request below has to run while this still counts as the
  // click. The background finishes the job from permissions.onAdded if the
  // popup closes while Chrome's prompt is up.
  void chrome.storage.session.set({ [PENDING_SITE_KEY]: { pattern: EVERY_SITE, tabId } });
  const granted = await chrome.permissions.request({ origins: [EVERY_SITE] }).catch(() => false);
  const reply = granted ? await send({ type: "site:enable", pattern: EVERY_SITE, tabId }) : { ok: false };
  // Left behind, this would turn recording on the next time "all sites" access
  // is given for something else (screenshots).
  await chrome.storage.session.remove(PENDING_SITE_KEY);
  return reply;
}

// "All sites" access for screenshots only: it mustn't be read as a yes to
// recording everywhere. Same rule as above: call straight from a click.
export function requestScreenshotAccess(): Promise<boolean> {
  void chrome.storage.session.remove(PENDING_SITE_KEY);
  return chrome.permissions.request({ origins: [EVERY_SITE] }).catch(() => false);
}

// "Record on every site" as a small button, with what happened after.
export function recordEverySiteButton(opts: { tabId?: number; label?: string; onDone?: () => void } = {}): HTMLElement {
  const note = h("div");
  const button: HTMLButtonElement = h("button", { type: "button", class: "small" }, opts.label ?? "Record on every site");
  button.addEventListener("click", async () => {
    button.disabled = true;
    const reply = await recordEverySite(opts.tabId);
    button.disabled = false;
    if (reply.ok) {
      button.replaceWith(h("span", { class: "badge ok" }, "● Recording on every site"));
      note.replaceChildren(h("div", { class: "muted small" }, "From now on, errors are caught on any site you use. Reload a page to also catch what happens while it loads."));
      opts.onDone?.();
    } else if (reply.error) note.replaceChildren(h("div", { class: "notice bad small" }, reply.error));
  });
  return h("div", { class: "stack" }, button, note);
}
