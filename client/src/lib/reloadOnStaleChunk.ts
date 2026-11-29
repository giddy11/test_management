// lib/reloadOnStaleChunk.ts — each page is its own file, named after its
// contents. A tab still running an older deploy can ask for one the server no
// longer has; without this the screen would just go blank.
const RELOADED_AT_KEY = "sd4u_stale_chunk_reload_at"
// If the file is still missing straight after a reload, let the error through
// rather than reload for ever.
const MIN_GAP_MS = 30 * 1000

export function reloadOnStaleChunk() {
  window.addEventListener("vite:preloadError", () => {
    if (!navigator.onLine) return
    try {
      const last = Number(sessionStorage.getItem(RELOADED_AT_KEY) ?? 0)
      if (Date.now() - last < MIN_GAP_MS) return
      sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()))
    } catch {
      // No storage (e.g. a blocked third-party iframe) means no loop guard.
      return
    }
    window.location.reload()
  })
}
