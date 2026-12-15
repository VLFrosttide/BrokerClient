"use strict";

// Node test: the page a broker calibrates the print zoom on
// (src/printPreview.js, with src/pdfFit.js).
//
// The window shows the document's CONTENT over a blank sheet of the printer's
// paper. That means:
//   * the sheet is the printer's paper (A4 on every machine reported), never the
//     document's own page box - the broker is judging the paper's edge;
//   * the content is drawn at the zoom and nothing else is (no shrink towards
//     the printable border, no enlargement);
//   * a document pdf-lib cannot read is refused, so main.js prints it the way it
//     always did instead of asking for a zoom nobody can see.
//
// Run with:  node test/client/printPreview.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
/** The drawing maths the preview and the print share (src/pdfFit.js). */
const FIT = pathToFileURL(path.join(ROOT, "src", "pdfFit.js")).href;
const MODULE = pathToFileURL(path.join(ROOT, "src", "printPreview.js")).href;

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
    throw new Error(
      `${label || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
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

// The paper src/paperSize.js reports for the Canon MF410: A4, 6 mm clear.
const PAPER = { widthPt: 595.28, heightPt: 841.89, insetPt: 6 * (72 / 25.4) };

/** One page per entry, each with a rectangle on it. */
async function samplePdf(pages = [{ width: 595.28, height: 841.89 }]) {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  for (const page of pages) {
    const sheet = doc.addPage([page.width, page.height]);
    sheet.drawRectangle({ x: 20, y: 20, width: 100, height: 50, color: rgb(0, 0, 0) });
  }
  return Buffer.from(await doc.save());
}

/**
 * The uncompressed content streams of a PDF, as text. pdf-lib writes them
 * Flate-compressed, so the drawing matrix is only readable after inflating.
 */
function contentOf(buffer) {
  const zlib = require("zlib");
  const raw = buffer.toString("latin1");
  let text = "";
  const pattern = /stream\r?\n/g;
  let match;
  while ((match = pattern.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const chunk = buffer.subarray(start, end);
    try {
      text += zlib.inflateSync(chunk).toString("latin1") + "\n";
    } catch {
      // an image or an uncompressed stream: not where the matrix lives
      text += chunk.toString("latin1") + "\n";
    }
  }
  return text;
}

async function main() {
  const { buildPreview, suggestedZoom } = await import(MODULE);
  const { placePlan } = await import(FIT);
  const { PDFDocument } = await import("pdf-lib");

  await checkAsync("the preview is a sheet of the printer's paper", async () => {
    const preview = await buildPreview(await samplePdf(), { scale: 0.9, paper: PAPER });
    ok(preview, "no preview was built for a plain PDF");
    const doc = await PDFDocument.load(preview.bytes);
    eq(doc.getPageCount(), 1, "pages");
    const size = doc.getPage(0).getSize();
    near(size.width, PAPER.widthPt, 0.5, "sheet width");
    near(size.height, PAPER.heightPt, 0.5, "sheet height");
  });

  await checkAsync("the content is drawn at the zoom, and only the content", async () => {
    const preview = await buildPreview(await samplePdf(), { scale: 0.9, paper: PAPER });
    // src/pdfFit.js draws the source page as a Form XObject at that scale; this
    // is the matrix pdf-lib writes for it.
    ok(/0\.9\d*\s+0\s+0\s+0\.9/.test(contentOf(preview.bytes)), "the page was not drawn at 90 %");
  });

  await checkAsync("100 % keeps the page at its own size, centred", async () => {
    const preview = await buildPreview(await samplePdf([{ width: 200, height: 200 }]), {
      scale: 1,
      paper: PAPER,
    });
    const plan = placePlan({ width: 200, height: 200 }, PAPER, 1);
    eq(plan.scale, 1, "the page is not resized");
    near(plan.x, (PAPER.widthPt - 200) / 2, 0.5, "centred across");
    near(plan.y, (PAPER.heightPt - 200) / 2, 0.5, "centred down");
    ok(preview, "no preview was built at 100 %");
  });

  await checkAsync("above 100 % the page is drawn larger than the sheet", async () => {
    // The broker may print at 150 % on purpose; the sheet (and the printer) cuts
    // what runs past its edge, and the preview must show exactly that.
    const plan = placePlan({ width: 595.28, height: 841.89 }, PAPER, 1.2);
    near(plan.scale, 1.2, 0.001, "the page was not drawn at 120 %");
    ok(plan.x < 0, `a page wider than the sheet starts before it: ${plan.x}`);
    ok(plan.y < 0, `a page taller than the sheet starts below it: ${plan.y}`);
    // and that scale really reaches the written PDF
    const preview = await buildPreview(await samplePdf(), { scale: 1.2, paper: PAPER });
    ok(/1\.2\s+0\s+0\s+1\.2/.test(contentOf(preview.bytes)), "120 % never reached the page");
  });

  await checkAsync("the page can be moved off the centre, by a percentage of the sheet", async () => {
    const page = { width: 595.28, height: 841.89 };
    const centred = placePlan(page, PAPER, 1);
    const moved = placePlan(page, PAPER, 1, { dx: 10, dy: -5 });
    // The offset is a percentage of the SHEET, exactly as the print applies it -
    // that is what makes the window and the printer agree.
    near(moved.x - centred.x, (10 / 100) * PAPER.widthPt, 0.01, "10 % across");
    near(moved.y - centred.y, (-5 / 100) * PAPER.heightPt, 0.01, "5 % down");
    // and that offset really reaches the written PDF
    const bytes = await samplePdf();
    const still = (await buildPreview(bytes, { scale: 1, paper: PAPER })).bytes;
    const shifted = (await buildPreview(bytes, { scale: 1, paper: PAPER, offset: { dx: 10 } })).bytes;
    ok(!still.equals(shifted), "the offset never reached the drawing");
  });

  await checkAsync("every page of the document gets a sheet", async () => {
    const preview = await buildPreview(
      await samplePdf([
        { width: 595.28, height: 841.89 },
        { width: 595.28, height: 841.89 },
      ]),
      { scale: 0.8, paper: PAPER }
    );
    eq((await PDFDocument.load(preview.bytes)).getPageCount(), 2, "pages");
  });

  await checkAsync("the zoom the client would use on its own is suggested", async () => {
    const zoom = await suggestedZoom(await samplePdf(), PAPER);
    // 6 mm clear on a 210 mm page: ~94 %.
    ok(zoom >= 90 && zoom <= 97, `unexpected suggestion: ${zoom}`);
  });

  await checkAsync("a document that cannot be read is refused", async () => {
    eq(await buildPreview(Buffer.from("not a pdf at all"), { scale: 0.9, paper: PAPER }), null);
    eq(await buildPreview(Buffer.alloc(0), { scale: 0.9, paper: PAPER }), null);
    eq(await buildPreview(null, { scale: 0.9, paper: PAPER }), null);
    eq(await suggestedZoom(Buffer.from("not a pdf at all"), PAPER), null);
    eq(await suggestedZoom(Buffer.alloc(0), PAPER), null);
  });

  await checkAsync("a paper nobody read is not guessed at", async () => {
    const bytes = await samplePdf();
    eq(await buildPreview(bytes, { scale: 0.9, paper: null }), null);
    eq(await buildPreview(bytes, { scale: 0.9, paper: { widthPt: 0, heightPt: 0 } }), null);
    eq(await suggestedZoom(bytes, null), null);
  });

  await checkAsync("the zoom has to be a number", async () => {
    const bytes = await samplePdf();
    eq(await buildPreview(bytes, { scale: 0, paper: PAPER }), null);
    eq(await buildPreview(bytes, { scale: "ninety", paper: PAPER }), null);
  });

  check("print.js asks for the zoom before it prints a series", () => {
    const print = fs.readFileSync(path.join(ROOT, "src", "print.js"), "utf8");
    ok(/from "\.\/printZoom\.js"/.test(print), "the zoom store is not used");
    ok(/printTypeKey\(filename\)/.test(print), "the series is not recognised");
    ok(/printPlacementFor\(zoomFile, zoomKey\)/.test(print), "the stored calibration is not read");
    ok(/code = "zoom-required"/.test(print), "a missing zoom does not stop the job");
    ok(
      /\{ scale: calibrated, offset \}/.test(print),
      "the calibrated scale and position never reach the fitter"
    );
    // The suggestion is what the slider starts on, and its absence is what tells
    // the job to print a document it cannot show. Pictures carry their DPI so
    // the same suggestion works for them.
    ok(
      /suggestedZoom\(bytes, paper(?:, \{ dpi: [A-Za-z]+\ \})?\)/.test(print),
      "the automatic value is never suggested"
    );
    // The gate covers a picture document too: the office's PDFs arrive as JPEG
    // page pictures, and their series is read from the file name as before.
    ok(
      /\(isPdf \|\| isImage\) && !options\.skipZoom/.test(print),
      "the zoom gate still only looks at PDFs"
    );
    ok(/fitImageToPaper\(/.test(print), "a picture is never placed on the paper");
  });

  // --- picture documents (the server renders every PDF page to a JPEG) ------

  // A 1x1 PNG: enough for the size reader and for pdf-lib to embed.
  const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );

  await checkAsync("a picture's zoom is suggested from its pixels and DPI", async () => {
    // 1 px at dpi 1 is a 72 pt page: it fits A4 at its own size (100 %).
    const zoom = await suggestedZoom(TINY_PNG, PAPER, { dpi: 1 });
    eq(zoom, 100, "a tiny picture is centred at 100 %");
    // The same pixels at 200 dpi are 0.36 pt: still 100 % (never enlarged).
    eq(await suggestedZoom(TINY_PNG, PAPER, { dpi: 200 }), 100, "the fit never enlarges");
  });

  await checkAsync("a picture is previewed on the printer's sheet like a PDF", async () => {
    const preview = await buildPreview(TINY_PNG, {
      scale: 1,
      paper: PAPER,
      offset: null,
      dpi: 1,
    });
    ok(preview && preview.bytes, "the picture preview could not be built");
    eq(preview.pages, 1, "one sheet for one picture");
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(preview.bytes);
    const size = doc.getPage(0).getSize();
    near(size.width, PAPER.widthPt, 0.5, "sheet width");
    near(size.height, PAPER.heightPt, 0.5, "sheet height");
    // A calibrated zoom above 100% still builds (the sheet clips it, as before).
    const bigger = await buildPreview(TINY_PNG, {
      scale: 1.5,
      paper: PAPER,
      offset: { dx: 2, dy: -1 },
      dpi: 1,
    });
    ok(bigger && bigger.bytes, "a zoomed picture preview could not be built");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
