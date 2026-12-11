"use strict";

// Node test: the document bytes are checked before they reach the printer
// (src/documentBytes.js).
//
// A payload that is not what its name says does not fail to print - Chromium
// renders an error page (or nothing) and the printer produces a WHITE SHEET
// while the client reports "Sent to the printer". The three ways it happens:
// an error page saved as policy.pdf, base64 wrapped in a `data:` URL (the
// wrapper decoded as base64 corrupts every byte), and a binary blob named .txt.
//
// Run with:  node test/client/documentBytes.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "documentBytes.js")).href;
const PRINT_SOURCE = fs.readFileSync(path.join(ROOT, "src", "print.js"), "utf8");

// A minimal but real PDF header, and the signatures of the formats Chromium can
// turn into paper.
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "latin1");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF = Buffer.from("GIF89a..........", "latin1");
const WEBP = Buffer.concat([
  Buffer.from("RIFF", "latin1"),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from("WEBPVP8 ", "latin1"),
]);
const TEXT = Buffer.from("Broker note: page one\nline two\n", "utf8");
const HTML_ERROR = Buffer.from("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>", "utf8");
const BINARY = Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02, 0x03, 0x00, 0x04, 0x00, 0x05]);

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
  const { decodeDocument, documentFormat, documentProblem, expectedFormat, isImageFormat } =
    await import(MODULE);

  check("base64 becomes the original bytes", () => {
    const bytes = decodeDocument(PDF.toString("base64"));
    eq(Buffer.compare(bytes, PDF), 0, "round trip");
  });

  check("a data: URL is unwrapped instead of decoded as base64", () => {
    // Decoding the wrapper itself would corrupt every byte after the comma.
    const wrapped = `data:application/pdf;base64,${PDF.toString("base64")}`;
    eq(Buffer.compare(decodeDocument(wrapped), PDF), 0, "unwrapped");
  });

  check("line-wrapped base64 is still base64", () => {
    const plain = PDF.toString("base64");
    const broken = `${plain.slice(0, 20)}\r\n${plain.slice(20)}\n`;
    eq(Buffer.compare(decodeDocument(broken), PDF), 0, "wrapped at 20");
  });

  check("nothing is nothing", () => {
    eq(decodeDocument(""), null);
    eq(decodeDocument("   "), null);
    eq(decodeDocument(null), null);
    eq(decodeDocument(undefined), null);
  });

  check("the formats are recognised", () => {
    eq(documentFormat(PDF), "pdf");
    eq(documentFormat(PNG), "png");
    eq(documentFormat(JPEG), "jpeg");
    eq(documentFormat(GIF), "gif");
    eq(documentFormat(WEBP), "webp");
    eq(documentFormat(TEXT), "text");
    eq(documentFormat(BINARY), "binary");
    eq(documentFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04])), "binary", "a zip");
  });

  check("a picture is told apart from the paperwork", () => {
    // Only a picture is printed on a page of its own (src/printSheet.js): a PDF
    // goes through the viewer, text is laid out by Chromium.
    ["png", "jpeg", "gif", "webp", "bmp", "tiff", "ico", "svg"].forEach((format) =>
      eq(isImageFormat(format), true, format)
    );
    ["pdf", "text", "binary", "", "PNG"].forEach((format) =>
      eq(isImageFormat(format), format === "PNG", `${JSON.stringify(format)}`)
    );
    eq(isImageFormat(null), false, "null");
    eq(isImageFormat(undefined), false, "undefined");
  });

  check("what the name and MIME type promise", () => {
    eq(expectedFormat("application/pdf", "policy.pdf"), "pdf");
    eq(expectedFormat("", "SCAN.PDF"), "pdf", "extension only");
    eq(expectedFormat("image/png", "scan"), "image");
    eq(expectedFormat("", "scan.JPG"), "image");
    eq(expectedFormat("text/plain", "note"), "text");
    eq(expectedFormat("application/msword", "letter.doc"), "");
  });

  check("a real document is accepted", () => {
    eq(documentProblem(PDF, { mimeType: "application/pdf", filename: "policy.pdf" }), "");
    eq(documentProblem(PNG, { mimeType: "image/png", filename: "scan.png" }), "");
    eq(documentProblem(JPEG, { filename: "scan.jpg" }), "");
    eq(documentProblem(TEXT, { mimeType: "text/plain", filename: "note.txt" }), "");
    eq(documentProblem(PDF, { filename: "document" }), "", "no extension at all");
  });

  check("an error page named .pdf is refused, not printed blank", () => {
    const problem = documentProblem(HTML_ERROR, {
      mimeType: "application/pdf",
      filename: "policy.pdf",
    });
    ok(/not a PDF/.test(problem), `unexpected reason: ${problem}`);
  });

  check("a corrupt image is refused", () => {
    ok(
      /not an image/.test(documentProblem(HTML_ERROR, { filename: "scan.png" })),
      "an HTML page named .png would print as a white sheet"
    );
  });

  check("a binary blob named .txt is refused", () => {
    ok(
      /not readable text/.test(documentProblem(BINARY, { filename: "note.txt" })),
      "binary named as text"
    );
  });

  check("an empty document is refused", () => {
    eq(documentProblem(null, { filename: "x.pdf" }), "the document has no content");
    eq(documentProblem(Buffer.alloc(0), { filename: "x.pdf" }), "the document has no content");
  });

  check("print.js checks the bytes before writing them", () => {
    ok(/documentProblem\(/.test(PRINT_SOURCE), "the payload is not checked");
    ok(/decodeDocument\(/.test(PRINT_SOURCE), "the payload is decoded without unwrapping data: URLs");
    ok(!/Buffer\.from\(base64,\s*"base64"\)/.test(PRINT_SOURCE), "the raw base64 is written to disk");
    ok(/unreadable-document/.test(PRINT_SOURCE), "a refused document has no code for the page");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
