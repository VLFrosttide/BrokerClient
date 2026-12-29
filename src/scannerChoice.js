"use strict";

// Which scanner the broker chose in the Settings tab.
//
// The board's Scan button takes a page from the first flatbed scanner Windows
// reports unless the broker picks another one here. The choice is per computer
// (like the printer, src/printerChoice.js) and lives in userData/scanner.json:
//
//   { "version": 1, "scanner": "\\\\?\\usb#vid_04b8&pid_0110#...#{6bdd...}" }
//
// A missing or empty `scanner` means "the first flatbed scanner" - the Windows
// scanner API's own choice, with the direct-WIA fallback src/scans.js has. The
// store is read on EVERY scan, never cached, so a change in Settings applies to
// the very next scan. A scanner that has since been unplugged is ignored by
// src/scans.js -> scanFlatbedInto (the first flatbed answers instead) rather
// than failing the scan.
//
// No Electron here - plain paths and data in, plain data out - so the store can
// be tested outside Electron (test/client/scannerChoice.test.cjs).

import fs from "node:fs";
import path from "node:path";

// The file name under app.getPath("userData"); src/main.js is the only reader
// and writer today.
export const SCANNER_CHOICE_FILE = "scanner.json";

const STORE_VERSION = 1;

/**
 * What this computer has chosen.
 *
 * @param {string} file  userData/scanner.json
 * @returns {{scanner: string, problem: string}} `scanner` is "" when the first
 *   flatbed scanner should be used; `problem` says why a store that exists
 *   could not be read (the Settings tab shows it).
 */
export function readScannerChoice(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { scanner: "", problem: "" };
    return { scanner: "", problem: (err && err.message) || String(err) };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      scanner: "",
      problem: "The saved scanner could not be read (the file is not valid JSON)",
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { scanner: "", problem: "The saved scanner could not be read (unexpected content)" };
  }
  return {
    scanner: typeof parsed.scanner === "string" ? parsed.scanner.trim() : "",
    problem: "",
  };
}

/**
 * Remember the chosen scanner, or clear the choice.
 *
 * @param {string} file  userData/scanner.json
 * @param {string} id    a scanner's device id (as src/scans.js -> listScanners
 *   reports it), or "" for the first flatbed scanner.
 * @returns {{ok: boolean, scanner?: string, error?: string}} the value actually
 *   stored, or the reason the file could not be written.
 */
export function writeScannerChoice(file, id) {
  const scanner = String(id == null ? "" : id).trim();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = `${JSON.stringify({ version: STORE_VERSION, scanner }, null, 2)}\n`;
    fs.writeFileSync(file, body, "utf8");
    return { ok: true, scanner };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}
