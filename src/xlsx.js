"use strict";

// A real .xlsx, written without a dependency.
//
// The History tab has an "Excel export" button: the broker takes the table it is
// looking at into Excel. The file has to open on a double click, with no warning
// from Excel, and it has to keep its shape - a date stays a date, a price stays a
// number - so the price column can be added up in Excel exactly as the table adds
// it up on screen. That rules out the usual "an HTML table named .xls" trick
// (Excel greets it with a format warning) and a CSV (no types, and Cyrillic only
// survives with a byte-order mark nobody remembers to add).
//
// An .xlsx is a ZIP of XML parts, so this file has two halves: the minimum ZIP
// writer (deflate from node:zlib, CRC-32 by hand) and the minimum workbook (one
// sheet, one styles table). Both are plain functions of their input - nothing here
// touches the disk or Electron - which is what test/client/xlsx.test.cjs checks.
// The bytes are written out in src/main.js, when the broker picks a file name.
//
// The sheet description the renderer sends:
//
//   {
//     name: "History",                       // sheet tab, cleaned below
//     columns: [{ header, type, width }],    // type: "text" | "number" | "money" | "date"
//     rows: [[value, ...], ...],             // in the column order, "" / null = blank
//     footer: [{ label, value, type }],      // the totals under the table
//     notes: ["...", ...],                   // what the totals leave out
//   }

import zlib from "node:zlib";

// Excel's own limits, so a broken caller cannot make a file Excel then refuses.
const MAX_COLUMNS = 64;
const MAX_ROWS = 20000;
const MAX_CELL_TEXT = 32767; // characters in one cell
const MAX_SHEET_NAME = 31;

// The cellXfs entries of the styles table below.
const STYLES = { general: 0, header: 1, money: 2, date: 3 };

// The day Excel counts from: 1899-12-30 is day 0, which is how the 1900
// leap-year bug is preserved. A date written as this number shows the day the
// broker picked, not a serial somebody has to convert.
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Text and values
// ---------------------------------------------------------------------------

// Characters XML 1.0 does not allow at all (a control character in a car number
// would make the whole workbook unreadable).
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** XML-safe text for element content and attributes. */
function xmlText(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(XML_FORBIDDEN, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * The number a cell should hold, as the literal Excel wants inside <v>, or null
 * when the value is not a real number (an empty price, the dash the table prints
 * for a missing value).
 */
function numberLiteral(value) {
  if (value === null || value === undefined || value === "") return null;
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount)) return null;
  // An exponent would mean nothing to Excel inside <v>, so anything that needs
  // one is written as text instead of being silently rounded.
  const text = Number.isInteger(amount)
    ? String(amount)
    : String(Number(amount.toFixed(10)));
  return /^-?\d+(\.\d+)?$/.test(text) ? text : null;
}

/**
 * The Excel day number of an ISO day ("2026-12-08"), or null when the value is
 * not a day. The calculation is in UTC, so the computer's time zone cannot move
 * the exported date by a day.
 */
export function excelDateSerial(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(
    String(value === null || value === undefined ? "" : value).trim()
  );
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(utc)) return null;
  // A day that does not exist (2026-02-30) rolls over, so it is refused instead.
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
    return null;
  }
  return Math.floor((utc - EXCEL_EPOCH_UTC) / DAY_MS);
}

/** "A", "B", ... "AA": the column part of a cell reference. */
function columnName(index) {
  let name = "";
  let rest = index + 1;
  while (rest > 0) {
    const letter = (rest - 1) % 26;
    name = String.fromCharCode(65 + letter) + name;
    rest = Math.floor((rest - 1) / 26);
  }
  return name;
}

// ---------------------------------------------------------------------------
// ZIP (the container an .xlsx really is)
// ---------------------------------------------------------------------------

// CRC-32, the checksum every ZIP entry carries.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value;
  }
  return table;
})();

