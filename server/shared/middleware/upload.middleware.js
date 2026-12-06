// shared/middleware/upload.middleware.js
// multer factories. memoryStorage only — files never touch disk; buffers go straight to Cloudinary.
const multer = require("multer");
const { AppError } = require("../errors/AppError");

const memoryStorage = multer.memoryStorage();
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

function imageFileFilter(_req, file, cb) {
  if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new AppError("Only PNG, JPEG, and WebP images are allowed", 422));
  }
}

function uploadSingle(field, maxMb = 5) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: imageFileFilter,
  }).single(field);
}

function uploadMany(field, maxCount = 10, maxMb = 5) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: maxCount },
    fileFilter: imageFileFilter,
  }).array(field, maxCount);
}

const ALLOWED_SHEET_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.ms-excel", // .xls (some browsers send this for .xlsx)
  "application/octet-stream",
];

function sheetFileFilter(_req, file, cb) {
  const okType = ALLOWED_SHEET_TYPES.includes(file.mimetype);
  const okExt = /\.xlsx?$/i.test(file.originalname || "");
  if (okType || okExt) {
    cb(null, true);
  } else {
    cb(new AppError("Only .xlsx spreadsheet files are allowed", 422));
  }
}

function uploadSpreadsheet(field, maxMb = 5) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: sheetFileFilter,
  }).single(field);
}

// Ticket comment attachments: screenshots or common documents. PDFs/Office
// files go through StorageService.uploadRaw instead of uploadImage — see
// feedbackComment.service.ts.
const ALLOWED_DOCUMENT_TYPES = [
  "application/pdf",
  "application/msword", // .doc
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/vnd.ms-excel", // .xls
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
];
const ALLOWED_COMMENT_ATTACHMENT_TYPES = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_DOCUMENT_TYPES];

function commentAttachmentFileFilter(_req, file, cb) {
  // Some browsers send application/octet-stream for .doc/.xls — same
  // extension-fallback trick as sheetFileFilter above.
  const okType = ALLOWED_COMMENT_ATTACHMENT_TYPES.includes(file.mimetype);
  const okExt = /\.(pdf|docx?|xlsx?|png|jpe?g|webp)$/i.test(file.originalname || "");
  if (okType || okExt) {
    cb(null, true);
  } else {
    cb(new AppError("Only images, PDF, Word, or Excel files are allowed", 422));
  }
}

function uploadCommentAttachments(field, maxCount = 5, maxMb = 10) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: maxCount },
    fileFilter: commentAttachmentFileFilter,
  }).array(field, maxCount);
}

// Attachments on bugs, feature requests and ticket comments: screenshots,
// documents, text files (logs, exports, configs, HAR captures) and zip
// archives — anything that helps someone (or the AI agents) understand the
// problem. Images go to Cloudinary as images, everything else as raw files.
const ALLOWED_TEXT_TYPES = [
  "text/plain",
  "text/csv",
  "text/markdown",
  "text/xml",
  "text/yaml",
  "application/xml",
  "application/json",
  "application/x-ndjson",
  "application/x-yaml",
];
const ALLOWED_ARCHIVE_TYPES = ["application/zip", "application/x-zip-compressed", "application/x-zip"];
// Flow videos and ticket screen recordings: a screen recording from the browser
// extension (WebM) or uploaded from a computer (MP4, MOV).
const ALLOWED_VIDEO_TYPES = ["video/webm", "video/mp4", "video/quicktime"];
const VIDEO_EXTENSIONS = /\.(webm|mp4|mov)$/i;

const ALLOWED_ATTACHMENT_TYPES = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_DOCUMENT_TYPES, ...ALLOWED_TEXT_TYPES, ...ALLOWED_ARCHIVE_TYPES];
const ATTACHMENT_EXTENSIONS = /\.(png|jpe?g|webp|pdf|docx?|xlsx?|csv|txt|log|md|json|ndjson|xml|ya?ml|har|zip)$/i;

// What a file really is, when the browser only says application/octet-stream
// (common for .log, .har, .zip, .webm and .md files), or sends codec suffixes
// like "video/webm;codecs=vp9,opus".
const MIME_BY_EXTENSION = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  webm: "video/webm",
  mp4: "video/mp4",
  mov: "video/quicktime",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  json: "application/json",
  ndjson: "application/x-ndjson",
  har: "application/json",
  xml: "application/xml",
  yml: "application/x-yaml",
  yaml: "application/x-yaml",
  zip: "application/zip",
};
function normaliseMimeType(fileName, mimetype) {
  const base = String(mimetype || "").split(";")[0].trim().toLowerCase();
  if (base && base !== "application/octet-stream" && (ALLOWED_ATTACHMENT_TYPES.includes(base) || ALLOWED_VIDEO_TYPES.includes(base))) {
    return base;
  }
  const ext = String(fileName || "").split(".").pop().toLowerCase();
  return MIME_BY_EXTENSION[ext] || base || "application/octet-stream";
}

function attachmentFileFilter(_req, file, cb) {
  const base = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
  const okType = ALLOWED_ATTACHMENT_TYPES.includes(base);
  const okExt = ATTACHMENT_EXTENSIONS.test(file.originalname || "");
  if (okType || okExt) {
    cb(null, true);
  } else {
    cb(new AppError("Only images, PDF, Word, Excel, text or log files, and zip archives are allowed", 422));
  }
}

function uploadFiles(field, maxCount = 10, maxMb = 10) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: maxCount },
    fileFilter: attachmentFileFilter,
  }).array(field, maxCount);
}

// Ticket thread attachments (staff & customer): everything uploadFiles allows,
// plus screen-recording videos (WebM/MP4/MOV) from the browser extension.
function ticketFileFilter(_req, file, cb) {
  const base = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
  const okType = ALLOWED_ATTACHMENT_TYPES.includes(base) || ALLOWED_VIDEO_TYPES.includes(base);
  const okExt = ATTACHMENT_EXTENSIONS.test(file.originalname || "") || VIDEO_EXTENSIONS.test(file.originalname || "");
  if (okType || okExt) {
    cb(null, true);
  } else {
    cb(new AppError("Only images, videos (WebM, MP4, MOV), PDF, Word, Excel, text/log files, and zip archives are allowed", 422));
  }
}

function uploadTicketFiles(field, maxCount = 5, maxMb = 25) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: maxCount },
    fileFilter: ticketFileFilter,
  }).array(field, maxCount);
}

function videoFileFilter(_req, file, cb) {
  // The extension can send "video/webm;codecs=vp9": only the type counts.
  const type = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
  if (ALLOWED_VIDEO_TYPES.includes(type)) {
    cb(null, true);
  } else {
    cb(new AppError("Only WebM, MP4 or MOV videos are allowed", 422));
  }
}

function uploadVideo(field, maxMb = 100) {
  return multer({
    storage: memoryStorage,
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: videoFileFilter,
  }).single(field);
}

module.exports = {
  uploadSingle,
  uploadVideo,
  ALLOWED_VIDEO_TYPES,
  uploadMany,
  uploadSpreadsheet,
  uploadCommentAttachments,
  uploadFiles,
  uploadTicketFiles,
  normaliseMimeType,
  attachmentFileFilter,
  ALLOWED_IMAGE_TYPES,
  ALLOWED_ATTACHMENT_TYPES,
  ALLOWED_SHEET_TYPES,
  ALLOWED_DOCUMENT_TYPES,
  ALLOWED_COMMENT_ATTACHMENT_TYPES,
};
