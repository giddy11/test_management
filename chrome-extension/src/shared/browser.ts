// src/shared/browser.ts
// Which browser the extension runs in. Chrome and Microsoft Edge run the same
// build (Edge Add-ons takes the Chrome Web Store zip as it is); only the words
// in messages and a few browser-page addresses differ. Works in the service
// worker and in pages. Other Chromium browsers are called "Chrome".
type Brands = { brands?: { brand: string }[] };

const edge =
  ((navigator as Navigator & { userAgentData?: Brands }).userAgentData?.brands ?? []).some((b) => b.brand === "Microsoft Edge") ||
  /\bEdg\//.test(navigator.userAgent);

/** "Edge" or "Chrome", for messages: "Chrome only lets the extension…". */
export const BROWSER: "Edge" | "Chrome" = edge ? "Edge" : "Chrome";

/** The browser's own pages (chrome://… or edge://…), which extensions can't touch. */
export const BROWSER_PAGES = edge ? "edge://" : "chrome://";

/** The extension store, which extensions can't touch either. */
export const STORE_NAME = edge ? "Edge Add-ons" : "Chrome Web Store";

/** The page for the extension's keyboard shortcuts. */
export const SHORTCUTS_URL = `${BROWSER_PAGES}extensions/shortcuts`;

/** Pages no extension may script or record: the extension stores (both, as Edge can open the Chrome Web Store too). */
export const STORE_PAGE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com|microsoftedge\.microsoft\.com\/addons)(\/|$)/;
