// src/options/options.ts
// Settings: production or test environment (and their addresses), and the
// sites with recording turned on.
import { $, clear, h } from "../shared/dom";
import { send } from "../shared/messages";
import { DEFAULT_SETTINGS, cleanUrl, getSettings, saveSettings, sitePattern, type EnvironmentName, type Settings } from "../shared/settings";

const form = $<HTMLFormElement>("#env-form");
const status = $("#env-status");

$("#shortcuts").addEventListener("click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

void load();

async function load(): Promise<void> {
  const s = await getSettings();
  (form.elements.namedItem("environment") as RadioNodeList).value = s.environment;
  for (const name of ["apiUrl", "appUrl", "testApiUrl", "testAppUrl"] as const) {
    (form.elements.namedItem(name) as HTMLInputElement).value = s[name];
  }
  await renderSites();
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = (name: keyof Settings) => (form.elements.namedItem(name) as HTMLInputElement).value;
  const next: Settings = {
    environment: (value("environment") as EnvironmentName) || "production",
    apiUrl: cleanUrl(value("apiUrl"), DEFAULT_SETTINGS.apiUrl),
    appUrl: cleanUrl(value("appUrl"), DEFAULT_SETTINGS.appUrl),
    testApiUrl: cleanUrl(value("testApiUrl"), DEFAULT_SETTINGS.testApiUrl),
    testAppUrl: cleanUrl(value("testAppUrl"), DEFAULT_SETTINGS.testAppUrl),
  };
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
        h("span", {}, pattern.replace(/\/\*$/, "")),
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
