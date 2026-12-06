// shared/response/fileResponse.js
// Sends a stored attachment (read by StorageService.readFile) as a download.
// Used by the "…/file" endpoints that let the web app open PDFs and zips whose
// public storage links the account blocks.
function sendStoredFile(res, { buffer, fileName, mimeType }) {
  res.set({
    "Content-Type": mimeType,
    "Content-Length": String(buffer.length),
    // Never rendered by the browser if the link is opened directly.
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName || "file")}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=300",
  });
  res.status(200).send(buffer);
}

module.exports = { sendStoredFile };
