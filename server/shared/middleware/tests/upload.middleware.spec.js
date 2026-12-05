// shared/middleware/tests/upload.middleware.spec.js
// The attachment filter used for bugs, feature requests and ticket comments:
// screenshots, documents, text and log files, and zip archives — by type, or
// by extension when the browser only says application/octet-stream.
const { attachmentFileFilter, normaliseMimeType } = require("../upload.middleware");

function check(originalname, mimetype) {
  return new Promise((resolve) => attachmentFileFilter({}, { originalname, mimetype }, (err, ok) => resolve(err ? err.message : ok)));
}

describe("attachmentFileFilter", () => {
  it("accepts screenshots, documents, logs, data files and zips", async () => {
    for (const [name, type] of [
      ["shot.png", "image/png"],
      ["spec.pdf", "application/pdf"],
      ["notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["orders.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["export.csv", "text/csv"],
      ["payload.json", "application/json"],
      ["logs.zip", "application/zip"],
      ["logs.zip", "application/x-zip-compressed"],
      ["server.log", "application/octet-stream"],
      ["capture.har", "application/octet-stream"],
      ["README.md", ""],
    ]) {
      expect(await check(name, type)).toBe(true);
    }
  });

  it("refuses programs and other files", async () => {
    expect(await check("setup.exe", "application/x-msdownload")).toMatch(/Only images, PDF, Word, Excel, text or log files, and zip archives/);
    expect(await check("script.bat", "application/octet-stream")).toMatch(/Only images/);
    expect(await check("movie.mp4", "video/mp4")).toMatch(/Only images/);
  });
});

describe("normaliseMimeType", () => {
  it("keeps a real type and works one out from the extension when the browser didn't", () => {
    expect(normaliseMimeType("a.png", "image/png")).toBe("image/png");
    expect(normaliseMimeType("server.log", "application/octet-stream")).toBe("text/plain");
    expect(normaliseMimeType("capture.HAR", "application/octet-stream")).toBe("application/json");
    expect(normaliseMimeType("bundle.zip", "")).toBe("application/zip");
    expect(normaliseMimeType("thing", "application/octet-stream")).toBe("application/octet-stream");
  });
});