/** The CRC-32 of a buffer, as the ZIP central directory stores it. */
export function crc32(buffer) {
  let crc = -1;
  for (let index = 0; index < buffer.length; index++) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

/** The MS-DOS date and time fields of a ZIP header. */
function dosDateTime(date) {
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    (Math.floor(date.getSeconds() / 2) & 0x1f);
  const day =
    (((Math.max(1980, date.getFullYear()) - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { time, day };
}

/**
 * A ZIP archive of the given entries, each one deflated.
 *
 * @param {Array<{name: string, data: Buffer}>} entries
 * @param {Date} [now] the timestamp of every entry (a fixed one in the tests)
 * @returns {Buffer}
 */
export function buildZip(entries, now = new Date()) {
  const { time, day } = dosDateTime(now);
  const local = [];
  const directory = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); // local file header
    header.writeUInt16LE(20, 4); // version needed to extract
    header.writeUInt16LE(0, 6); // flags (names are ASCII, sizes are known)
    header.writeUInt16LE(8, 8); // method: deflate
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28); // extra field length

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0); // central directory header
    record.writeUInt16LE(20, 4); // version made by
    record.writeUInt16LE(20, 6); // version needed to extract
    record.writeUInt16LE(0, 8); // flags
    record.writeUInt16LE(8, 10); // method: deflate
    record.writeUInt16LE(time, 12);
    record.writeUInt16LE(day, 14);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(packed.length, 20);
    record.writeUInt32LE(data.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt16LE(0, 30); // extra field length
    record.writeUInt16LE(0, 32); // comment length
    record.writeUInt16LE(0, 34); // disk number
    record.writeUInt16LE(0, 36); // internal attributes
    record.writeUInt32LE(0, 38); // external attributes
    record.writeUInt32LE(offset, 42); // where this entry's local header is

    local.push(header, name, packed);
    directory.push(record, name);
    offset += header.length + name.length + packed.length;
  }

  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(0, 4); // this disk
  end.writeUInt16LE(0, 6); // disk with the central directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...local, central, end]);
}

// ---------------------------------------------------------------------------
// The workbook (the XML parts)
// ---------------------------------------------------------------------------

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
  `</Types>`;

// Where the workbook itself is: the one relationship a package cannot omit.
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `</Relationships>`;

// Four cell formats and no more: plain, the bold header, "#,##0.00" (built-in
// 4, so the separators follow the broker's Windows locale) and dd/mm/yyyy - the
// day order every screen of the app shows, never the machine's.
// No <color theme="...">: a theme colour would need a theme part to mean
// anything, and Excel complains when it is missing.
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>` +
  `<fonts count="2">` +
  `<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>` +
  `</fonts>` +
  `<fills count="3">` +
  `<fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFEDF1F7"/><bgColor indexed="64"/></patternFill></fill>` +
  `</fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="4">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
  `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/**
 * The sheet's tab name. Excel refuses []:*?/\ and a name longer than 31
 * characters, and an apostrophe at either end - so a name it would reject is
 * cleaned here instead of making the file unreadable.
 */
export function sheetName(name) {
  const cleaned = String(name === null || name === undefined ? "" : name)
    .replace(/[[\]\\/?*:]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^'+|'+$/g, "")
    .trim();
  return cleaned.slice(0, MAX_SHEET_NAME) || "Sheet1";
}

function workbookXml(name) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${xmlText(name)}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;
}

// A shared string would need a second part and an index; an inline string keeps
// the text in the cell and reads the same in Excel.
function textCellXml(ref, style, value) {
  const text = String(value === null || value === undefined ? "" : value).slice(
    0,
    MAX_CELL_TEXT
  );
  if (!text) return "";
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
}

/** One cell, typed by its column: a date stays a date, a price stays a number. */
function cellXml(ref, value, type) {
  if (type === "date") {
    const serial = excelDateSerial(value);
    if (serial !== null) return `<c r="${ref}" s="${STYLES.date}"><v>${serial}</v></c>`;
    return textCellXml(ref, STYLES.general, value);
  }
  if (type === "money" || type === "number") {
    const literal = numberLiteral(value);
    if (literal !== null) {
      const style = type === "money" ? STYLES.money : STYLES.general;
      return `<c r="${ref}" s="${style}"><v>${literal}</v></c>`;
    }
    return textCellXml(ref, STYLES.general, value);
  }
  return textCellXml(ref, STYLES.general, value);
}

