// src/options/options.ts
// Settings: the sites with recording turned on, session replays, desktop
// notifications, the responsive layout check's widths and screenshots on any
// site; for developers, the production or
// test environment (and their addresses). A customer without an account sees
// only what concerns them.
import { SHORTCUTS_URL } from "../shared/browser";
import { $, clear, h } from "../shared/dom";
import { getClient } from "../shared/api";
import { guestMode } from "../shared/guest";
import { send } from "../shared/messages";
import { SETTINGS_FROM_KEY } from "../shared/openSettings";
import { requestScreenshotAccess } from "../shared/recordEverywhere";
import {
  DEFAULT_SETTINGS,
  EVERY_SITE,
  LAYOUT_MAX,
  LAYOUT_MAX_WIDTHS,
  LAYOUT_MIN,
  LAYOUT_WIDTHS,
  cleanLayoutWidths,
  cleanUrl,
  getSettings,
  saveSettings,
  sitePattern,
  type EnvironmentName,
  type Settings,
} from "../shared/settings";

const form = $<HTMLFormElement>("#env-form");
const status = $("#env-status");

$("#shortcuts").addEventListener("click", () => void chrome.tabs.create({ url: SHORTCUTS_URL }));
$("#back").addEventListener("click", () => void goBack());

void load();

// Back to the tab Settings was opened from, and close this one.
async function goBack(): Promise<void> {
  const from = (await chrome.storage.session.get(SETTINGS_FROM_KEY))[SETTINGS_FROM_KEY] as number | undefined;
  await chrome.storage.session.remove(SETTINGS_FROM_KEY);
  if (from !== undefined) await chrome.tabs.update(from, { active: true }).catch(() => undefined);
  const me = await chrome.tabs.getCurrent();
  if (me?.id !== undefined) await chrome.tabs.remove(me.id);
  else window.close();
}

// Signed out and not on the team: a customer of one of the products. The
// server choice stays reachable on the test environment, to switch back.
async function showForAudience(environment: EnvironmentName): Promise<void> {
  const customer = !(await getClient()) && (await guestMode()) === "customer";
  for (const el of document.querySelectorAll(".team-only")) el.classList.toggle("hidden", customer);
  const server = $<HTMLDetailsElement>("#server");
  server.classList.toggle("hidden", customer && environment !== "test");
  server.open = environment === "test";
}

async function load(): Promise<void> {
  const s = await getSettings();
  await showForAudience(s.environment);
  (form.elements.namedItem("environment") as RadioNodeList).value = s.environment;
  for (const name of ["apiUrl", "appUrl", "testApiUrl", "testAppUrl"] as const) {
    (form.elements.namedItem(name) as HTMLInputElement).value = s[name];
  }
  for (const name of ["replay", "replayMaskText", "notifications"] as const) {
    const box = $<HTMLInputElement>(`#${name}`);
    box.checked = s[name];
    box.addEventListener("change", async () => {
      await saveSettings({ [name]: box.checked });
      flash($("#prefs-status"), "Saved.");
    });
  }
  // The responsive layout check: its widths, and phone emulation.
  const widths = $<HTMLInputElement>("#layoutWidths");
  const showWidths = (list: number[]) => (widths.value = list.join(", "));
  showWidths(cleanLayoutWidths(s.layoutWidths));
  const saveWidths = async (list: number[]) => {
    const clean = cleanLayoutWidths(list);
    showWidths(clean);
    await saveSettings({ layoutWidths: clean });
    const typed = list.filter((w) => Number.isFinite(w));
    flash($("#prefs-status"), typed.length && clean.length < typed.length ? `Saved ${clean.length} width${clean.length === 1 ? "" : "s"} (between ${LAYOUT_MIN} and ${LAYOUT_MAX}, at most ${LAYOUT_MAX_WIDTHS}).` : "Saved.");
  };
  widths.addEventListener("change", () => void saveWidths(widths.value.split(/[^\d.]+/).filter(Boolean).map(Number)));
  $("#layoutWidthsReset").addEventListener("click", () => void saveWidths([...LAYOUT_WIDTHS]));
  const phone = $<HTMLInputElement>("#layoutPhone");
  phone.checked = s.layoutPhone;
  phone.addEventListener("change", async () => {
    await saveSettings({ layoutPhone: phone.checked });
    flash($("#prefs-status"), "Saved.");
  });
  const bodies = $<HTMLSelectElement>("#responseBodies");
  bodies.value = s.responseBodies;
  bodies.addEventListener("change", async () => {
    await saveSettings({ responseBodies: bodies.value as Settings["responseBodies"] });
    flash($("#prefs-status"), "Saved.");
  });
  await renderSites();
  await renderScreenshotAccess();
}

