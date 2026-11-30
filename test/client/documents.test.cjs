"use strict";

// Node test for the document helpers (renderer/documents.js): the icon a file
// gets, how sizes read, and which approved documents an automatic print still
// owes. Runs the REAL renderer file in a vm.
//
// Run with:  node test/client/documents.test.cjs

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "..", "..", "renderer", "documents.js"), "utf8"),
  CTX,
  { filename: "documents.js" }
);
const {
  documentKind,
  documentIconSvg,
  formatFileSize,
  documentsAwaitingPrint,
  documentPrintKey,
} = CTX;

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
    console.log("        " + (err && err.message ? err.message : err));
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || "value"}: expected ${b}, got ${a}`);
}

check("a PDF is recognised by its mime type", () => {
  eq(documentKind("application/pdf", "whatever"), "pdf");
});

check("a PDF is recognised by its file name when the mime type is generic", () => {
  eq(documentKind("application/octet-stream", "POLICY.PDF"), "pdf");
});

check("images, spreadsheets and documents get their own kinds", () => {
  eq(documentKind("image/png", "scan.png"), "image");
  eq(documentKind("application/vnd.ms-excel", "bills.xls"), "spreadsheet");
  eq(documentKind("text/csv", "export"), "spreadsheet");
  eq(documentKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "letter.docx"), "document");
  eq(documentKind("", "notes.txt"), "document");
});

check("anything else is a plain file", () => {
  eq(documentKind("application/zip", "archive.zip"), "other");
  eq(documentKind("", ""), "other");
});

check("every kind has an icon", () => {
  for (const kind of ["pdf", "image", "spreadsheet", "document", "other"]) {
    const svg = documentIconSvg(kind);
    if (!svg.startsWith("<svg") || !svg.includes("path")) {
      throw new Error(`no icon for ${kind}`);
    }
  }
  // An unknown kind still gets an icon rather than a blank slot.
  if (!documentIconSvg("mystery").startsWith("<svg")) throw new Error("no fallback icon");
});

check("sizes read naturally", () => {
  eq(formatFileSize(0), "0 B");
  eq(formatFileSize(900), "900 B");
  eq(formatFileSize(1024), "1 KB");
  eq(formatFileSize(2.4 * 1024 * 1024), "2,4 MB");
  eq(formatFileSize(null), "0 B");
});

const APPROVED = {
  id: 7,
  status: "approved",
  documents: [
    { id: 1, filename: "policy.pdf" },
    { id: 2, filename: "invoice.pdf" },
  ],
};

check("printed documents are not owed again", () => {
  const owed = documentsAwaitingPrint([APPROVED], {
    printed: [documentPrintKey(7, 1)],
  });
  eq(owed.map((item) => item.documentId), [2]);
});

check("a failed print (never marked) is owed again", () => {
  const owed = documentsAwaitingPrint([APPROVED], { printed: [] });
  eq(owed.map((item) => item.documentId), [1, 2]);
});

check("a document already being printed is not queued twice", () => {
  const owed = documentsAwaitingPrint([APPROVED], {
    printed: [],
    queued: [documentPrintKey(7, 1)],
  });
  eq(owed.map((item) => item.documentId), [2]);
});

check("nothing is owed for a request that is not approved", () => {
  const pending = { id: 8, status: "pending", documents: [{ id: 3, filename: "x.pdf" }] };
  eq(documentsAwaitingPrint([pending], { printed: [] }), []);
});

check("a request without documents is skipped", () => {
  eq(documentsAwaitingPrint([{ id: 9, status: "approved" }], { printed: [] }), []);
});

check("the print key is request + document", () => {
  eq(documentPrintKey(12, 34), "12:34");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
