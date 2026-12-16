"use strict";

// The paper the printer will actually use, and the border it cannot print on.
//
// Chromium prints a PDF at 100 % of the document's own page box and gives no way
// to ask it for anything else (`print_scaling_option` is `kSourceSize` for PDF
// frames - `printing.patch`, `PrintRenderFrameHelper::InitPrintSettings`; the
// `margins` and `scaleFactor` options are not applied to PDFs at all, measured
// on Electron 45.5.0). Electron only substitutes "fit to printable area" for a
// silent job with default margins, and it fits into the paper Chromium was given
// - which comes from the document, not from the printer. So a page whose ink
// runs to within a few millimetres of its edge loses exactly that on paper: the
// header band of the brokers' invoices starts 4.4 mm from the edge and a laser
// printer cannot print closer than ~5 mm.
//
// Measured on the two printers this client was reported against:
//
//   Canon MF410         A4   210 x 297 mm   printable 200 x 287 mm  (5 mm)
//   Brother DCP-L2510D  Letter 216 x 279 mm printable 207 x 271 mm  (4.2 mm)
//
// Which is also why a document printed from Chrome is cut where the same file
// printed from Acrobat is not: Acrobat asks the driver for the paper and the
// printable area, shrinks the page into it and centres it. This module asks the
// same question, so src/pdfFit.js can do the same shrinking.
//
// Windows only, like the rest of this client's printer handling (printerName.js);
// anywhere else, or when the driver will not answer, A4 with generous margins is
// assumed - a page fitted to that still prints whole on any A4 printer.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// 1/100 inch (the unit .NET reports) in PostScript points.
const PT_PER_HUNDREDTH_INCH = 0.72;
const PT_PER_MM = 72 / 25.4;

// Not every Windows answers that query: PowerShell can be locked down
// (`Add-Type` is refused in Constrained Language Mode, which corporate images of
// this client do have), the printer may not be installed yet, or the driver may
// report nothing useful. The page then has to fit a paper nobody named, so it is
// built to fit BOTH of the papers this client is likely to meet: A4's width and
// Letter's height (595 x 792 pt). Every page fitted into that, clear of the
// border, prints whole whether the tray holds A4 or Letter; on A4 it leaves about
// 9 mm of white at the bottom, which is a far better outcome than a cut sheet.
export const FALLBACK_PAPER = { widthPt: 595.28, heightPt: 792, insetPt: 6 * PT_PER_MM };

const PAPER_TIMEOUT_MS = 5000;
// A machine whose driver will not answer (PowerShell locked down, the timeout)
// must not spawn PowerShell again for every Settings open: the fallback paper is
// used until this much time has passed.
const RETRY_AFTER_FAILURE_MS = 60 * 1000;
// The file that remembers what each printer reported on this computer
// (userData/print-paper.json, read once by usePaperStore in main.js).
const PAPER_STORE_VERSION = 1;
// A driver that claims it can print on the very edge is not believed: a laser
// printer needs a few millimetres, and the page is shrunk by this much anyway.
const MIN_INSET_MM = 6;
// A driver that claims a huge border (label and envelope printers do) is
// honoured, but not to the point of printing a stamp in the middle of the sheet.
const MAX_INSET_MM = 30;

/** A printer name safe inside a PowerShell single-quoted string. */
export function powershellString(value) {
  return `'${String(value == null ? "" : value).replace(/'/g, "''")}'`;
}

/**
 * Read the report of the PowerShell query below.
 *
 * @param {string} text  `paper=21000x29700;area=500,500,19998,28702`
 * @returns {{widthPt: number, heightPt: number, insetPt: number}|null}
 *   null when the text is not a report.
 */
export function parsePaperReport(text) {
  const paper = String(text || "").match(/paper=(\d+)x(\d+)/);
  if (!paper) return null;
  const width = Number(paper[1]) * PT_PER_HUNDREDTH_INCH;
  const height = Number(paper[2]) * PT_PER_HUNDREDTH_INCH;
  if (!(width > 0) || !(height > 0)) return null;

  // The printable area is where the driver says ink may go; its border is what
  // the sheet's content has to stay inside of.
  const area = String(text).match(/area=(-?\d+),(-?\d+),(\d+),(\d+)/);
  let borderPt = 0;
  if (area) {
    const [x, y, w, h] = area.slice(1, 5).map(Number);
    borderPt = Math.max(
      x * PT_PER_HUNDREDTH_INCH,
      y * PT_PER_HUNDREDTH_INCH,
      (Number(paper[1]) - (x + w)) * PT_PER_HUNDREDTH_INCH,
      (Number(paper[2]) - (y + h)) * PT_PER_HUNDREDTH_INCH
    );
  }

  const insetPt = Math.min(
    MAX_INSET_MM * PT_PER_MM,
    Math.max(MIN_INSET_MM * PT_PER_MM, borderPt + 1 * PT_PER_MM)
  );

  // A printer whose default is landscape (label and roll printers) feeds the long
  // side across, so the sheet that gets printed on is the paper turned round.
  const landscape = /landscape=True/i.test(String(text));
  return {
    widthPt: landscape ? height : width,
    heightPt: landscape ? width : height,
    insetPt,
  };
}

