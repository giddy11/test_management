// shared/services/storage.service.js
// The only layer that talks to Cloudinary. Controllers/repositories never call it directly.
const { cloudinary } = require("../../infrastructure/storage/cloudinaryClient");
const { AppError } = require("../errors/AppError");

// Uploads are capped well below this (upload.middleware); it only stops a stray
// huge object from being pulled into memory when the server reads a file.
const MAX_READ_BYTES = 25 * 1024 * 1024;

// A video's card picture: the frame at 1 s, at most 640 px wide.
const VIDEO_POSTER_TRANSFORMATION = "so_1,w_640,c_limit";

class StorageService {
  static Instance = new StorageService();
  constructor(fetchImpl = (url) => fetch(url)) {
    this.fetchImpl = fetchImpl;
  }

  // Streams a buffer to Cloudinary. Returns the CDN url + publicId (needed for deletes).
  async uploadImage(buffer, options) {
    const maxDimension = options.maxDimension ?? 2000;
    const uploadOptions = {
      folder: options.folder,
      public_id: options.publicId,
      resource_type: "image",
      overwrite: true,
      transformation: options.transformation ?? [
        { width: maxDimension, height: maxDimension, crop: "limit" },
        { quality: "auto", fetch_format: "auto" },
      ],
    };

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
        if (error || !result) {
          reject(new AppError("File upload failed", 500));
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes,
        });
      });
      stream.end(buffer);
    });
  }

  // Non-image files (PDF/Word/Excel/etc.) — Cloudinary stores these under a
  // separate "raw" resource type, with no image transformations applied.
  // options.fileName keeps the original name (and so the extension) in the
  // URL, so a downloaded log or zip opens with the right program.
  async uploadRaw(buffer, options) {
    const uploadOptions = {
      folder: options.folder,
      public_id: options.publicId,
      resource_type: "raw",
      overwrite: true,
      ...(options.fileName && !options.publicId ? { filename_override: options.fileName, use_filename: true, unique_filename: true } : {}),
    };

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
        if (error || !result) {
          reject(new AppError("File upload failed", 500));
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          bytes: result.bytes,
        });
      });
      stream.end(buffer);
    });
  }

  // A screen recording. Cloudinary keeps videos apart from images and raw files
  // ("video" resource type) and serves them with a streaming-friendly URL.
  // options.mp4Copy: also make an MP4 copy (for Safari, which can't play WebM,
  // and Chrome, which can't play most .mov files), in the background. Made on
  // the fly instead, it would fail for videos over the plan's "online video
  // transformation" limit (40 MB on Cloudinary's free plan); made eagerly it
  // works up to the upload limit. It's served at the same address with .mp4.
  // options.poster: also a still from the first second, for the video's card,
  // at …/video/upload/so_1,w_640,c_limit/…/<id>.jpg (the web app builds the
  // same address: client/src/components/flowVideos/media.ts).
  async uploadVideo(buffer, options) {
    const eager = [
      ...(options.mp4Copy ? [{ format: "mp4" }] : []),
      ...(options.poster ? [{ raw_transformation: VIDEO_POSTER_TRANSFORMATION, format: "jpg" }] : []),
    ];
    const uploadOptions = {
      folder: options.folder,
      public_id: options.publicId,
      resource_type: "video",
      overwrite: true,
      ...(eager.length ? { eager, eager_async: true } : {}),
    };

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
        if (error || !result) {
          reject(new AppError("The video couldn't be stored. It may be larger than the storage account accepts.", 502));
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          bytes: result.bytes,
          duration: result.duration,
          format: result.format,
        });
      });
      stream.end(buffer);
    });
  }

  async deleteVideo(publicId) {
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: "video" });
  }

  // An image or a raw file, whichever this attachment was stored as.
  async uploadFile(buffer, { folder, fileName, mimeType }) {
    return mimeType && mimeType.startsWith("image/") ? this.uploadImage(buffer, { folder }) : this.uploadRaw(buffer, { folder, fileName });
  }

  async deleteFile(publicId, mimeType) {
    return mimeType && mimeType.startsWith("image/") ? this.deleteImage(publicId) : this.deleteRaw(publicId);
  }

  // A signed API URL for a stored file. It works even when the account blocks
  // public delivery of PDFs and zips — used when the server itself reads an
  // attachment (the AI agents, readFile below), never handed to a browser.
  signedDownloadUrl(publicId, resourceType) {
    return cloudinary.utils.private_download_url(publicId, "", { resource_type: resourceType, type: "upload", expires_at: Math.floor(Date.now() / 1000) + 300 });
  }

  // The bytes of a stored file, for the API to hand to a signed-in user who has
  // already passed the access check on the record it belongs to. The account can
  // block public links to PDFs and zips (the browser gets a 401), so raw files
  // are read through a signed API URL; images keep their public link, which is
  // never blocked. `file`: { url, publicId, mimeType?, resourceType? }.
  async readFile({ url, publicId, mimeType, resourceType }) {
    const isImage = resourceType ? resourceType === "image" : Boolean(mimeType && mimeType.startsWith("image/"));
    const isVideo = resourceType ? resourceType === "video" : Boolean(mimeType && mimeType.startsWith("video/"));
    const source = isImage || isVideo ? url : this.signedDownloadUrl(publicId, "raw");

    let res;
    try {
      res = await this.fetchImpl(source);
    } catch {
      throw new AppError("Couldn't reach file storage", 502);
    }
    if (!res.ok) throw new AppError("Couldn't fetch the file from storage", 502);
    if (Number(res.headers.get("content-length")) > MAX_READ_BYTES) throw new AppError("File is too large to open here", 413);

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_READ_BYTES) throw new AppError("File is too large to open here", 413);
    return { buffer, mimeType: mimeType || "application/octet-stream" };
  }

  async deleteImage(publicId) {
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  }

  // The counterpart of uploadRaw — Cloudinary only finds a raw file when asked
  // for the raw resource type.
  async deleteRaw(publicId) {
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: "raw" });
  }

  // Upload new → then delete old. A failed upload never leaves the record imageless.
  async replaceImage(buffer, options, oldPublicId) {
    const result = await this.uploadImage(buffer, options);
    if (oldPublicId && oldPublicId !== result.publicId) {
      await this.deleteImage(oldPublicId).catch(() => {});
    }
    return result;
  }
}

module.exports = { StorageService };
