// shared/services/tests/storage.service.spec.js
// StorageService.readFile: the bytes of a stored file for the API to hand to a
// signed-in user. The storage account can block public links to PDFs and zips,
// so raw files are read through a signed API URL and images through their public
// link. The Cloudinary client is mocked: nothing here talks to the network.
jest.mock("../../../infrastructure/storage/cloudinaryClient", () => ({
  cloudinary: {
    utils: { private_download_url: jest.fn() },
    uploader: { upload_stream: jest.fn(), destroy: jest.fn() },
  },
}));

const { StorageService } = require("../storage.service");

const MB = 1024 * 1024;

function response({ status = 200, body = [1, 2, 3], length } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (h) => (h === "content-length" && length !== undefined ? String(length) : null) },
    arrayBuffer: async () => (typeof body === "number" ? new ArrayBuffer(body) : Uint8Array.from(body).buffer),
  };
}

function setup(fetchResult = response()) {
  const fetchImpl = jest.fn(async () => {
    if (fetchResult instanceof Error) throw fetchResult;
    return fetchResult;
  });
  const storage = new StorageService(fetchImpl);
  // The signed link is a plain string here; building a real one is Cloudinary's job.
  const signed = jest
    .spyOn(storage, "signedDownloadUrl")
    .mockImplementation((id, type) => `https://api.cloudinary.example/${type}/download?id=${id}`);
  return { storage, fetchImpl, signed };
}

const zip = { url: "https://cdn.example/raw/upload/a/b.zip", publicId: "a/b.zip", mimeType: "application/zip" };
const png = { url: "https://cdn.example/image/upload/a/shot.png", publicId: "a/shot", mimeType: "image/png" };

describe("StorageService.readFile", () => {
  it("reads a raw file (zip, PDF) with a signed URL, not its public link", async () => {
    const { storage, fetchImpl, signed } = setup();

    const file = await storage.readFile(zip);

    expect(signed).toHaveBeenCalledWith("a/b.zip", "raw");
    expect(fetchImpl).toHaveBeenCalledWith("https://api.cloudinary.example/raw/download?id=a/b.zip");
    expect(file.mimeType).toBe("application/zip");
    expect([...file.buffer]).toEqual([1, 2, 3]);
  });

  it("reads an image from its public link", async () => {
    const { storage, fetchImpl, signed } = setup();

    await storage.readFile(png);

    expect(signed).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledWith(png.url);
  });

  it("lets the resource type override the mime type", async () => {
    // Where Cloudinary keeps a file is what decides how it is read, so a record
    // that stored its resource type (IT requests do) wins over its mime type.
    const asImage = setup();
    await asImage.storage.readFile({ ...zip, mimeType: "application/zip", resourceType: "image" });
    expect(asImage.fetchImpl).toHaveBeenCalledWith(zip.url);

    const asRaw = setup();
    await asRaw.storage.readFile({ ...png, resourceType: "raw" });
    expect(asRaw.signed).toHaveBeenCalledWith("a/shot", "raw");
  });

  it("falls back to a generic type when none was stored", async () => {
    const { storage } = setup();
    await expect(storage.readFile({ ...zip, mimeType: null })).resolves.toMatchObject({
      mimeType: "application/octet-stream",
    });
  });

  it("answers 502 when storage refuses", async () => {
    const { storage } = setup(response({ status: 401 }));
    await expect(storage.readFile(zip)).rejects.toMatchObject({ statusCode: 502 });
  });

  it("answers 502 when storage can't be reached", async () => {
    const { storage } = setup(new Error("ECONNRESET"));
    await expect(storage.readFile(zip)).rejects.toMatchObject({ statusCode: 502 });
  });

  it("refuses a file that announces itself as far larger than uploads allow", async () => {
    const { storage } = setup(response({ length: 26 * MB }));
    await expect(storage.readFile(zip)).rejects.toMatchObject({ statusCode: 413 });
  });

  it("refuses a file that turns out larger than it announced", async () => {
    // No content-length (or a wrong one): the size is checked on what arrived.
    const { storage } = setup(response({ body: 26 * MB }));
    await expect(storage.readFile(zip)).rejects.toMatchObject({ statusCode: 413 });
  });

  it("reads a file right at the limit", async () => {
    const { storage } = setup(response({ length: 25 * MB, body: 25 * MB }));
    const file = await storage.readFile(zip);
    expect(file.buffer.length).toBe(25 * MB);
  });
});