// One PowerShell start per printer per run: the paper in the tray is not
// something a print job changes.
const cache = new Map();
// Printers whose last query produced nothing, and when (see RETRY_AFTER_FAILURE_MS).
const failures = new Map();
// What earlier runs learned, read once from userData/print-paper.json (usePaperStore
// below). A saved printer answers at once and is refreshed in the background.
let storeFile = "";
let stored = {};

/** A plain paper object, or null when the value is not one. */
function normalisePaper(value) {
  if (!value || typeof value !== "object") return null;
  const widthPt = Number(value.widthPt);
  const heightPt = Number(value.heightPt);
  if (!(widthPt > 0) || !(heightPt > 0)) return null;
  const insetPt = Number(value.insetPt);
  return { widthPt, heightPt, insetPt: insetPt > 0 ? insetPt : FALLBACK_PAPER.insetPt };
}

/**
 * Point the paper cache at the file that remembers what the drivers reported
 * (main.js: userData/print-paper.json). Read synchronously once at start: it is
 * small, and a saved printer must answer without a wait.
 *
 * @param {string} file  "" to keep the cache in memory only.
 */
export function usePaperStore(file) {
  storeFile = String(file || "");
  stored = {};
  if (!storeFile) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(storeFile, "utf8"));
    const papers =
      parsed && typeof parsed === "object" && parsed.papers && typeof parsed.papers === "object"
        ? parsed.papers
        : {};
    for (const [name, value] of Object.entries(papers)) {
      const paper = normalisePaper(value);
      if (paper) stored[String(name)] = paper;
    }
  } catch {
    // first run, or a damaged file: the driver is asked instead
  }
}

/** What an earlier run learned about this printer, or null. */
export function storedPaperFor(printerName) {
  const saved = stored[String(printerName || "")];
  return saved ? Object.assign({}, saved) : null;
}

function rememberPaper(key, paper) {
  if (!key) return;
  stored[key] = Object.assign({}, paper);
  if (!storeFile) return;
  try {
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    fs.writeFileSync(
      storeFile,
      `${JSON.stringify({ version: PAPER_STORE_VERSION, papers: stored }, null, 2)}\n`,
      "utf8"
    );
  } catch {
    // the running value is still used; the next run asks the driver again
  }
}

/** The paper of one printer, as Windows reports it (never rejects). */
export function paperFor(printerName) {
  const key = String(printerName || "");
  if (cache.has(key)) return cache.get(key);

  // A value from an earlier run answers at once; the driver is asked again in
  // the background, so a reloaded tray is still picked up.
  const saved = storedPaperFor(key);
  if (saved) {
    const lookup = Promise.resolve(saved);
    cache.set(key, lookup);
    void refreshPaper(key);
    return lookup;
  }

  const failedAt = failures.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER_FAILURE_MS) {
    return Promise.resolve(FALLBACK_PAPER);
  }

  const lookup = queryWindowsPaper(key).then((paper) => {
    if (paper) {
      failures.delete(key);
      rememberPaper(key, paper);
      return paper;
    }
    // Not cached: the next call may ask again (after RETRY_AFTER_FAILURE_MS).
    failures.set(key, Date.now());
    cache.delete(key);
    return FALLBACK_PAPER;
  });
  cache.set(key, lookup);
  return lookup;
}

/** Ask the driver again for a printer that was answered from the store. */
function refreshPaper(key) {
  return queryWindowsPaper(key).then((paper) => {
    if (!paper) return;
    failures.delete(key);
    rememberPaper(key, paper);
    cache.set(key, Promise.resolve(paper));
  });
}

function queryWindowsPaper(printerName) {
  if (process.platform !== "win32" || !printerName) return Promise.resolve(null);

  // PrinterSettings reads the driver's own DEVMODE, which is what Acrobat reads
  // too. Values are in 1/100 inch.
  const script = [
    "Add-Type -AssemblyName System.Drawing;",
    `$ps = New-Object System.Drawing.Printing.PrinterSettings;`,
    `$ps.PrinterName = ${powershellString(printerName)};`,
    "if (-not $ps.IsValid) { 'invalid'; exit 0 };",
    "$g = $ps.DefaultPageSettings; $p = $g.PaperSize; $a = $g.PrintableArea;",
    "'paper={0}x{1};area={2},{3},{4},{5};landscape={6}' -f $p.Width, $p.Height, $a.X, $a.Y, $a.Width, $a.Height, $g.Landscape",
  ].join(" ");

  return new Promise((resolve) => {
    try {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", script],
        { timeout: PAPER_TIMEOUT_MS, windowsHide: true },
        (err, stdout) => resolve(err ? null : parsePaperReport(stdout))
      );
    } catch {
      resolve(null);
    }
  });
}

/** Forget what was learned about the printers (a tray can be reloaded). */
export function forgetPaper() {
  cache.clear();
  failures.clear();
  stored = {};
  if (!storeFile) return;
  try {
    fs.rmSync(storeFile, { force: true });
  } catch {
    // already gone
  }
}
