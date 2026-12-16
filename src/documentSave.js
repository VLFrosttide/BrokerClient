"use strict";

// Saving a request document on the broker's computer (the "Save" half of a
// document row).
//
// The bytes are the same ones the print path receives: the page fetched the
// document from the server and hands it over as base64. These rules only decide
// the file on disk - the name the dialog offers, its filter, and where the bytes
// end up - so they can be tested on their own (test/client/documentSave.test.cjs).
// The dialog itself lives in src/main.js (SaveDocument): only the main process
// may open one and write to disk.

import path from "node:path";

// The name offered when the document came without one (or only refused
// characters): the dialog still needs something to put in its box.
const FALLBACK_NAME = "document";

/**
 * The file name the save dialog offers: the name the office sent, with the
 * characters Windows refuses replaced. The extension is kept - a saved file
 * without it opens in nothing.
 *
 * @param {string} name
 * @returns {string}
 */
export function saveFileName(name) {
  const base = String(name == null ? "" : name)
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120)
    .trim();
  return base || FALLBACK_NAME;
}

/**
 * The lower-case extension of the offered name ("pdf", "png", ...), or "" when
 * it has none.
 *
 * @param {string} name
 * @returns {string}
 */
export function saveFileExtension(name) {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(saveFileName(name));
  return match ? match[1].toLowerCase() : "";
}

/**
 * The save dialog's filters: the document's own kind first, so the type box
 * names it, and "All files" so a broker may still save it as something else.
 *
 * @param {string} name
 * @returns {Array<{name: string, extensions: string[]}>}
 */
export function saveFileFilters(name) {
  const ext = saveFileExtension(name);
  const all = { name: "All files", extensions: ["*"] };
  if (!ext) return [all];
  return [
    {
      name: `${ext.toUpperCase()} file`,
      extensions: ext === "jpg" ? ["jpg", "jpeg"] : [ext],
    },
    all,
  ];
}

/**
 * Where the bytes are written: the path the broker chose, with the document's
 * extension put back when they typed a bare name (Windows appends it for some
 * filters and not for others, and a file without its extension is not the file
 * the office sent).
 *
 * @param {string} chosenPath
 * @param {string} name  The document's own name (the source of the extension).
 * @returns {string}
 */
export function saveFilePath(chosenPath, name) {
  const target = String(chosenPath == null ? "" : chosenPath);
  if (!target) return "";
  if (/\.[A-Za-z0-9]{1,10}$/.test(path.basename(target))) return target;
  const ext = saveFileExtension(name);
  return ext ? `${target}.${ext}` : target;
}
