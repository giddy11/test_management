// src/shared/openSettings.ts
// Opens the settings page, remembering the tab it was opened from so the
// page's Back button can return there.
export const SETTINGS_FROM_KEY = "settings:from";

export async function openSettings(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) await chrome.storage.session.set({ [SETTINGS_FROM_KEY]: tab.id });
  await chrome.runtime.openOptionsPage();
}
