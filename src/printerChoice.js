"use strict";

// Which printer the broker chose in the Settings tab.
//
// Documents are printed silently on the Windows default printer unless the
// broker picks another one here. The choice is per computer (like the print
// zoom, src/printZoom.js) and lives in userData/printer.json:
//
//   { "version": 1, "printer": "Brother DCP-L2510D series" }
//
// A missing or empty `printer` means "the Windows default printer". The store
// is read on EVERY print, never cached, so a change in Settings takes effect on
// the very next job. A printer that has since been uninstalled is ignored by
// src/print.js (which falls back to the default) rather than failing the job.
//
// No Electron here - plain paths and data in, plain data out - so the store can
// be tested outside Electron (test/client/printerChoice.test.cjs).

import fs from "node:fs";
import path from "node:path";

// The file name under app.getPath("userData"); src/print.js and src/main.js
// share this constant so the writer and the readers never drift apart.
export const PRINTER_CHOICE_FILE = "printer.json";

const STORE_VERSION = 1;

/**
 * What this computer has chosen.
 *
 * @param {string} file  userData/printer.json
 * @returns {{printer: string, problem: string}} `printer` is "" when the
 *   Windows default printer should be used; `problem` says why a store that
 *   exists could not be read (the Settings tab shows it).
 */
export function readPrinterChoice(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { printer: "", problem: "" };
    return { printer: "", problem: (err && err.message) || String(err) };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      printer: "",
      problem: "The saved printer could not be read (the file is not valid JSON)",
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { printer: "", problem: "The saved printer could not be read (unexpected content)" };
  }
  return {
    printer: typeof parsed.printer === "string" ? parsed.printer.trim() : "",
    problem: "",
  };
}

/**
 * Remember the chosen printer, or clear the choice.
 *
 * @param {string} file  userData/printer.json
 * @param {string} name  an installed printer's name, or "" for the Windows
 *   default printer.
 * @returns {{ok: boolean, printer?: string, error?: string}} the value actually
 *   stored, or the reason the file could not be written.
 */
export function writePrinterChoice(file, name) {
  const printer = String(name == null ? "" : name).trim();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = `${JSON.stringify({ version: STORE_VERSION, printer }, null, 2)}\n`;
    fs.writeFileSync(file, body, "utf8");
    return { ok: true, printer };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}
