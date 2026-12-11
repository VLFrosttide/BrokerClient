"use strict";

// What the office actually sent, checked before it is handed to the printer.
//
// A print job that carries the wrong bytes does not fail: Chromium renders an
// error page (or nothing at all) and the printer produces a WHITE SHEET, while
// the client reports "Sent to the printer". Brokers reported exactly that. The
// three ways it happens here are a payload that is not what its name says (an
// error page saved as `policy.pdf`), a document wrapped in a `data:` URL (the
// wrapper is decoded as base64, so the file on disk is corrupt), and a binary
// blob named `.txt`.
//
// The bytes are therefore sniffed first; a mismatch is a clear failure on the
// document instead of a blank sheet. Nothing here is a validator of the office's
// paperwork - only "can this client print these bytes at all".
//
// No Electron here: plain data in, plain data out (test/client/documentBytes.test.cjs).

/** Base64 (or a `data:` URL carrying it) as bytes, or null when there is none. */
export function decodeDocument(base64) {
  const raw = String(base64 == null ? "" : base64).trim();
  if (!raw) return null;
  // "data:application/pdf;base64,JVBERi0..." - the prefix is not base64, and
  // decoding it as if it were corrupts every byte after it.
  const marker = raw.startsWith("data:") ? raw.indexOf(",") : -1;
  const body = marker >= 0 ? raw.slice(marker + 1) : raw;
  // Line-wrapped base64 (some proxies break it at 76 columns) is still base64.
  const clean = body.replace(/\s+/g, "");
  if (!clean) return null;
  const bytes = Buffer.from(clean, "base64");
  return bytes.length > 0 ? bytes : null;
}

// The formats this client can put on paper: a PDF is printed by Chromium's
// viewer, the images by its image document, text as text.
const IMAGE_SIGNATURES = [
  { format: "png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { format: "jpeg", bytes: [0xff, 0xd8, 0xff] },
  { format: "gif", bytes: [0x47, 0x49, 0x46, 0x38] },
  { format: "bmp", bytes: [0x42, 0x4d] },
  { format: "tiff", bytes: [0x49, 0x49, 0x2a, 0x00] },
  { format: "tiff", bytes: [0x4d, 0x4d, 0x00, 0x2a] },
  { format: "ico", bytes: [0x00, 0x00, 0x01, 0x00] },
];

function startsWith(bytes, signature) {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * What these bytes are, as far as printing is concerned.
 *
 * @param {Buffer} bytes
 * @returns {"pdf"|"png"|"jpeg"|"gif"|"bmp"|"tiff"|"ico"|"webp"|"svg"|"text"|"binary"|""}
 *   "text" for printable text, "binary" for bytes with NULs, "" for something
 *   this client does not recognise (a Word file, an archive, ...).
 */
export function documentFormat(bytes) {
  if (!bytes || !bytes.length) return "";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  for (const signature of IMAGE_SIGNATURES) {
    if (startsWith(bytes, signature.bytes)) return signature.format;
  }
  // RIFF....WEBP
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && bytes.length > 11) {
    if (bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  }
  const head = bytes.subarray(0, 400).toString("latin1").trimStart();
  if (head.startsWith("<svg") || head.startsWith("<?xml")) return "svg";

  // Text: no NUL and almost nothing outside the printable range.
  const sample = bytes.subarray(0, 4000);
  if (sample.includes(0)) return "binary";
  let odd = 0;
  for (const byte of sample) {
    const printable =
      (byte >= 0x20 && byte < 0x7f) ||
      byte === 0x09 ||
      byte === 0x0a ||
      byte === 0x0d ||
      byte === 0x0c ||
      byte >= 0x80; // UTF-8 continuation/lead bytes
    if (!printable) odd += 1;
  }
  return odd / sample.length > 0.1 ? "binary" : "text";
}

// The formats that are a picture: printed on a page of their own, scaled to the
// sheet (src/printSheet.js), because Chromium lays a bare image out as a web
// page sized by the print window - offset, cut, and spilling onto a second sheet.
const IMAGE_FORMATS = new Set([
  "png",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "tiff",
  "ico",
  "svg",
]);

/** Is `format` (from documentFormat) an image this client prints? */
export function isImageFormat(format) {
  return IMAGE_FORMATS.has(String(format || "").toLowerCase());
}

/** What the file name and MIME type say the document should be. */
export function expectedFormat(mimeType, filename) {
  const mime = String(mimeType || "").toLowerCase();
  const name = String(filename || "").toLowerCase();
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|tiff?|ico)$/.test(name)) {
    return "image";
  }
  if (mime.startsWith("text/") || /\.(txt|log|csv)$/.test(name)) return "text";
  return "";
}

/**
 * Why these bytes cannot be printed, or "" when they can.
 *
 * @param {Buffer} bytes
 * @param {{mimeType?: string, filename?: string}} file
 * @returns {string}
 */
export function documentProblem(bytes, file = {}) {
  if (!bytes || !bytes.length) return "the document has no content";
  const expected = expectedFormat(file.mimeType, file.filename);
  const actual = documentFormat(bytes);

  if (expected === "pdf" && actual !== "pdf") {
    return `the file is not a PDF (${actual || "unrecognised content"})`;
  }
  if (expected === "image" && !isImageFormat(actual)) {
    return `the file is not an image this client can print (${actual || "unrecognised content"})`;
  }
  if (expected === "text" && actual !== "text") {
    return `the file is not readable text (${actual || "unrecognised content"})`;
  }
  if (!expected && actual === "binary") {
    return "the file is not a document this client can print";
  }
  return "";
}
