// src/options/options.ts
// Settings: production or test environment (and their addresses), the sites
// with recording turned on, session replays, desktop notifications and
// screenshots on any site.
import { SHORTCUTS_URL } from "../shared/browser";
import { $, clear, h } from "../shared/dom";
import { send } from "../shared/messages";
import { DEFAULT_SETTINGS, EVERY_SITE, cleanUrl, getSettings, saveSettings, sitePattern, type EnvironmentName, type Settings } from "../shared/settings";

const form = $<HTMLFormElement>("#env-form");
const status = $("#env-status");

$("#shortcuts").addEventListener("click", () => void chrome.tabs.create({ url: SHORTCUTS_URL }));

void load();

async function load(): Promise<void> {
  const s = await getSettings();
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
    h("p", { class: "small" }, has ? "✅ On: screenshots work on any page, any time." : "Off: screenshots work right after you click the extension or press the shortcut."),
    h(
      "button",
      {
        class: has ? "" : "primary",
        onclick: async () => {
          // Straight from the click: permissions.request needs the user gesture.
          if (has) await chrome.permissions.remove({ origins: ["<all_urls>"] });
          else await chrome.permissions.request({ origins: ["<all_urls>"] });
          await renderScreenshotAccess();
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
