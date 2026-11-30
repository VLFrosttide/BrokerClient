"use strict";

// Silent printing of the documents a request carries.
//
// The broker client never opens a print dialog: clicking a file prints it on
// the default printer, and an approved request prints its new files by itself
// (the "print automatically" switch). Both paths run through printDocument()
// below, so they behave identically.
//
// The approach is the one the office client uses for its attachments: the bytes
// are written to a temporary file, loaded in an off-screen window (a PDF needs
// the built-in viewer, hence plugins: true) and handed to webContents.print()
// with `silent: true`. Electron does not always report the result of a silently
// printed PDF (electron/electron#47272), so a job that reports nothing within
// the hand-off window counts as sent to the printer - otherwise every PDF would
// look like a failure and be printed again on the next refresh.
//
// When there is no usable printer the call FAILS instead of falling back to a
// dialog: a print window in the middle of an approval is not what anybody
// asked for, and the renderer shows "no printer" on the document instead.

import { app, BrowserWindow } from "electron";
import path from "node:path";
import fs from "node:fs";

const SILENT_HANDOFF_MS = 10000;
const PRINT_RESULT_TIMEOUT_MS = 20000;

const MIME_EXTENSIONS = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "text/plain": ".txt",
};

// Characters Windows refuses in a file name, plus anything that could walk out
// of the temp directory.
function safeFileName(filename, mimeType) {
  const base = String(filename || "document").replace(/[\\/:*?"<>|]+/g, "_");
  const trimmed = base.replace(/^\.+/, "").slice(0, 120) || "document";
  if (/\.[a-z0-9]{2,5}$/i.test(trimmed)) return trimmed;
  return `${trimmed}${MIME_EXTENSIONS[String(mimeType || "").toLowerCase()] || ".bin"}`;
}

/**
 * Print options that print silently on the default printer.
 *
 * @param {Electron.WebContents} webContents
 * @returns {Promise<Object|null>} Options for webContents.print(), or null when
 *   this machine has no printer to print on.
 */
async function silentPrintOptions(webContents) {
  if (!webContents || typeof webContents.getPrintersAsync !== "function") return null;
  const printers = await webContents.getPrintersAsync();
  if (!Array.isArray(printers) || printers.length === 0) return null;
  const target = printers.find((printer) => printer && printer.isDefault) || printers[0];
  const deviceName = target && (target.name || target.displayName);
  if (!deviceName) return null;
  return {
    silent: true,
    printBackground: true,
    deviceName,
  };
}


/**
 * Print one document silently.
 *
 * @param {{filename: string, mimeType?: string, base64: string}} file
 * @param {string} [logTag]
 * @returns {Promise<{ok: true}>} Resolves when the job was handed to the
 *   printer; rejects with `code: "no-printer"` when there is nothing to print
 *   on, or with the reason the job failed.
 */
export async function printDocument(file, logTag = "[Print]") {
  const base64 = String((file && file.base64) || "");
  if (!base64) throw new Error("The document has no content");

  const filename = safeFileName(file.filename, file.mimeType);
  const tempDir = path.join(app.getPath("temp"), "broker-print");
  fs.mkdirSync(tempDir, { recursive: true });
  const tempFile = path.join(
    tempDir,
    `${Date.now()}-${Math.random().toString(16).slice(2)}-${filename}`
  );
  fs.writeFileSync(tempFile, Buffer.from(base64, "base64"));

  const printWin = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      // The built-in PDF viewer is a plugin; without this a PDF would load as
      // an empty page and print nothing.
      plugins: true,
    },
  });

  const cleanup = () => {
    try {
      if (!printWin.isDestroyed()) printWin.destroy();
    } catch {
      // already gone
    }
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // already gone
    }
  };

  try {
    await printWin.loadFile(tempFile);
    const options = await silentPrintOptions(printWin.webContents);
    if (!options) {
      const err = new Error("No printer is available on this computer");
      err.code = "no-printer";
      throw err;
    }

    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(handoffTimer);
        clearTimeout(deadlineTimer);
        fn(value);
      };
      // Electron may never call back for a silently printed PDF; the hand-off
      // window turns that silence into success instead of a retry loop.
      const handoffTimer = setTimeout(() => {
        console.log(`${logTag} No print result reported; treating the job as sent.`);
        finish(resolve);
      }, SILENT_HANDOFF_MS);
      const deadlineTimer = setTimeout(() => {
        console.log(`${logTag} Print did not answer; treating the job as sent.`);
        finish(resolve);
      }, PRINT_RESULT_TIMEOUT_MS);
      try {
        printWin.webContents.print(options, (success, failureReason) => {
          if (success) {
            console.log(`${logTag} Printed "${filename}".`);
            finish(resolve);
            return;
          }
          console.error(`${logTag} Print failed: ${failureReason || "unknown reason"}`);
          finish(reject, new Error(failureReason || "The printer refused the job"));
        });
      } catch (err) {
        finish(reject, err);
      }
    });

    return { ok: true };
  } finally {
    cleanup();
  }
}

// The temp directory is only ever used for print jobs; drop anything a killed
// process left behind so it cannot grow forever.
export function clearPrintTemp() {
  try {
    const tempDir = path.join(app.getPath("temp"), "broker-print");
    if (!fs.existsSync(tempDir)) return;
    for (const name of fs.readdirSync(tempDir)) {
      try {
        fs.unlinkSync(path.join(tempDir, name));
      } catch {
        // in use; try again next start
      }
    }
  } catch {
    // no temp directory: nothing to clear
  }
}
