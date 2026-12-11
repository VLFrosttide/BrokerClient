"use strict";

// Node test: a PDF is fitted to the printer's paper before it is printed
// (src/paperSize.js and src/pdfFit.js).
//
// Chromium prints a PDF at 100 % of its own page box and applies neither
// `margins` nor `scaleFactor` to it - the scaling option for a PDF frame is
// `kSourceSize` (components/printing/renderer/print_render_frame_helper.cc, and
// patches/chromium/printing.patch). Measured on Electron 45.5.0: a page whose
// ink runs to within a few millimetres of its edge loses exactly that on paper,
// because a laser printer cannot print closer than about 5 mm - the brokers'
// invoices carry a header band 4.4 mm from the edge. Acrobat fits the page to
// the printer's paper first, which is why the same file prints whole there.
//
// So the page is fitted here: onto the paper the driver reports, shrunk and
// centred inside its printable area. These tests check the arithmetic, the
// driver's report, and that pdf-lib really produces that document.
//
// Run with:  node test/client/printPaper.test.cjs   (or: npm test)

const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const PAPER = pathToFileURL(path.join(ROOT, "src", "paperSize.js")).href;
const FIT = pathToFileURL(path.join(ROOT, "src", "pdfFit.js")).href;

const MM = 72 / 25.4;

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
function near(actual, expected, tolerance, label) {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${label || "value"}: expected ~${expected}, got ${actual}`);
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

// Exactly what the PowerShell query reports for the two printers this client was
// reported against (values in 1/100 inch, as .NET returns them).
const CANON_A4 = "paper=827x1169;area=20,20,787,1130"; // 5 mm unprintable border
const BROTHER_LETTER = "paper=850x1100;area=17,17,817,1067"; // 4.2 mm border

async function main() {
  const { parsePaperReport, FALLBACK_PAPER, powershellString } = await import(PAPER);
  const { fitPlan, fitPdfToPaper } = await import(FIT);
  const { PDFDocument, rgb } = await import("pdf-lib");

  check("the driver's paper is read in points", () => {
    const canon = parsePaperReport(CANON_A4);
    ok(canon, "A4 was not recognised");
    near(canon.widthPt / MM, 210, 1, "A4 width mm");
    near(canon.heightPt / MM, 297, 1, "A4 height mm");

    const brother = parsePaperReport(BROTHER_LETTER);
    near(brother.widthPt / MM, 216, 1, "Letter width mm");
    near(brother.heightPt / MM, 279, 1, "Letter height mm");
  });

  check("the printer's border, plus a millimetre, is kept clear", () => {
    // Canon MF410: 5 mm on every side -> 6 mm of clearance (and never less).
    near(parsePaperReport(CANON_A4).insetPt / MM, 6, 0.2, "canon inset");
    // Brother: 4.2 mm -> the 6 mm floor applies.
    near(parsePaperReport(BROTHER_LETTER).insetPt / MM, 6, 0.2, "brother inset");
  });

  check("a driver that claims it prints to the edge is not believed", () => {
    // A class driver reporting a full-bleed printable area must not make the
    // client print into the border the hardware really has.
    near(parsePaperReport("paper=827x1169;area=0,0,827,1169").insetPt / MM, 6, 0.2);
  });

  check("an absurd printable area is clamped, not obeyed", () => {
    const inset = parsePaperReport("paper=827x1169;area=591,200,100,100").insetPt / MM;
    ok(inset <= 30.1, `inset ${inset} mm is absurd`);
  });

  check("nonsense is not a paper", () => {
    eq(parsePaperReport(""), null);
    eq(parsePaperReport("invalid"), null);
    eq(parsePaperReport("paper=0x0"), null);
    eq(parsePaperReport(null), null);
    ok(FALLBACK_PAPER.widthPt > 0 && FALLBACK_PAPER.insetPt > 0, "no fallback paper");
  });

  check("a printer name cannot break out of the PowerShell query", () => {
    eq(powershellString("Brother DCP-L2510D series"), "'Brother DCP-L2510D series'");
    eq(powershellString("O'Brien, winspool"), "'O''Brien, winspool'");
    eq(powershellString(null), "''");
  });

  check("a printer whose default is landscape feeds the long side", () => {
    // Label and roll printers report the paper one way and feed it the other.
    const landscape = parsePaperReport("paper=827x1169;area=20,20,787,1130;landscape=True");
    near(landscape.widthPt / MM, 297, 1, "landscape width mm");
    near(landscape.heightPt / MM, 210, 1, "landscape height mm");
    const portrait = parsePaperReport("paper=827x1169;area=20,20,787,1130;landscape=False");
    near(portrait.widthPt / MM, 210, 1, "portrait width mm");
  });

  check("when the driver cannot be asked, the page fits A4 AND Letter", () => {
    // PowerShell can be locked down, and a printer may not be installed yet. An
    // A4 page on Letter paper loses 50 pt off the bottom; this page fits both.
    ok(FALLBACK_PAPER.heightPt <= 792, "the fallback page is taller than Letter");
    ok(FALLBACK_PAPER.widthPt <= 595.28, "the fallback page is wider than A4");
    near(FALLBACK_PAPER.insetPt / MM, 6, 0.2, "fallback inset");
  });

  check("an A4 page on A4 paper is shrunk into the printable area", () => {
    const plan = fitPlan({ width: 595.28, height: 841.89 }, parsePaperReport(CANON_A4));
    near(plan.widthPt, 595.28, 1, "page width");
    near(plan.heightPt, 841.89, 1, "page height");
    // 6 mm clear on each side of a 210 mm page.
    near(plan.scale, 1 - (2 * 6) / 210, 0.005, "scale");
    near(plan.x / MM, 6, 0.2, "left edge");
    near(plan.y, (841.89 - 841.89 * plan.scale) / 2, 0.5, "centred vertically");
  });

  check("a landscape page gets a landscape sheet", () => {
    const plan = fitPlan({ width: 841.89, height: 595.28 }, parsePaperReport(CANON_A4));
    near(plan.widthPt / MM, 297, 1, "sheet width is the long side");
    near(plan.heightPt / MM, 210, 1, "sheet height is the short side");
    ok(plan.scale < 1, "a landscape A4 page does not fit a landscape A4 sheet edge to edge");
  });

  check("a page too big for any printer is scaled right down", () => {
    // A scan saved at pixel size: 2480x3508 pt = 87 x 124 inches.
    const plan = fitPlan({ width: 2480, height: 3508 }, parsePaperReport(CANON_A4));
    near(plan.scale, (595.28 - 2 * 17) / 2480, 0.01, "scale of an 87 inch page");
    ok(plan.x >= 17 && plan.y >= 17, "the giant page is not inside the printable area");
  });

  check("a small page is centred at its own size, not blown up", () => {
    const plan = fitPlan({ width: 148, height: 210 }, parsePaperReport(CANON_A4));
    eq(plan.scale, 1, "a 148 pt page was scaled");
    near(plan.x, (595.28 - 148) / 2, 0.5, "centred horizontally");
    near(plan.y, (841.89 - 210) / 2, 0.5, "centred vertically");
  });

  await checkAsync("pdf-lib really writes that document", async () => {
    // A source page with ink right at its edge - the case that gets cut.
    const source = await PDFDocument.create();
    const page = source.addPage([595.28, 841.89]);
    page.drawRectangle({
      x: 4,
      y: 4,
      width: 595.28 - 8,
      height: 841.89 - 8,
      borderColor: rgb(0, 0, 0),
      borderWidth: 2,
    });
    const bytes = Buffer.from(await source.save());

    const fitted = await fitPdfToPaper(bytes, parsePaperReport(CANON_A4));
    ok(fitted, "the document was not fitted");
    eq(fitted.pages, 1, "pages");
    ok(fitted.bytes.length > 0, "no bytes");
    ok(fitted.scale < 1, "the edge-to-edge page was not shrunk");

    const reloaded = await PDFDocument.load(fitted.bytes);
    eq(reloaded.getPageCount(), 1, "page count after fitting");
    const size = reloaded.getPage(0).getSize();
    near(size.width / MM, 210, 1, "fitted page width mm");
    near(size.height / MM, 297, 1, "fitted page height mm");
  });

  await checkAsync("every page of a multi-page document is fitted", async () => {
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]);
    source.addPage([841.89, 595.28]);
    source.addPage([2480, 3508]);
    const fitted = await fitPdfToPaper(
      Buffer.from(await source.save()),
      parsePaperReport(CANON_A4)
    );
    eq(fitted.pages, 3, "pages");
    const reloaded = await PDFDocument.load(fitted.bytes);
    eq(reloaded.getPageCount(), 3, "pages after fitting");
    const sizes = reloaded.getPages().map((p) => p.getSize());
    near(sizes[0].width / MM, 210, 1, "portrait page on A4");
    near(sizes[1].width / MM, 297, 1, "landscape page on A4 landscape");
    near(sizes[2].height / MM, 297, 1, "the 87 inch page was not made A4");
    ok(fitted.scale < 0.3, "the whole document reports the smallest scale");
  });

  await checkAsync("a blank page keeps its sheet instead of failing the job", async () => {
    // A page with no /Contents (a blank back side) cannot be embedded; the
    // document must still come out with the same number of sheets.
    const source = await PDFDocument.create();
    source.addPage([595.28, 841.89]);
    const bytes = Buffer.from(await source.save());
    const fitted = await fitPdfToPaper(bytes, parsePaperReport(CANON_A4));
    ok(fitted, "a document with a blank page was refused");
    eq((await PDFDocument.load(fitted.bytes)).getPageCount(), 1, "pages");
  });

  await checkAsync("a document pdf-lib cannot read is left to the printer", async () => {
    eq(await fitPdfToPaper(Buffer.from("not a pdf at all"), parsePaperReport(CANON_A4)), null);
    eq(await fitPdfToPaper(Buffer.alloc(0), parsePaperReport(CANON_A4)), null);
    eq(await fitPdfToPaper(null, parsePaperReport(CANON_A4)), null);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
