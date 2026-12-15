"use strict";

// Node test: an image document is printed on a page of its own
// (src/printSheet.js, and how src/print.js uses it).
//
// A bare image file is laid out by Chromium as a WEB PAGE. Measured on Electron
// 45.5.0 with a 300 dpi A4 scan (2480x3508, what the office sends):
//
//   * the 8 px body margin plus the job's margins shift the picture down and to
//     the right - the sheet does not line up with a PDF of the same document;
//   * the picture is sized by the OFF-SCREEN PRINT WINDOW (900x1200, which no
//     broker ever sees) and not by the paper: the image was drawn 470x665 pt on
//     a sheet whose printable area is 556x736 pt, and on the broker's machine
//     (~1200 px of window) it comes out ~9 x 13 inches - cut at the right and
//     bottom edges, the rest spilling onto a second sheet.
//
// Printed from a page of its own the same scan came out 520x736 pt inside the
// same 556x736 pt printable area: one sheet, centred, correct shape.
//
// Run with:  node test/client/printLayout.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "printSheet.js")).href;
const PRINT_SOURCE = fs.readFileSync(path.join(ROOT, "src", "print.js"), "utf8");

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

async function main() {
  const { imageSheet } = await import(MODULE);
  const sheet = imageSheet("123-abc-document.png");

  check("the picture is the page, without a browser margin", () => {
    // Every pixel of body margin is a pixel the document is shifted by.
    ok(/html,\s*body\s*\{[^}]*margin:\s*0/.test(sheet), "the body keeps its margin");
    ok(/html,\s*body\s*\{[^}]*padding:\s*0/.test(sheet), "the body keeps its padding");
    // No @page rule: the job's margin setting owns the page box, so 100% below
    // is the printable area the printer can actually reach.
    ok(!/@page\s*\{/.test(sheet), "an @page rule fights the print job's margins");
  });

  check("the picture is fitted to the sheet, not cut and not stretched", () => {
    ok(/img\s*\{[^}]*max-width:\s*100%/.test(sheet), "a wide scan would be cut at the right edge");
    ok(/img\s*\{[^}]*max-height:\s*100%/.test(sheet), "a long scan would spill onto a second sheet");
    // width/height auto: the aspect ratio is the picture's own. A fixed width
    // would squash a scan.
    ok(/img\s*\{[^}]*(?<!max-)width:\s*auto/.test(sheet), "the picture is stretched sideways");
    ok(/img\s*\{[^}]*(?<!max-)height:\s*auto/.test(sheet), "the picture is stretched vertically");
    ok(!/object-fit:\s*fill/.test(sheet), "object-fit: fill distorts the document");
    // Shrink only - a small logo must not be blown up to a metre wide.
    ok(!/img\s*\{[^}]*(?<!max-)width:\s*100%/.test(sheet), "the picture is stretched to the sheet");
    ok(!/img\s*\{[^}]*(?<!max-)height:\s*100%/.test(sheet), "the picture is stretched to the sheet");
  });

  check("the picture never comes closer to the edge than the printer can print", () => {
    // A class driver can claim a full-bleed printable area and let the hardware
    // cut the picture; the sheet's own padding is the floor (src/paperSize.js).
    const padded = imageSheet("scan.png", 6);
    ok(/box-sizing:\s*border-box/.test(padded), "the padding would grow the page");
    ok(/body\s*\{[^}]*padding:\s*6mm/.test(padded), "the picture is not kept off the edge");
    ok(/body\s*\{[^}]*padding:\s*0mm/.test(imageSheet("scan.png")), "no inset is no inset");
    ok(/img\s*\{[^}]*max-height:\s*100%/.test(padded), "the picture ignores the inset");
  });

  check("the sheet carries the image that was written next to it", () => {
    ok(sheet.includes('src="./123-abc-document.png"'), "the image is not on the page");
    ok(/display:\s*flex/.test(sheet), "the picture is not centred on the sheet");
  });

  check("a file name cannot break out of the attribute", () => {
    const nasty = imageSheet('a"b&c<d>.png');
    ok(nasty.includes('src="./a&quot;b&amp;c&lt;d&gt;.png"'), `unescaped: ${nasty.slice(-120)}`);
  });

  check("an empty name is not a broken page", () => {
    eq(imageSheet("").includes('src="./"'), true, "missing src");
    eq(imageSheet(null).includes('src="./"'), true, "null name");
  });

  check("print.js prints an image from the sheet, not from the file", () => {
    ok(/from "\.\/printSheet\.js"/.test(PRINT_SOURCE), "the sheet is not used at all");
    ok(/imageSheet\(/.test(PRINT_SOURCE), "the sheet is never built");
    ok(/isImageFormat\(/.test(PRINT_SOURCE), "images are not recognised (documentBytes.js)");
    ok(/loadFile\(pageFile\)/.test(PRINT_SOURCE), "the image file itself is still loaded");
    ok(
      /pageFile = outputFile[\s\S]{0,400}?imageSheet\(/.test(PRINT_SOURCE),
      "the sheet is not the page that gets printed"
    );
  });

  check("the job hands the printer the printable area", () => {
    ok(
      /margins:\s*\{\s*marginType:\s*"printableArea"\s*\}/.test(PRINT_SOURCE),
      "the sheet is printed with the job's own margins on top of it"
    );
    // Only the image page asks for it: a PDF must keep DEFAULT margins, because
    // Electron only keeps the fit-to-printable-area scaling when the margins are
    // default (patches/chromium/printing.patch -> InitPrintSettings). Printable
    // area margins on a PDF print it at 100% and cut it again.
    ok(/isImage\s*\?\s*\{\s*margins:/.test(PRINT_SOURCE), "the margins are applied to every document");
    ok(
      !/isPdf\s*\?\s*\{\s*margins:/.test(PRINT_SOURCE),
      "a PDF is given non-default margins, which switches its fit scaling off"
    );
  });

  check("a PDF is fitted to the printer's paper before it is printed", () => {
    // Chromium prints a PDF at 100% of its page box (kSourceSize) and ignores
    // margins and scaleFactor, so the shrink has to happen in the file itself -
    // src/pdfFit.js, with the paper from src/paperSize.js.
    ok(/from "\.\/pdfFit\.js"/.test(PRINT_SOURCE), "the fitter is never used");
    ok(/from "\.\/paperSize\.js"/.test(PRINT_SOURCE), "the printer's paper is never read");
    ok(/fitPdfToPaper\(\s*bytes,\s*paper/.test(PRINT_SOURCE), "the document is not fitted");
    ok(/paperFor\(target\.printer\)/.test(PRINT_SOURCE), "the paper does not come from the printer");
    ok(
      PRINT_SOURCE.search(/fitPdfToPaper\(\s*bytes/) < PRINT_SOURCE.indexOf("loadFile(pageFile)"),
      "the document is fitted after it was opened, which is too late"
    );
    ok(/printable = fitted\.bytes/.test(PRINT_SOURCE), "the fitted bytes are thrown away");
    ok(/fs\.writeFileSync\(outputFile, printable\)/.test(PRINT_SOURCE), "the original bytes are written");
    // A document the fitter cannot read is still printed: the job degrades to
    // what the client always did instead of failing.
    ok(/printing it as it is/.test(PRINT_SOURCE), "an unfit document is not printed at all");
  });

  check("the log says which page the printer was given", () => {
    // "The PDF viewer reported the document after 256 ms (page 874 x 1237 mm)."
    ok(/documentDimensions/.test(PRINT_SOURCE), "the page size is never read");
    ok(/describePage\(/.test(PRINT_SOURCE), "the page size never reaches the log");
    ok(/25\.4\)\s*\/\s*96/.test(PRINT_SOURCE), "CSS pixels are not turned into millimetres");
  });

  check("the page and the image are both cleaned up", () => {
    ok(/const tempFiles = \[\]/.test(PRINT_SOURCE), "the temp files are not tracked");
    ok(/tempFiles\.push\(outputFile\)/.test(PRINT_SOURCE), "the document is never tracked");
    ok(/tempFiles\.push\(pageFile\)/.test(PRINT_SOURCE), "the sheet is never tracked");
    ok(
      /for \(const temp of tempFiles\)[\s\S]{0,200}?unlinkSync/.test(PRINT_SOURCE),
      "the sheet is left in the temp folder"
    );
  });

  check("the temp file is named for what the bytes are", () => {
    // Chromium chooses the reader from the extension of a `file:` document, so a
    // JPEG the office called scan.png has to be written as .jpg.
    ok(/FORMAT_EXTENSIONS\[format\]/.test(PRINT_SOURCE), "the sniffed format is ignored");
    ok(/documentFormat\(bytes\)/.test(PRINT_SOURCE), "the bytes are not sniffed");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