/** The worksheet part: a frozen header, the rows, the totals and the notes. */
function sheetXml(spec) {
  const columns = spec.columns;
  const cells = [];
  const rows = [];

  rows.push(
    `<row r="1">${columns
      .map((column, index) =>
        textCellXml(`${columnName(index)}1`, STYLES.header, column.header)
      )
      .join("")}</row>`
  );

  let rowNumber = 1;
  for (const values of spec.rows) {
    rowNumber++;
    rows.push(
      `<row r="${rowNumber}">${columns
        .map((column, index) =>
          cellXml(`${columnName(index)}${rowNumber}`, values[index], column.type)
        )
        .join("")}</row>`
    );
  }
  const lastDataRow = rowNumber;

  // The totals sit one blank row under the data, so Excel's filter over the data
  // never swallows them.
  if (spec.footer.length > 0 || spec.notes.length > 0) {
    rowNumber = lastDataRow + 1;
    for (const entry of spec.footer) {
      rowNumber++;
      rows.push(
        `<row r="${rowNumber}">${textCellXml(`A${rowNumber}`, STYLES.general, entry.label)}` +
          `${cellXml(`B${rowNumber}`, entry.value, entry.type)}</row>`
      );
    }
    for (const note of spec.notes) {
      rowNumber++;
      rows.push(
        `<row r="${rowNumber}">${textCellXml(`A${rowNumber}`, STYLES.general, note)}</row>`
      );
    }
  }
  const lastRow = rowNumber;

  for (let index = 0; index < columns.length; index++) {
    const width = Math.min(60, Math.max(8, Math.round(columns[index].width) || 14));
    cells.push(
      `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
    );
  }

  const lastColumn = columnName(Math.max(0, columns.length - 1));
  // Only over the table itself: the totals below it are not rows to filter.
  const filter =
    lastDataRow > 1 ? `<autoFilter ref="A1:${lastColumn}${lastDataRow}"/>` : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${lastColumn}${lastRow}"/>` +
    `<sheetViews><sheetView tabSelected="1" workbookViewId="0">` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` +
    `<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>` +
    `</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    (cells.length ? `<cols>${cells.join("")}</cols>` : "") +
    `<sheetData>${rows.join("")}</sheetData>` +
    filter +
    `</worksheet>`;
}

// ---------------------------------------------------------------------------
// The workbook, from a sheet description
// ---------------------------------------------------------------------------

const CELL_TYPES = ["text", "number", "money", "date"];

function cellType(value) {
  return CELL_TYPES.includes(value) ? value : "text";
}

function text(value) {
  return String(value === null || value === undefined ? "" : value);
}

/**
 * The sheet description, with everything the parts below assume: known cell
 * types, one value per column, and the counts and lengths Excel accepts.
 */
function normalizeSheet(sheet) {
  const source = sheet && typeof sheet === "object" ? sheet : {};

  const columns = (Array.isArray(source.columns) ? source.columns : [])
    .slice(0, MAX_COLUMNS)
    .map((column) => {
      const entry = column && typeof column === "object" ? column : {};
      return {
        header: text(entry.header),
        type: cellType(entry.type),
        width: Number(entry.width) || 0,
      };
    });
  if (columns.length === 0) throw new Error("The table has no columns to export");

  const rows = (Array.isArray(source.rows) ? source.rows : [])
    .slice(0, MAX_ROWS)
    .map((values) => {
      const cells = Array.isArray(values) ? values : [];
      return columns.map((column, index) =>
        cells[index] === undefined ? null : cells[index]
      );
    });

  const footer = (Array.isArray(source.footer) ? source.footer : [])
    .slice(0, MAX_COLUMNS)
    .map((entry) => {
      const cell = entry && typeof entry === "object" ? entry : {};
      return {
        label: text(cell.label),
        value: cell.value === undefined ? null : cell.value,
        type: cellType(cell.type),
      };
    });

  const notes = (Array.isArray(source.notes) ? source.notes : [])
    .slice(0, 10)
    .map(text)
    .filter(Boolean);

  return { name: sheetName(source.name), columns, rows, footer, notes };
}

/**
 * A whole workbook, as the bytes of an .xlsx file.
 *
 * @param {Object} sheet see the sheet description at the top of this file
 * @param {Date} [now] the timestamp of the archive's entries
 * @returns {Buffer}
 */
export function buildXlsx(sheet, now = new Date()) {
  const spec = normalizeSheet(sheet);
  return buildZip(
    [
      { name: "[Content_Types].xml", data: Buffer.from(CONTENT_TYPES, "utf8") },
      { name: "_rels/.rels", data: Buffer.from(ROOT_RELS, "utf8") },
      { name: "xl/workbook.xml", data: Buffer.from(workbookXml(spec.name), "utf8") },
      { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(WORKBOOK_RELS, "utf8") },
      { name: "xl/styles.xml", data: Buffer.from(STYLES_XML, "utf8") },
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from(sheetXml(spec), "utf8"),
      },
    ],
    now
  );
}

/**
 * The file name to offer in the save dialog: the name the page proposed, made
 * safe for Windows, always ending in .xlsx.
 */
export function exportFileName(name) {
  const base = text(name)
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  const trimmed = base || "history";
  return /\.xlsx$/i.test(trimmed) ? trimmed : `${trimmed}.xlsx`;
}