function flash(el: HTMLElement, text: string): void {
  el.textContent = text;
  setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 2500);
}

// Without this, a screenshot can only be taken right after you click the
// extension (Chrome's activeTab rule): fine from the toolbar and the shortcut,
// but not when retaking one from the report page or reporting from the side
// panel a while later. The report page works around it by switching back to
// the tab; this makes it always work.
async function renderScreenshotAccess(): Promise<void> {
  const box = $("#shots");
  const has = await chrome.permissions.contains({ origins: ["<all_urls>"] });
  clear(
    box,
    h("p", { class: "small" }, has ? "✅ On: screenshots work on any page, any time. Turning this off also stops recording on every site." : "Off: screenshots work right after you click the extension or press the shortcut."),
    h(
      "button",
      {
        class: has ? "" : "primary",
        onclick: async () => {
          // Straight from the click: permissions.request needs the user gesture.
          if (has) {
            // Recording on every site uses the same access: stop it first, while
            // what the open tabs kept can still be cleared.
            if ((await send({ type: "sites:list" })).includes(EVERY_SITE)) await send({ type: "site:disable", pattern: EVERY_SITE });
            await chrome.permissions.remove({ origins: ["<all_urls>"] });
          } else await requestScreenshotAccess();
          await renderScreenshotAccess();
          await renderSites();
        },
      },
      has ? "Turn off" : "Allow screenshots on any site"
    )
  );
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = (name: keyof Settings) => (form.elements.namedItem(name) as HTMLInputElement).value;
  const next = {
    environment: (value("environment") as EnvironmentName) || "production",
    apiUrl: cleanUrl(value("apiUrl"), DEFAULT_SETTINGS.apiUrl),
    appUrl: cleanUrl(value("appUrl"), DEFAULT_SETTINGS.appUrl),
    testApiUrl: cleanUrl(value("testApiUrl"), DEFAULT_SETTINGS.testApiUrl),
    testAppUrl: cleanUrl(value("testAppUrl"), DEFAULT_SETTINGS.testAppUrl),
  } satisfies Partial<Settings>;
  const apiUrl = next.environment === "test" ? next.testApiUrl : next.apiUrl;
  const pattern = sitePattern(apiUrl);
  if (!pattern) {
    status.textContent = "The API address must start with http:// or https://.";
    return;
  }

  // Reaching any server other than the built-in production one needs Chrome's
  // permission for it. Asked first, while this still counts as the click.
  const granted = await chrome.permissions.request({ origins: [pattern] });
  if (!granted) {
    status.textContent = `Not saved: the extension needs access to ${new URL(apiUrl).host} to talk to that server.`;
    return;
  }
  await saveSettings(next);
  status.textContent = `Saved. Using ${next.environment === "test" ? "the test environment" : "production"} (${apiUrl}).`;
  void send({ type: "badge:refresh" });
});

async function renderSites(): Promise<void> {
  const box = $("#sites");
  const sites = await send({ type: "sites:list" });
  if (!sites.length) {
    clear(box, h("p", { class: "muted" }, "None yet."));
    return;
  }
  clear(
    box,
    sites.map((pattern) =>
      h(
        "div",
        { class: "site" },
        h("span", {}, pattern === EVERY_SITE ? "Every site" : pattern.replace(/\/\*$/, "")),
        h(
          "button",
          {
            class: "small",
            onclick: async () => {
              await send({ type: "site:disable", pattern });
              await renderSites();
            },
          },
          "Stop recording"
        )
      )
    )
  );
}
