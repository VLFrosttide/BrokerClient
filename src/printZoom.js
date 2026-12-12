"use strict";

// The print zoom a broker sets on this machine, per document series.
//
// Why this exists: a PDF is printed through Chromium at 100 % of its own page
// box, so src/pdfFit.js redraws every page onto the printer's paper first and
// shrinks it until it clears the printable border (src/paperSize.js). That scale
// comes from the DRIVER - an A4 printer with a 5 mm border gives ~94 %, a printer
// whose driver reports Letter gives another number, a class driver that claims it
// can print to the very edge gives a third - so the same policy came out at a
// different size on the office machine and on the brokers' machines. That is the
// "the zoom is wrong on my computer but right on yours" report.
//
// The cure is not another guess but a measurement: the first time a document of
// such a series is printed, the client shows it over a blank A4 sheet and the
// broker sets the zoom that looks right on THEIR printer - and drags it to where
// it should sit, because a form is not always centred on the paper. Both numbers
// are kept here, in the user's own profile, and every later print of that series
// uses them instead of the automatic fit - so what the broker calibrated is what
// comes out.
//
// The series is named after the document's own number. The office writes it as
// BG/02/FI26200420, and the file is named with the slashes as underscores
// (BG_02_FI26200420.pdf), so the file name is the only thing the client has to go
// by - no particular file is special-cased, the rule covers the whole series.
//
// The store is read on EVERY print (no cache): the Settings tab can reset it at
// any moment, and the next print must ask again right away.

import fs from "node:fs";
import path from "node:path";

/** The one series that is calibrated today, and how it is written on paper. */
export const PRINT_ZOOM_TYPE = "BG_02_FI";
export const PRINT_ZOOM_LABEL = "BG/02/FI";

// The slider's range, and the value a brand-new calibration starts on. 100 %
// means "the page at its own size", which is what an A4 printer with no border
// would produce; ABOVE 100 % the page runs past the paper edge and is cut there,
// which is now the broker's explicit choice - the window shows exactly that.
export const MIN_PRINT_ZOOM = 50;
export const MAX_PRINT_ZOOM = 150;
export const DEFAULT_PRINT_ZOOM = 100;

// How far the page may be moved off the centre of the sheet, as a percentage of
// the sheet: far enough to line a form up against the edge, not so far that the
// page can be lost off it.
export const MAX_PRINT_OFFSET = 50;

const STORE_VERSION = 2;

// BG/02/FI, with the separators written any way Windows allows: BG_02_FI,
// BG-02-FI, BG 02 FI, BG/02/FI, and BG02FI without any. The look-ahead keeps a
// similar-looking name (BG_02_FILM) out of the rule.
const TYPE_PATTERN = /^BG[\s_\-/]*0?2[\s_\-/]*FI(?![A-Za-z])/i;

/**
 * The calibrated series a document belongs to, or "" when it is not one.
 *
 * @param {string} filename  The name the office gave the document.
 * @returns {string} the store key ("BG_02_FI"), or "".
 */
export function printTypeKey(filename) {
  const name = String(filename == null ? "" : filename).trim();
  if (!name) return "";
  return TYPE_PATTERN.test(name) ? PRINT_ZOOM_TYPE : "";
}

/** "BG/02/FI" for the store key - what the broker sees on screen. */
export function printTypeLabel(key) {
  return String(key || "") === PRINT_ZOOM_TYPE ? PRINT_ZOOM_LABEL : String(key || "");
}

/**
 * A zoom percent that can be stored, or null when the value is not one.
 * Anything in between is rounded, and anything outside the range is clamped
 * rather than refused: a store edited by hand must not stop a broker printing.
 */
export function normalisePrintZoom(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.min(MAX_PRINT_ZOOM, Math.max(MIN_PRINT_ZOOM, Math.round(number)));
}

/**
 * How far off the centre of the sheet the page sits, in percent of the sheet.
 * Positive `dx` moves it right, positive `dy` moves it up (the direction the
 * page is drawn in, not the direction the screen scrolls). A tenth of a percent
 * is about a fifth of a millimetre on A4 - fine enough to line a form up.
 */
export function normalisePrintOffset(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const clamped = Math.min(MAX_PRINT_OFFSET, Math.max(-MAX_PRINT_OFFSET, number));
  return Math.round(clamped * 10) / 10;
}

