// modules/ai/tests/agentAttachments.spec.ts
//
// What the VS Code agents can see of attached files, with the file store
// faked (no network, no database):
//   - images and PDFs go to the model as files, only on the step right after
//     the agent opens them; Word, Excel, text and logs as text, 300 lines at a
//     time; a zip as its file list, and files inside it by "n/path"
//   - secrets are never opened, even inside a zip; old Office files, binaries
//     and files that aren't what they claim to be are refused with a reason
//   - downloads only go to Cloudinary, are size-capped and cached, and fall
//     back to a signed URL when public delivery is blocked
//   - ticket file names and text are masked like the ticket
import JSZip from "jszip";
import ExcelJS from "exceljs";
import {
  isSecretPath,
  kindOf,
  openAttachment,
  renderAttachmentList,
  resolveRef,
  sniffImage,
  textWindow,
  type AgentAttachment,
} from "../domain/agentAttachments";
import { AgentAttachmentService } from "../services/agentAttachments.service";
import { maskPersonal } from "../../ticketAgent/domain/ticketAgentPrompt";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32, 1)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF");
const CDN = "https://res.cloudinary.com/demo";

const att = (o: Partial<AgentAttachment> = {}): AgentAttachment => ({
  ref: "1",
  name: "file.txt",
  kind: "text",
  mimeType: null,
  bytes: 10,
  url: `${CDN}/raw/upload/file.txt`,
  publicId: "pub",
  resourceType: "raw",
  source: "on the bug",
  ...o,
});

async function zipOf(files: Record<string, string | Buffer>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, body] of Object.entries(files)) zip.file(name, body);
  return zip.generateAsync({ type: "nodebuffer" });
}

async function docx(paragraphs: string[]): Promise<Buffer> {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("");
  return zipOf({ "word/document.xml": `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>` });
}

async function xlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Orders");
  sheet.addRow(["id", "total", "status"]);
  sheet.addRow([1, 9.5, "failed"]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("kinds, secrets and refs", () => {
  it("works out what a file is from its name and type", () => {
    expect(kindOf("shot.PNG")).toBe("image");
    expect(kindOf("x", "image/webp")).toBe("image");
    expect(kindOf("spec.pdf")).toBe("pdf");
    expect(kindOf("logs.zip")).toBe("zip");
    expect(kindOf("x", "application/x-zip-compressed")).toBe("zip");
    expect(kindOf("notes.docx")).toBe("docx");
    expect(kindOf("orders.xlsx")).toBe("xlsx");
    expect(kindOf("old.doc")).toBe("office_legacy");
    expect(kindOf("app.log")).toBe("text");
    expect(kindOf("capture.har")).toBe("text");
    expect(kindOf("x", "application/json")).toBe("text");
    expect(kindOf("blob.bin")).toBe("other");
  });

  it("knows secrets, even deep in a zip, and leaves examples alone", () => {
    expect(isSecretPath("config/.env")).toBe(true);
    expect(isSecretPath("deploy/server.key")).toBe(true);
    expect(isSecretPath("home/.ssh/config")).toBe(true);
    expect(isSecretPath("credentials.json")).toBe(true);
    expect(isSecretPath(".env.example")).toBe(false);
    expect(isSecretPath("logs/app.log")).toBe(false);
  });

  it("finds an attachment by number, number/path or name", () => {
    const list = [att({ ref: "1", name: "a.png" }), att({ ref: "2", name: "logs.zip", kind: "zip" })];
    expect(resolveRef("2", list)).toEqual({ attachment: list[1], entry: "" });
    expect(resolveRef("#2/logs\\app.log", list)).toEqual({ attachment: list[1], entry: "logs/app.log" });
    expect(resolveRef("A.PNG", list)?.attachment).toBe(list[0]);
    expect(resolveRef("3", list)).toBeNull();
  });

  it("lists attachments for the prompt, and nothing when there are none", () => {
    expect(renderAttachmentList([])).toBe("");
    const text = renderAttachmentList([att({ ref: "1", name: "error.png", kind: "image", bytes: 245_000 }), att({ ref: "2", name: "old.xls", kind: "office_legacy", bytes: null, source: "in a comment from the customer" })]);
    expect(text).toBe("1. error.png — image, 239 KB, on the bug\n2. old.xls — old Office file, size unknown, in a comment from the customer (can't be opened: old .doc/.xls/.ppt format)");
  });

  it("sniffs images from their bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Buffer.from("ffd8ffe000", "hex"))).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(Buffer.from("hello"))).toBeNull();
  });
});

