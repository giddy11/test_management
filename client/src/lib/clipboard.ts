// lib/clipboard.ts — copying to the clipboard.

// Copies a formatted document: `html` is what Word, Google Docs and email take
// (headings, lists, bold show as such), `text` is what a plain field gets instead,
// so it must not hold markup symbols either. A browser that can't write HTML gets
// the plain text only. Resolves true when something was copied; the browser asks
// for nothing but needs a click or key press to have started it. `html` may still be
// being made (a document with pictures has to load them first): it is handed over as a
// promise, so the copy starts inside the click that asked for it.
export async function copyRich(html: string | Promise<string>, text: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": Promise.resolve(html).then((h) => new Blob([h], { type: "text/html" })),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ])
    } else {
      await navigator.clipboard.writeText(text)
    }
    return true
  } catch {
    return false
  }
}