/**
 * A whole calibration: the zoom, and where the page sits on the sheet.
 *
 * Accepts what older stores hold (a plain zoom, drawn centred) so a broker who
 * calibrated before the offset existed keeps their number.
 *
 * @param {number|{zoom: number, dx?: number, dy?: number}} value
 * @returns {{zoom: number, dx: number, dy: number}|null} null when there is no
 *   usable zoom in it.
 */
export function normalisePlacement(value) {
  if (value && typeof value === "object") {
    const zoom = normalisePrintZoom(value.zoom);
    if (zoom === null) return null;
    return { zoom, dx: normalisePrintOffset(value.dx), dy: normalisePrintOffset(value.dy) };
  }
  const zoom = normalisePrintZoom(value);
  return zoom === null ? null : { zoom, dx: 0, dy: 0 };
}

/**
 * What this machine has calibrated.
 *
 * @param {string} file  userData/print-zoom.json
 * @returns {{zooms: Object<string, number>, problem: string}} `problem` says why
 *   a store that exists could not be used (the Settings tab shows it); a store
 *   that does not exist yet is simply empty.
 */
export function readPrintZooms(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { zooms: {}, problem: "" };
    return { zooms: {}, problem: (err && err.message) || String(err) };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      zooms: {},
      problem: "The saved print zoom could not be read (the file is not valid JSON)",
    };
  }
  if (!parsed || typeof parsed !== "object" || !parsed.zooms || typeof parsed.zooms !== "object") {
    return { zooms: {}, problem: "The saved print zoom could not be read (unexpected content)" };
  }

  const zooms = {};
  for (const [key, value] of Object.entries(parsed.zooms)) {
    const placement = normalisePlacement(value);
    if (!key || !placement) continue;
    zooms[String(key)] = placement;
  }
  return { zooms, problem: "" };
}

/**
 * The zoom stored for one series, or null when this machine has not set one.
 *
 * @param {string} file
 * @param {string} key  printTypeKey()
 * @returns {number|null}
 */
export function printZoomFor(file, key) {
  const placement = printPlacementFor(file, key);
  return placement ? placement.zoom : null;
}

/**
 * The whole calibration stored for one series - the zoom and where the page
 * sits on the sheet - or null when this machine has not set one.
 *
 * @param {string} file
 * @param {string} key  printTypeKey()
 * @returns {{zoom: number, dx: number, dy: number}|null}
 */
export function printPlacementFor(file, key) {
  const { zooms } = readPrintZooms(file);
  const placement = zooms[String(key || "")];
  return placement ? Object.assign({}, placement) : null;
}

/** The calibrated series, as the Settings tab lists them. */
export function printZoomEntries(file) {
  const { zooms, problem } = readPrintZooms(file);
  const entries = Object.entries(zooms).map(([key, placement]) => ({
    key,
    label: printTypeLabel(key),
    zoom: placement.zoom,
    dx: placement.dx,
    dy: placement.dy,
  }));
  return { entries, problem };
}

/** Write the store (the caller's directory may not exist yet). */
function writeStore(file, zooms) {
  const body = `${JSON.stringify({ version: STORE_VERSION, zooms }, null, 2)}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, "utf8");
}

/**
 * Remember a calibration for one series.
 *
 * @param {string} file
 * @param {string} key
 * @param {number|{zoom: number, dx?: number, dy?: number}} value  a bare zoom is
 *   taken as a centred page (what older stores hold).
 * @returns {{ok: boolean, zoom?: number, dx?: number, dy?: number, error?: string}}
 *   the value actually stored (clamped/rounded), or the reason the file could not
 *   be written. The setup window keeps itself open on `ok: false` and shows it.
 */
export function writePrintZoom(file, key, value) {
  const placement = normalisePlacement(value);
  if (!key || !placement) return { ok: false, error: "The zoom is not a number" };
  try {
    const { zooms } = readPrintZooms(file);
    zooms[String(key)] = placement;
    writeStore(file, zooms);
    return { ok: true, zoom: placement.zoom, dx: placement.dx, dy: placement.dy };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

/**
 * Forget the zoom of one series (`key`) or of every series (no key), so the next
 * print of such a document asks again.
 *
 * @returns {{ok: boolean, removed: string[], error?: string}}
 */
export function clearPrintZoom(file, key) {
  try {
    const { zooms } = readPrintZooms(file);
    const removed = key ? [String(key)].filter((entry) => entry in zooms) : Object.keys(zooms);
    for (const entry of removed) delete zooms[entry];
    writeStore(file, zooms);
    return { ok: true, removed };
  } catch (err) {
    return { ok: false, removed: [], error: (err && err.message) || String(err) };
  }
}
