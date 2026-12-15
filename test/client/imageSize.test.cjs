"use strict";

// Node test: the size of a picture document and its placement on the paper
// (src/imageSize.js, src/pdfFit.js -> fitImageToPaper).
//
// A document delivered as a picture (the server renders every PDF page to a
// JPEG at 200 DPI) has no PDF page box: its natural size on paper is its pixels
// at that DPI. The print zoom gate and the placement use that size, so the
// calibrated zoom and offset apply to pictures exactly as to PDFs.
//
// Run with:  node test/client/imageSize.test.cjs   (or: npm test)

const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const SIZE = pathToFileURL(path.join(ROOT, "src", "imageSize.js")).href;
const FIT = pathToFileURL(path.join(ROOT, "src", "pdfFit.js")).href;

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  }
}
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function near(actual, expected, tolerance, label) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${label || "value"}: expected ~${expected}, got ${actual}`);
  }
}

// A 1x1 PNG.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

// The first bytes of a JPEG: SOI, then a SOF0 frame saying 20 x 10.
const FAKE_JPEG = Buffer.from([
  0xff, 0xd8, // SOI
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x0a, 0x00, 0x14, 0x03,
  0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
]);

// A GIF with a 7 x 5 logical screen.
const FAKE_GIF = Buffer.concat([
  Buffer.from("GIF89a", "ascii"),
  Buffer.from([0x07, 0x00, 0x05, 0x00]),
  Buffer.alloc(16),
]);

// A4 paper as src/paperSize.js reports the Canon MF410 (6 mm clear).
const PAPER = { widthPt: 595.28, heightPt: 841.89, insetPt: 6 * (72 / 25.4) };

async function main() {
  const { imageSize, imagePageSize } = await import(SIZE);
  const { fitImageToPaper } = await import(FIT);

  check("the size of a PNG is read from its header", () => {
    const size = imageSize(TINY_PNG);
    eq(size && size.format, "png", "format");
    eq(size && size.width, 1, "width");
    eq(size && size.height, 1, "height");
  });

  check("the size of a JPEG is read from its SOF frame", () => {
    const size = imageSize(FAKE_JPEG);
    eq(size && size.format, "jpeg", "format");
    eq(size && size.width, 20, "width");
    eq(size && size.height, 10, "height");
  });

  check("the size of a GIF is read from its screen descriptor", () => {
    const size = imageSize(FAKE_GIF);
    eq(size && size.format, "gif", "format");
    eq(size && size.width, 7, "width");
    eq(size && size.height, 5, "height");
  });

  check("bytes that are not a picture have no size", () => {
    eq(imageSize(Buffer.from("%PDF-1.7 not a picture at all")), null, "pdf bytes");
    eq(imageSize(Buffer.alloc(0)), null, "empty");
    eq(imageSize(null), null, "null");
  });

  check("a picture's size on paper is its pixels at the DPI it was rendered at", () => {
    // 1 px at 200 DPI is 0.36 pt; at DPI 1 it is a 72 pt page.
    near(imagePageSize(TINY_PNG).width, 72 / 200, 0.001, "default dpi width");
    near(imagePageSize(TINY_PNG, 1).height, 72, 0.001, "dpi 1 height");
    eq(imagePageSize(Buffer.from("not an image")), null, "unreadable");
  });

  await checkAsync("a picture is placed on a page of the printer's paper", async () => {
    const fitted = await fitImageToPaper(TINY_PNG, PAPER, { dpi: 1 });
    ok(fitted && fitted.bytes, "the picture was not placed");
    eq(fitted.pages, 1, "pages");
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(fitted.bytes);
    const size = doc.getPage(0).getSize();
    near(size.width, PAPER.widthPt, 0.5, "sheet width");
    near(size.height, PAPER.heightPt, 0.5, "sheet height");
    // A 72x72 pt picture fits A4 at its own size: the automatic fit never shrinks it.
    eq(fitted.scale, 1, "automatic scale");
  });

  await checkAsync("a calibrated zoom draws the picture at exactly that scale", async () => {
    const fitted = await fitImageToPaper(TINY_PNG, PAPER, {
      dpi: 1,
      scale: 1.2,
      offset: { dx: 2, dy: -1 },
    });
    ok(fitted && fitted.bytes, "the zoomed picture was not placed");
    eq(fitted.scale, 1.2, "calibrated scale");
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(fitted.bytes);
    near(doc.getPage(0).getSize().width, PAPER.widthPt, 0.5, "sheet width stays the paper");
  });

  await checkAsync("a format pdf-lib cannot embed is left to the printer", async () => {
    eq(await fitImageToPaper(FAKE_GIF, PAPER, { dpi: 1 }), null, "gif");
    eq(await fitImageToPaper(Buffer.from("not an image"), PAPER), null, "junk");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
