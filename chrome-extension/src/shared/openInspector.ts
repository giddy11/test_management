// src/shared/openInspector.ts
// Opens the developer inspector for a tab, in a window of its own so it can sit
// beside the app; brings it forward if that tab's inspector is already open.
export async function openInspector(tabId: number): Promise<void> {
  const url = chrome.runtime.getURL(`inspect.html?tab=${tabId}`);
  const [open] = await chrome.runtime.getContexts({ documentUrls: [url] }).catch(() => []);
  if (open && open.windowId >= 0) {
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.windows.create({ url, type: "popup", width: 1200, height: 760 });
}
