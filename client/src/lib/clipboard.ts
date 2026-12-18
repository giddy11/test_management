// lib/clipboard.ts — copying to the clipboard.

// Copies a formatted document: `html` is what Word, Google Docs and email take
// (headings, lists, bold show as such), `text` is what a plain field gets instead,
// so it must not hold markup symbols either. A browser that can't write HTML gets
// the plain text only. Resolves true when something was copied; the browser asks
// for nothing but needs a click or key press to have started it.
export async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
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
