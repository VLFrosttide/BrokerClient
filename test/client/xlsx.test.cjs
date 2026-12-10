"use strict";

// Node test for the Excel export (src/xlsx.js).
//
// The History tab's "Excel export" button writes a real .xlsx, and the file has
// to be one Excel opens: a ZIP of XML parts, with the day as a real date and the
// price as a real number (so the column can be added up in Excel exactly as the
// table adds it up on screen). Nothing here needs Electron or a spreadsheet
// program: the archive is read back with node:zlib and the parts are compared.
//
// Run with:  node test/client/xlsx.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "xlsx.js")).href;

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

// A fixed timestamp: the archive must not depend on the day it is written.
const FIXED_TIME = new Date(2026, 11, 10, 12, 0, 0);

/** The entries of a ZIP, by name: { name: { data, crc, method } }. */
function readZip(buffer) {
  const entries = new Map();
  // The end-of-central-directory record sits at the tail (no archive comment).
  const end = buffer.length - 22;
  eq(buffer.readUInt32LE(end), 0x06054b50, "the archive has no end record");
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    eq(buffer.readUInt32LE(at), 0x02014b50, "bad central directory header");
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const packedSize = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const offset = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    // The local header has its own copy of the name and its own extra field.
    const localNameLength = buffer.readUInt16LE(offset + 26);
    const localExtraLength = buffer.readUInt16LE(offset + 28);
    const start = offset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(start, start + packedSize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    eq(data.length, size, `${name}: the sizes disagree`);
    entries.set(name, { data, crc, method });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Every part of the workbook, by name, as text. */
function partsOf(buffer) {
  const entries = readZip(buffer);
  const parts = new Map();
  for (const [name, entry] of entries) parts.set(name, entry.data.toString("utf8"));
  return { entries, parts };
}

const SAMPLE = {
  name: "History",
  columns: [
    { header: "Дата", type: "date", width: 12 },
    { header: "Полица", type: "text", width: 20 },
    { header: "Цена", type: "money", width: 12 },
    { header: "Забележка", type: "text" },
  ],
  rows: [
    ["2026-12-08", "AB&<CD>", 12.5, "Гранична"],
    ["2026-12-09", "EF", 0, null],
  ],
  footer: [
    { label: "Полици:", value: 2, type: "number" },
    { label: "Общо:", value: 12.5, type: "money" },
  ],
  notes: ["1 в друга валута не влизат в общата сума."],
};

(async () => {
  const { buildXlsx, buildZip, crc32, excelDateSerial, exportFileName, sheetName } =
    await import(MODULE);

  // -------------------------------------------------------------------------
  // The checksum and the container
  // -------------------------------------------------------------------------

  check("CRC-32 matches the standard test values", () => {
    eq(crc32(Buffer.from("")), 0, "empty");
    eq(crc32(Buffer.from("123456789")), 0xcbf43926, '"123456789"');
    eq(
      crc32(Buffer.from("The quick brown fox jumps over the lazy dog")),
      0x414fa339,
      "the pangram"
    );
  });

  check("the archive is a ZIP with the parts a workbook needs", () => {
    const bytes = buildXlsx(SAMPLE, FIXED_TIME);
    ok(Buffer.isBuffer(bytes), "buildXlsx did not return the bytes");
    eq(bytes.readUInt32LE(0), 0x04034b50, "the file does not start like a ZIP");
    const { entries } = partsOf(bytes);
    for (const name of [
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
    ]) {
      ok(entries.has(name), `${name} is missing`);
      eq(entries.get(name).method, 8, `${name} is not deflated`);
    }
  });

  check("every part is a well-formed, correctly checksummed XML document", () => {
    const { entries, parts } = partsOf(buildXlsx(SAMPLE, FIXED_TIME));
    for (const [name, text] of parts) {
      ok(text.startsWith("<?xml"), `${name} has no XML declaration`);
      // Balanced tags are as much as a plain reader can check: every element is
      // opened and closed (a self-closing one counts as both).
      const open = (text.match(/<[a-zA-Z]/g) || []).length;
      const close =
        (text.match(/<\/[a-zA-Z]/g) || []).length +
        (text.match(/<[a-zA-Z][^>]*\/>/g) || []).length;
      eq(open, close, `${name}: the tags do not balance`);
      eq(entries.get(name).crc, crc32(Buffer.from(text, "utf8")), `${name}: bad CRC`);
    }
  });

  check("the workbook names the sheet and points at its parts", () => {
    const { parts } = partsOf(buildXlsx(SAMPLE, FIXED_TIME));
    const workbook = parts.get("xl/workbook.xml");
    ok(workbook.includes('<sheet name="History"'), "the sheet is not named");
    ok(workbook.includes('r:id="rId1"'), "the sheet is not linked to the worksheet");
    const rels = parts.get("xl/_rels/workbook.xml.rels");
    ok(rels.includes("worksheets/sheet1.xml"), "the worksheet relationship is missing");
    ok(rels.includes("styles.xml"), "the styles relationship is missing");
    const types = parts.get("[Content_Types].xml");
    ok(
      types.includes("/xl/worksheets/sheet1.xml"),
      "the worksheet has no content type"
    );
  });

  // -------------------------------------------------------------------------
  // The cells
  // -------------------------------------------------------------------------

  check("the header row is the columns, in order and bold", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    const header = /<row r="1">([\s\S]*?)<\/row>/.exec(sheet)[1];
    const texts = Array.from(header.matchAll(/<t[^>]*>([^<]*)<\/t>/g)).map(
      (match) => match[1]
    );
    eq(texts.join(","), "Дата,Полица,Цена,Забележка", "the header texts");
    eq((header.match(/s="1"/g) || []).length, 4, "the header is not all bold");
  });

  check("a day is written as a real date Excel can sort", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    // 2026-12-08 is day 46364 in Excel's calendar.
    ok(/<c r="A2" s="3"><v>46364<\/v><\/c>/.test(sheet), "the day is not a date cell");
    ok(/<c r="A3" s="3"><v>46365<\/v><\/c>/.test(sheet), "the second day is wrong");
    eq(excelDateSerial("2026-12-08"), 46364);
    eq(excelDateSerial("2026-02-30"), null, "a day that does not exist was accepted");
    eq(excelDateSerial(""), null);
    eq(excelDateSerial(null), null);
  });

  check("a price is written as a number, not as text", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    ok(/<c r="C2" s="2"><v>12.5<\/v><\/c>/.test(sheet), "the price is not a number cell");
    ok(/<c r="C3" s="2"><v>0<\/v><\/c>/.test(sheet), "zero is lost");
  });

  check("text is escaped and a missing value leaves the cell empty", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    ok(sheet.includes("AB&amp;&lt;CD&gt;"), "the text is not escaped");
    ok(sheet.includes(">Гранична<"), "Cyrillic did not survive");
    ok(!/<c r="D3"/.test(sheet), "a missing value was written as a cell");
  });

  check("the totals sit under the data, outside the filter", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    ok(/<row r="5">/.test(sheet), "the totals are not a blank row under the data");
    ok(
      sheet.includes(">Полици:<") && sheet.includes(">Общо:<"),
      "the totals have no labels"
    );
    ok(/<c r="B6" s="2"><v>12.5<\/v><\/c>/.test(sheet), "the total is not a number cell");
    ok(/<autoFilter ref="A1:D3"\/>/.test(sheet), "the filter does not stop at the data");
    ok(sheet.includes("в друга валута"), "the note under the totals is missing");
  });

  check("the header row is frozen and the columns are sized", () => {
    const sheet = partsOf(buildXlsx(SAMPLE, FIXED_TIME)).parts.get(
      "xl/worksheets/sheet1.xml"
    );
    ok(/state="frozen"/.test(sheet), "the header row does not stay in view");
    ok(/<col min="1" max="1" width="12"/.test(sheet), "the columns have no width");
    ok(
      /<col min="4" max="4" width="14"/.test(sheet),
      "a column with no width of its own is not sized"
    );
  });

  check("an empty table is a header and nothing else", () => {
    const sheet = partsOf(
      buildXlsx(
        { name: "History", columns: [{ header: "Дата", type: "date" }], rows: [] },
        FIXED_TIME
      )
    ).parts.get("xl/worksheets/sheet1.xml");
    ok(!/autoFilter/.test(sheet), "an empty table still has a filter");
    ok(sheet.includes('<dimension ref="A1:A1"/>'), "the used range is wrong");
  });

  check("a table with no columns is refused instead of saved broken", () => {
    let threw = false;
    try {
      buildXlsx({ columns: [], rows: [] }, FIXED_TIME);
    } catch {
      threw = true;
    }
    ok(threw, "an empty sheet was accepted");
  });

  // -------------------------------------------------------------------------
  // The two names an export writes
  // -------------------------------------------------------------------------

  check("a sheet name Excel would refuse is cleaned", () => {
    eq(sheetName("History"), "History");
    eq(sheetName("Продажби/2026"), "Продажби 2026", "a slash is not allowed");
    eq(sheetName("'History'"), "History", "a leading apostrophe is not allowed");
    eq(sheetName("x".repeat(40)).length, 31, "the name is longer than Excel allows");
    eq(sheetName(""), "Sheet1");
  });

  check("the file name is safe for Windows and ends in .xlsx", () => {
    eq(
      exportFileName("history-2026-12-01_2026-12-10.xlsx"),
      "history-2026-12-01_2026-12-10.xlsx"
    );
    eq(exportFileName("history"), "history.xlsx");
    eq(exportFileName("a/b:c*?.xlsx"), "a_b_c_.xlsx");
    eq(exportFileName(""), "history.xlsx");
    eq(exportFileName("..\\..\\evil"), "_.._evil.xlsx");
  });

  // -------------------------------------------------------------------------
  // The archive itself
  // -------------------------------------------------------------------------

  check("a ZIP of one entry round-trips through its checksum", () => {
    const bytes = buildZip(
      [{ name: "a.txt", data: Buffer.from("hello, world", "utf8") }],
      FIXED_TIME
    );
    const entries = readZip(bytes);
    eq(entries.get("a.txt").data.toString("utf8"), "hello, world");
    eq(entries.get("a.txt").crc, crc32(Buffer.from("hello, world")));
  });

  check("the file can be written to disk and read back", () => {
    const file = path.join(os.tmpdir(), "broker-history-test.xlsx");
    const bytes = buildXlsx(SAMPLE, FIXED_TIME);
    fs.writeFileSync(file, bytes);
    const back = fs.readFileSync(file);
    eq(back.length, bytes.length, "the file changed on disk");
    ok(
      partsOf(back).parts.has("xl/worksheets/sheet1.xml"),
      "the file lost its worksheet"
    );
    fs.unlinkSync(file);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
