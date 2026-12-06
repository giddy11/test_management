// lib/attachments.ts — what can be attached to bugs, feature requests and
// ticket comments: screenshots, PDFs, Word and Excel files, text and log files,
// and zip archives. Kept in step with the server's uploadFiles filter
// (shared/middleware/upload.middleware.js). The VS Code agents can open all of them.

export const ATTACHMENT_ACCEPT = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".csv",
  ".txt",
  ".log",
  ".md",
  ".json",
  ".ndjson",
  ".xml",
  ".yaml",
  ".yml",
  ".har",
  ".zip",
].join(",")

export const ATTACHMENT_HINT = "Screenshots, PDF, Word, Excel, text or log files, zip — up to 10 MB each"

export function isImageAttachment(a: { mimeType?: string | null; fileName?: string; name?: string }): boolean {
  if (a.mimeType) return a.mimeType.startsWith("image/")
  return /\.(png|jpe?g|webp|gif)$/i.test(a.fileName ?? a.name ?? "")
}

// A screen recording (from the browser extension): played in place.
export function isVideoAttachment(a: { mimeType?: string | null; fileName?: string; name?: string }): boolean {
  if (a.mimeType) return a.mimeType.startsWith("video/")
  return /.(webm|mp4|mov)$/i.test(a.fileName ?? a.name ?? "")
}

// The storage account can block public links to PDFs and zips, so those are
// opened through the API (lib/openAttachment) instead of their storage link.
export function needsApiDownload(fileName: string | null | undefined): boolean {
  return /\.(pdf|zip)$/i.test(fileName ?? "")
}

// A short label for a file tile: "ZIP", "PDF", "LOG", …
export function fileBadge(name: string): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]
  return ext ? ext.toUpperCase() : "FILE"
}