describe("openAttachment", () => {
  it("gives images and PDFs to the model as files", async () => {
    const img = await openAttachment(att({ name: "shot.png", kind: "image" }), PNG);
    expect(img).toMatchObject({ type: "media", media: { mimeType: "image/png", name: "shot.png" } });
    const pdf = await openAttachment(att({ name: "spec.pdf", kind: "pdf" }), PDF);
    expect(pdf).toMatchObject({ type: "media", media: { mimeType: "application/pdf", data: PDF.toString("base64") } });
  });

  it("refuses a file that isn't what its name says", async () => {
    expect(await openAttachment(att({ name: "shot.png", kind: "image" }), Buffer.from("not an image"))).toMatchObject({ type: "error" });
    expect(await openAttachment(att({ name: "spec.pdf", kind: "pdf" }), Buffer.from("nope"))).toMatchObject({ type: "error" });
    expect(await openAttachment(att({ name: "x.bin", kind: "other" }), Buffer.from([0, 1, 2, 0, 255]))).toMatchObject({ type: "error" });
    expect(await openAttachment(att({ name: "old.doc", kind: "office_legacy" }), Buffer.from("x"))).toMatchObject({ type: "error", message: expect.stringMatching(/\.docx/) });
  });

  it("shows long text 300 lines at a time, numbered, with where to go next", async () => {
    const log = Array.from({ length: 700 }, (_, i) => `line ${i + 1}`).join("\n");
    const first = await openAttachment(att({ name: "app.log" }), Buffer.from(log));
    expect(first.type).toBe("text");
    const text = (first as { text: string }).text;
    expect(text).toMatch(/^Attachment 1 \(app\.log\) — lines 1–300 of 700 — more: view_attachment with startLine 301/);
    expect(text).toMatch(/\n {4}1\| line 1\n/);
    expect(text).not.toMatch(/line 301/);
    const later = await openAttachment(att({ name: "app.log" }), Buffer.from(log), { startLine: 601 });
    expect((later as { text: string }).text).toMatch(/lines 601–700 of 700\n/);
  });

  it("masks text when asked (tickets)", () => {
    expect(textWindow("x", "user jane@example.com called +44 7700 900123", 1, maskPersonal)).toMatch(/user \[email\] called \[phone\]/);
  });

  it("reads Word and Excel files as text", async () => {
    const word = await openAttachment(att({ name: "steps.docx", kind: "docx" }), await docx(["Error 500 &amp; crash", "Then it froze"]));
    expect((word as { text: string }).text).toMatch(/1\| Error 500 & crash\n\s+2\| Then it froze/);
    const sheet = await openAttachment(att({ name: "orders.xlsx", kind: "xlsx" }), await xlsx());
    expect((sheet as { text: string }).text).toMatch(/## Sheet: Orders/);
    expect((sheet as { text: string }).text).toMatch(/1\t9\.5\tfailed/);
  });

  it("lists a zip, opens files inside it, and never opens secrets or nested zips", async () => {
    const zip = await zipOf({ "logs/app.log": "boom at checkout", "shots/err.png": PNG, ".env": "KEY=1", "inner.zip": Buffer.from("PK") });
    const z = att({ ref: "2", name: "bundle.zip", kind: "zip" });
    const listing = (await openAttachment(z, zip)) as { type: string; text: string };
    expect(listing.type).toBe("text");
    expect(listing.text).toMatch(/holds 4 files\. Open one with view_attachment "2\/<path>"/);
    expect(listing.text).toMatch(/\.env — .* \(not readable: may hold secrets\)/);
    expect(await openAttachment(z, zip, { entry: "LOGS/app.log" })).toMatchObject({ type: "text", text: expect.stringMatching(/boom at checkout/) });
    expect(await openAttachment(z, zip, { entry: "shots/err.png" })).toMatchObject({ type: "media", media: { mimeType: "image/png" } });
    expect(await openAttachment(z, zip, { entry: ".env" })).toMatchObject({ type: "error", message: expect.stringMatching(/secrets/) });
    expect(await openAttachment(z, zip, { entry: "inner.zip" })).toMatchObject({ type: "error", message: expect.stringMatching(/zip inside the zip/) });
    expect(await openAttachment(z, zip, { entry: "missing.txt" })).toMatchObject({ type: "error" });
    expect(await openAttachment(att({ name: "a.log" }), Buffer.from("x"), { entry: "y" })).toMatchObject({ type: "error" });
  });

  it("says so when a zip is broken", async () => {
    expect(await openAttachment(att({ name: "bad.zip", kind: "zip" }), Buffer.from("not a zip"))).toMatchObject({ type: "error", message: expect.stringMatching(/couldn't be read/) });
  });
});

// ── The service ──────────────────────────────────────────────────────────────

type Reply = { status?: number; body?: Buffer; length?: number };
function makeService(files: Record<string, Reply> = {}, rows: { bugs?: any[]; requests?: any[]; comments?: any[] | Error } = {}) {
  const fetchImpl = jest.fn(async (url: string) => {
    const r = files[url.split("?")[0]] ?? { status: 404 };
    const body = r.body ?? Buffer.alloc(0);
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      url,
      headers: { get: (h: string) => (h === "content-length" && r.length !== undefined ? String(r.length) : null) },
      arrayBuffer: async () => Uint8Array.from(body).buffer,
    };
  });
  const storage = { signedDownloadUrl: jest.fn((publicId: string, type: string) => `https://api.cloudinary.com/v1_1/demo/${type}/download/${publicId}`) };
  const repos = {
    bugs: { findByBug: jest.fn(async () => rows.bugs ?? []) },
    requests: { findByFeatureRequest: jest.fn(async () => rows.requests ?? []) },
    comments: { findByFeedback: jest.fn(async () => (rows.comments instanceof Error ? Promise.reject(rows.comments) : rows.comments ?? [])) },
  };
  const service = new AgentAttachmentService(fetchImpl as any, storage, repos as any);
  return { service, fetchImpl, storage, repos };
}

const bugRow = (id: string, fileName: string, mimeType: string, createdAt: string) => ({ id, fileName, mimeType, fileUrl: `${CDN}/${id}/${fileName}`, filePublicId: `pub-${id}`, fileSizeBytes: "2048", createdAt });

describe("AgentAttachmentService", () => {
  it("numbers a bug's attachments oldest first, with their kinds", async () => {
    const { service } = makeService({}, { bugs: [bugRow("b", "logs.zip", "application/zip", "2026-12-02"), bugRow("a", "shot.png", "image/png", "2026-12-01")] });
    const list = await service.forBug("bug-1");
    expect(list.map((a) => [a.ref, a.name, a.kind, a.resourceType, a.bytes])).toEqual([
      ["1", "shot.png", "image", "image", 2048],
      ["2", "logs.zip", "zip", "raw", 2048],
    ]);
  });

  it("lists a ticket's screenshots, then files from its conversation, masked and without names", async () => {
    const { service } = makeService({}, {
      comments: [
        { authorType: "submitter", authorName: "Jane Doe", attachments: [{ url: `${CDN}/r/x.zip`, publicId: "p1", name: "jane@example.com-logs.zip", mimeType: "application/zip", bytes: 99 }] },
        { authorType: "staff", authorRole: "it_support", authorName: "Sam", attachments: [{ url: `${CDN}/r/n.pdf`, publicId: "p2", name: "notes.pdf", mimeType: "application/pdf", bytes: 5 }] },
      ],
    });
    const list = await service.forTicket({ id: "fb", attachments: [{ id: "s1", url: `${CDN}/image/upload/abc.jpg`, publicId: "s1" }] }, maskPersonal);
    expect(list.map((a) => [a.ref, a.name, a.kind, a.source])).toEqual([
      ["1", "screenshot-1.jpg", "image", "with the ticket"],
      ["2", "[email].zip", "zip", "in a comment from the customer"],
      ["3", "notes.pdf", "pdf", "in a comment from IT support"],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/Jane|Sam/);
  });

  it("still gives the screenshots when the conversation can't be read", async () => {
    const { service } = makeService({}, { comments: new Error("Firestore down") });
    expect(await service.forTicket({ id: "fb", attachments: [{ id: "s1", url: `${CDN}/a.png` }] })).toHaveLength(1);
  });

  it("only downloads from Cloudinary, and refuses files that are too large", async () => {
    const { service, fetchImpl } = makeService({ [`${CDN}/big.log`]: { body: Buffer.from("x"), length: 50 * 1024 * 1024 } });
    const evil = await service.view([att({ url: "https://evil.example.com/a.log" })], "1", 1);
    expect(evil).toMatchObject({ type: "error", message: expect.stringMatching(/isn't stored where ServiceDesk4u keeps files/) });
    const local = await service.view([att({ url: "http://res.cloudinary.com/demo/a.log" })], "1", 1);
    expect(local).toMatchObject({ type: "error" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await service.view([att({ url: `${CDN}/big.log` })], "1", 1)).toMatchObject({ type: "error", message: expect.stringMatching(/too large/) });
  });

  it("uses a signed URL when public delivery is blocked, and caches downloads", async () => {
    const { service, fetchImpl, storage } = makeService({
      [`${CDN}/raw/upload/logs.zip`]: { status: 401 },
      "https://api.cloudinary.com/v1_1/demo/raw/download/pub-z": { body: await zipOf({ "a.log": "hello" }) },
    });
    const z = att({ ref: "1", name: "logs.zip", kind: "zip", url: `${CDN}/raw/upload/logs.zip`, publicId: "pub-z" });
    expect(await service.view([z], "1/a.log", 1)).toMatchObject({ type: "text", text: expect.stringMatching(/hello/) });
    expect(storage.signedDownloadUrl).toHaveBeenCalledWith("pub-z", "raw");
    await service.view([z], "1", 1);
    expect(fetchImpl).toHaveBeenCalledTimes(2); // the blocked URL once, the signed one once — then cached
  });

  it("explains a bad reference", async () => {
    const { service } = makeService();
    expect(await service.view([], "1", 1)).toMatchObject({ type: "error", message: "Nothing is attached here." });
    expect(await service.view([att()], "7", 1)).toMatchObject({ type: "error", message: expect.stringMatching(/1–1/) });
  });

  describe("resolveViews", () => {
    const h = (action: string, path = "", observation = "") => ({ action, path, pattern: "", startLine: 1, thought: "", note: "", observation });

    it("attaches an image only on the step right after it was opened", async () => {
      const { service } = makeService({ [`${CDN}/shot.png`]: { body: PNG } });
      const list = [att({ ref: "1", name: "shot.png", kind: "image", url: `${CDN}/shot.png` })];
      const now = await service.resolveViews(list, [h("list_dir", "", "src/"), h("view_attachment", "1")]);
      expect(now.media).toHaveLength(1);
      expect(now.history[1].observation).toMatch(/attached to THIS request/);
      expect(now.history[0].observation).toBe("src/");
      const later = await service.resolveViews(list, [h("view_attachment", "1"), h("read_file", "a.ts", "code")]);
      expect(later.media).toHaveLength(0);
      expect(later.history[0].observation).toMatch(/rely on your note/);
    });

    it("keeps the text of the last three views; older ones live in the notes", async () => {
      const { service } = makeService({ [`${CDN}/raw/upload/file.txt`]: { body: Buffer.from("log text") } });
      const views = Array.from({ length: 5 }, () => h("view_attachment", "1"));
      const { history, media } = await service.resolveViews([att()], views);
      expect(media).toEqual([]);
      expect(history.map((x) => (x.observation ? "text" : ""))).toEqual(["", "", "text", "text", "text"]);
    });

    it("turns problems into an error the agent can read, and masks ticket text", async () => {
      const { service } = makeService({ [`${CDN}/raw/upload/file.txt`]: { body: Buffer.from("mail jane@example.com") } });
      const { history } = await service.resolveViews([att()], [h("view_attachment", "9"), h("view_attachment", "1")], maskPersonal);
      expect(history[0].observation).toMatch(/^Error: There's no attachment "9"/);
      expect(history[1].observation).toMatch(/mail \[email\]/);
    });
  });
});
