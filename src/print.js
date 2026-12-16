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
// WHICH printer: the one chosen in the Settings tab when it is installed, and
// the default one otherwise - resolved by src/printerName.js. It is never "the
// first printer in the list" - on a machine with OneNote that is a `nul:` port
// that swallows the job, and the 1.0.5 client did exactly that, because Electron
// 45 no longer fills PrinterInfo.isDefault. The choice is read fresh from
// userData/printer.json on every job (src/printerChoice.js), so a change in
// Settings takes effect on the next print; a chosen printer that has since been
// uninstalled falls back to the default. When no printer can be named
// confidently, nothing is passed and Chromium prints on the system default,
// which is the same printer.
//
// WHAT is printed: an IMAGE (a scan the office attached) is printed from a page
// of our own (src/printSheet.js) - a bare image file is laid out by Chromium as
// a web page, shifted by the browser's own margin and sized by the off-screen
// print window rather than the paper. A PDF goes through the viewer, which prints
// it at 100 % of its own page box and no margins at all, so the page is first
// fitted to the printer's paper (src/pdfFit.js, src/paperSize.js) - the same
// shrink-and-centre Acrobat does, and the reason the same file printed from
// Chrome is cut where Acrobat's print is whole.
//
// Every step is bounded (load, printer lookup, the job itself) and every print
// writes a line per step to the client's log (userData/logs/network.log,
// channel "print"), so "it says sent but nothing comes out" can be answered
// from the broker's own machine instead of a debugger.
//
// Silence is treated as "sent" (see the note on #47272 above), so a job that
// could not be printed must not look like one that was: the bytes are checked
// before they reach the printer, and a print window whose renderer dies fails
// the job instead of waiting out the hand-off.
//
// When there is no usable printer the call FAILS instead of falling back to a
// dialog: a print window in the middle of an approval is not what anybody
// asked for, and the renderer shows "no printer" on the document instead.

import { app, BrowserWindow } from "electron";
import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";
import {
  WINDOWS_PRINTER_KEY,
  defaultPrinterName,
  installedPrinterName,
  parseWindowsDefaultPrinter,
} from "./printerName.js";
import { PRINTER_CHOICE_FILE, readPrinterChoice } from "./printerChoice.js";
import {
  decodeDocument,
  documentFormat,
  documentProblem,
  isImageFormat,
} from "./documentBytes.js";
import { imageSheet } from "./printSheet.js";
import { paperFor } from "./paperSize.js";
import { fitPdfToPaper, fitImageToPaper } from "./pdfFit.js";
import { printTypeKey, printPlacementFor, PRINT_ZOOM_LABEL } from "./printZoom.js";
import { suggestedZoom } from "./printPreview.js";

const LOAD_TIMEOUT_MS = 15000;
const PRINTERS_TIMEOUT_MS = 5000;
const CONTENT_READY_TIMEOUT_MS = 5000;
const SILENT_HANDOFF_MS = 10000;
// How long an unconfirmed job's window is kept open past the report, so the
// spooler is not cut off while it is still resolving the pages.
const UNCONFIRMED_GRACE_MS = 5000;
// Time to let a freshly loaded image or text document finish laying itself out.
const SETTLE_MS = 200;
// Time to let the PDF plugin paint once the viewer has reported the document.
const PDF_SETTLE_MS = 150;
// A picture document's natural size on paper is its pixels at this DPI (the
// server renders every PDF page picture at 200 DPI; a document says so itself).
const IMAGE_DPI = 200;

// The built-in PDF viewer is an extension page in a frame of its own. That frame
// exists long before the document does: measured on Electron 45.5.0, at ~50 ms
// it is still empty, at ~100 ms the plugin is attached but the document's size
// is unknown - printing then produces a BLANK sheet (or one with the first page
// only, the rest of the paperwork missing) - and from ~250 ms the viewer reports
// the document and the print is complete. So the job waits for that report
// instead of printing the moment the file is loaded, which is what produced the
// white pages the brokers reported.
const PDF_VIEWER_ORIGIN = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai";

// Runs inside the viewer: has it got the document, or still loading it? The
// size it reports is the page Chromium will print - the number that explains a
// sheet that came out cut (a scan saved at pixel size is 87 x 124 INCHES).
const PDF_VIEWER_PROBE = `(() => {
  const viewer = document.querySelector("pdf-viewer");
  if (!viewer) return null;
  const size = viewer.documentDimensions;
  const pages = typeof viewer.pageCount === "number" ? viewer.pageCount : 0;
  if (size && size.width > 0 && size.height > 0) {
    return { width: size.width, height: size.height, pages };
  }
  return pages > 0 ? { pages } : null;
})()`;

/** " (page 210 x 297 mm, 3 pages)" for the log, or "". */
function describePage(report) {
  if (!report) return "";
  const parts = [];
  if (report.width > 0 && report.height > 0) {
    // The viewer reports CSS pixels at 96 dpi.
    const mm = (px) => Math.round((px * 25.4) / 96);
    parts.push(`page ${mm(report.width)} x ${mm(report.height)} mm`);
  }
  if (report.pages > 0) parts.push(`${report.pages} page${report.pages === 1 ? "" : "s"}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

// Runs inside an image or text document: has everything it needs arrived?
const CONTENT_PROBE = `(async () => {
  if (document.readyState !== "complete") {
    await new Promise((resolve) => {
      window.addEventListener("load", resolve, { once: true });
      setTimeout(resolve, 3000);
    });
  }
  const images = Array.from(document.images || []);
  await Promise.all(images.map(async (image) => {
    if (!image.complete) {
      await new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      });
    }
    // Loaded is not decoded: a 300 dpi scan is ~25 MB of pixels, and printing
    // before that work is done is how an image page comes out blank.
    if (typeof image.decode === "function") await image.decode().catch(() => {});
  }));
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  return true;
})()`;

const MIME_EXTENSIONS = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "text/plain": ".txt",
};

// The extension for what the bytes ARE (src/documentBytes.js), not for what the
// office called them. Chromium picks the reader from the extension of a `file:`
// document, so a JPEG saved as `scan.png` has to be written as `.jpg` - named
// after its label it opens as a broken image and prints blank.
const FORMAT_EXTENSIONS = {
  pdf: ".pdf",
  png: ".png",
  jpeg: ".jpg",
  gif: ".gif",
  webp: ".webp",
  bmp: ".bmp",
  tiff: ".tif",
  ico: ".ico",
  svg: ".svg",
  text: ".txt",
};

// Characters Windows refuses in a file name, plus anything that could walk out
// of the temp directory.
function safeFileName(filename, mimeType) {
  const base = String(filename || "document").replace(/[\\/:*?"<>|]+/g, "_");
  const trimmed = base.replace(/^\.+/, "").slice(0, 120) || "document";
  if (/\.[a-z0-9]{2,5}$/i.test(trimmed)) return trimmed;
  return `${trimmed}${MIME_EXTENSIONS[String(mimeType || "").toLowerCase()] || ".bin"}`;
}

/** Resolve after `ms` milliseconds. */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Points as whole millimetres, for the log. */
function mm(points) {
  return Math.round((Number(points) || 0) / (72 / 25.4));
}

/** ", moved +2 % across and -1 % up" for the log, or "" for a centred page. */
function describeOffset(offset) {
  const dx = Number(offset && offset.dx) || 0;
  const dy = Number(offset && offset.dy) || 0;
  if (!dx && !dy) return "";
  const signed = (value) => `${value > 0 ? "+" : ""}${value} %`;
  return `, moved ${signed(dx)} across and ${signed(dy)} up`;
}

/** Reject with `message` if `promise` has not settled within `ms`. */
function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(message);
      err.code = "timeout";
      reject(err);
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** The printers this machine has, as Electron reports them. */
async function listPrinters(webContents) {
  if (!webContents || typeof webContents.getPrintersAsync !== "function") return [];
  const printers = await webContents.getPrintersAsync();
  if (!Array.isArray(printers)) return [];
  return printers.filter(
    (printer) => printer && (printer.name || printer.displayName)
  );
}

/**
 * The user's default printer, read from the registry (src/printerName.js).
 * Resolves to "" when it cannot be read - the caller then lets Chromium choose.
 */
function readWindowsDefaultPrinter() {
  if (process.platform !== "win32") return Promise.resolve("");
  return new Promise((resolve) => {
    try {
      execFile(
        "reg.exe",
        ["query", WINDOWS_PRINTER_KEY, "/v", "Device"],
        { timeout: 5000, windowsHide: true },
        (err, stdout) => resolve(err ? "" : parseWindowsDefaultPrinter(stdout))
      );
    } catch {
      resolve("");
    }
  });
}

/**
 * The options for webContents.print() that print silently on the chosen
 * printer when it is installed, otherwise on the default one.
 *
 * @param {Electron.WebContents} webContents
 * @param {(message: string) => void} log
 * @param {Object} [extra] Settings the document itself needs (an image page asks
 *   for the printable area; a PDF is fitted to the paper before the job starts).
 * @param {string} [preferred] The printer chosen in the Settings tab
 *   (userData/printer.json); "" means the Windows default printer.
 * @returns {Promise<{options: Object, printer: string}>} `printer` is "" when
 *   no printer could be identified and Chromium's own default is used.
 * @throws when this machine has no printer at all (`code: "no-printer"`).
 */
async function printTarget(webContents, log, extra = {}, preferred = "") {
  const base = Object.assign({ silent: true, printBackground: true }, extra);

  let printers;
  try {
    printers = await withTimeout(
      listPrinters(webContents),
      PRINTERS_TIMEOUT_MS,
      "Listing the printers took too long"
    );
  } catch (err) {
    // An unreadable printer list is not proof that printing is impossible: let
    // Chromium try the system default and report the real reason itself.
    log(
      `Could not list the printers (${(err && err.message) || err}); letting Chromium choose.`
    );
    return { options: base, printer: "" };
  }

  if (printers.length === 0) {
    const err = new Error("No printer is available on this computer");
    err.code = "no-printer";
    throw err;
  }

  const wanted = String(preferred == null ? "" : preferred).trim();
  if (wanted) {
    const chosen = installedPrinterName(printers, wanted);
    if (chosen) {
      log(`Printing on the selected printer "${chosen}".`);
      return {
        options: Object.assign({}, base, { deviceName: chosen }),
        printer: chosen,
      };
    }
    log(
      `The selected printer "${wanted}" is not installed on this computer; using the default printer instead.`
    );
  }

  const windowsDefault = await readWindowsDefaultPrinter();
  const name = defaultPrinterName(printers, windowsDefault);
  if (!name) {
    log(
      `The default printer could not be identified (Windows reports ${
        windowsDefault ? `"${windowsDefault}"` : "nothing"
      }; Electron lists ${printers
        .map((printer) => `"${printer.name || printer.displayName}"`)
        .join(", ")}); letting Chromium choose.`
    );
    return { options: base, printer: "" };
  }

  log(`Printing on the default printer "${name}".`);
  return {
    options: Object.assign({}, base, { deviceName: name }),
    printer: name,
  };
}

/**
 * The printer names installed on this computer, for validating the choice made
 * in the Settings tab (src/main.js -> PrintPrinterSet). Never rejects: an
 * unreadable list is simply empty.
 *
 * @param {Electron.WebContents} [webContents]
 * @returns {Promise<string[]>}
 */
export async function listPrinterNames(webContents) {
  try {
    const printers = await withTimeout(
      listPrinters(webContents),
      PRINTERS_TIMEOUT_MS,
      "Listing the printers took too long"
    );
    return printers
      .map((printer) => printer.name || printer.displayName)
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * What this machine prints on, for the Settings tab and the diagnostics bundle
 * (src/main.js): the printer the client would actually use (the chosen printer
 * when it is installed, otherwise the Windows default), the installed printers
 * and the choice itself.
 *
 * The paper is NOT read here: the driver's answer can take seconds (one
 * PowerShell start per printer, src/paperSize.js) and nothing about choosing the
 * printer depends on it. Callers that need it await paperFor(info.printer), so a
 * page can show the rest of its settings at once.
 *
 * Never throws and never takes longer than the printer lookup: a profile without
 * a printer must still be able to show its settings.
 *
 * @param {Electron.WebContents} [webContents]  where to list the printers from.
 * @returns {Promise<{printer: string, printers: string[],
 *   selected: string, defaultPrinter: string, requested: string,
 *   problem: string}>} `selected` is the installed printer the broker chose
 *   ("" when none is chosen or it is no longer installed), `defaultPrinter` the
 *   Windows default, `requested` what the store holds, `problem` why the store
 *   could not be read.
 */
export async function describePrinter(webContents) {
  const info = {
    printer: "",
    printers: [],
    selected: "",
    defaultPrinter: "",
    requested: "",
    problem: "",
  };
  let choice;
  try {
    choice = readPrinterChoice(
      path.join(app.getPath("userData"), PRINTER_CHOICE_FILE)
    );
  } catch {
    choice = { printer: "", problem: "" };
  }
  info.problem = choice.problem || "";
  info.requested = choice.printer || "";

  // The registry read and the printer list do not depend on each other: asking
  // both at once keeps the slower one from adding to the other.
  const defaultLookup = readWindowsDefaultPrinter();
  let printers = null;
  try {
    printers = await withTimeout(
      listPrinters(webContents),
      PRINTERS_TIMEOUT_MS,
      "Listing the printers took too long"
    );
  } catch {
    // No printer, or no window to ask: the caller shows the gap.
  }
  if (!printers) return info;

  info.printers = printers.map((printer) => printer.name || printer.displayName);
  // The same answer the print path uses, so the Settings tab says what the
  // paperwork will do - not what a second guess would do.
  info.selected = installedPrinterName(printers, choice.printer);
  info.defaultPrinter = defaultPrinterName(printers, await defaultLookup);
  info.printer = info.selected || info.defaultPrinter;
  return info;
}

/** The PDF viewer's frame in this window, once it exists. */
function pdfViewerFrame(webContents) {
  try {
    return (
      webContents.mainFrame.frames.find((frame) =>
        String((frame && frame.url) || "").startsWith(PDF_VIEWER_ORIGIN)
      ) || null
    );
  } catch {
    // The frame tree went away with a closed window.
    return null;
  }
}

/**
 * Wait until the PDF viewer reports the document it was given.
 *
 * Resolves "ready" when the viewer knows the document, "unknown" when this
 * Electron's viewer will not answer at all (its internals are Chromium's
 * business), and "timeout" when the document never showed up - the caller then
 * prints anyway and the log says why.
 *
 * @returns {Promise<"ready"|"unknown"|"timeout">}
 */
async function waitForPdfViewer(webContents, log) {
  const startedAt = Date.now();
  const deadline = startedAt + CONTENT_READY_TIMEOUT_MS;
  let sawFrame = false;

  while (Date.now() < deadline) {
    const frame = pdfViewerFrame(webContents);
    if (frame) {
      sawFrame = true;
      try {
        const report = await frame.executeJavaScript(PDF_VIEWER_PROBE, true);
        if (report) {
          log(
            `The PDF viewer reported the document after ${Date.now() - startedAt} ms${describePage(report)}.`
          );
          return "ready";
        }
      } catch (err) {
        // A viewer this build cannot be asked: give it a fixed moment instead
        // of pretending the document is ready.
        log(
          `The PDF viewer did not answer (${(err && err.message) || err}); waiting ${PDF_SETTLE_MS} ms instead.`
        );
        await delay(PDF_SETTLE_MS * 4);
        return "unknown";
      }
    }
    await delay(75);
  }

  log(
    `The PDF viewer did not report the document within ${CONTENT_READY_TIMEOUT_MS} ms` +
      `${sawFrame ? "" : " (no viewer frame at all)"}; printing anyway.`
  );
  return "timeout";
}

/**
 * Wait until the loaded document can actually be printed.
 *
 * A PDF is printed through the viewer, and printing it before the viewer has the
 * document is what produces blank pages; an image or text document is printed
 * from the page itself, so it waits for its images to have decoded. Never
 * throws and never runs past CONTENT_READY_TIMEOUT_MS: a document that does not
 * look ready is still handed to the printer, whose own answer is more useful
 * than a guess made here.
 */
async function waitForPrintableContent(webContents, isPdf, log) {
  if (isPdf) {
    await waitForPdfViewer(webContents, log);
    await delay(PDF_SETTLE_MS);
    return;
  }

  try {
    await withTimeout(
      webContents.executeJavaScript(CONTENT_PROBE, true),
      CONTENT_READY_TIMEOUT_MS,
      "the document did not finish loading"
    );
    await delay(SETTLE_MS);
  } catch (err) {
    log(
      `Could not confirm the document finished loading (${(err && err.message) || err}); printing anyway.`
    );
  }
}

/**
 * Print one document silently on the default printer.
 *
 * @param {{filename: string, mimeType?: string, base64: string}} file
 * @param {{tag?: string, log?: (message: string) => void, skipZoom?: boolean}} [options]
 *   `log` receives one line per step; src/main.js writes them to the client log.
 *   `skipZoom` prints a calibrated series the old way, without asking for a zoom
 *   (used when the zoom window could not be shown for a document, so a damaged
 *   file is still printed instead of blocking the broker).
 * @returns {Promise<{printer: string, confirmed: boolean, filename: string}>}
 *   `printer` is "" when Chromium's own default was used, and `confirmed` says
 *   whether the printer acknowledged the job (see the note on #47272 above).
 *   Rejects with `code: "no-printer"` when there is nothing to print on, with
 *   `code: "timeout"` when a step did not answer, or with the reason the job
 *   failed.
 */
export async function printDocument(file, options = {}) {
  const tag = options.tag || "[Print]";
  const log = (message) => {
    console.log(`${tag} ${message}`);
    try {
      if (typeof options.log === "function") options.log(String(message));
    } catch {
      // Logging must never break a print.
    }
  };

  const base64 = String((file && file.base64) || "");
  if (!base64) throw new Error("The document has no content");

  const filename = safeFileName(file && file.filename, file && file.mimeType);
  const mimeType = (file && file.mimeType) || "";

  // The zoom store (src/printZoom.js): read fresh on every job, never cached, so
  // that a reset in the Settings tab is honoured by the very next print.
  const zoomFile = path.join(app.getPath("userData"), "print-zoom.json");

  // The printer chosen in the Settings tab (src/printerChoice.js), also read
  // fresh on every job: a change there applies to the very next print. "" means
  // the Windows default printer (printTarget falls back to it when this one is
  // no longer installed).
  const chosenPrinter = readPrinterChoice(
    path.join(app.getPath("userData"), PRINTER_CHOICE_FILE)
  ).printer;

  // The bytes are checked before they are written: a payload that is not what
  // its name says (an error page saved as policy.pdf, a `data:` URL decoded as
  // if it were base64, a binary blob named .txt) does not fail to print - it
  // comes out as a WHITE SHEET while the client reports success.
  const bytes = decodeDocument(base64);
  const problem = documentProblem(bytes, { filename, mimeType });
  if (problem) {
    log(`Refused to print "${filename}": ${problem}`);
    const err = new Error(`The document cannot be printed: ${problem}`);
    err.code = "unreadable-document";
    throw err;
  }

  // What the printer will be looking at: a PDF through the viewer, an image on a
  // page of its own (see the note at the top of this file), anything else as the
  // document Chromium makes of it.
  const format = documentFormat(bytes);
  const isPdf = format === "pdf";
  const isImage = isImageFormat(format);
  // The DPI a picture document was rendered at (the server says so; 200 when
  // it does not): its natural size on paper is pixels * 72 / dpi.
  const imageDpi = Number(file && file.dpi) > 0 ? Number(file.dpi) : IMAGE_DPI;

  const tempDir = path.join(app.getPath("temp"), "broker-print");
  fs.mkdirSync(tempDir, { recursive: true });
  // The file name is ours: a stamp plus the extension for what the bytes are.
  // The page an image is printed from has to name it in a URL, and the office's
  // file names are neither safe in one nor a reliable hint at the format.
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const extension = FORMAT_EXTENSIONS[format] || path.extname(filename) || ".bin";
  const tempFile = path.join(tempDir, `${stamp}-document${extension}`);

  // Nothing is written yet: which paper the PDF has to be fitted to is decided
  // from the printer first (below), so the files are tracked as they appear.
  const tempFiles = [];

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
      // A hidden window is throttled by default, and a throttled renderer does
      // not lay pages out - the job then prints blank.
      backgroundThrottling: false,
    },
  });


  /**
   * Drop the temp files and close the window.
   *
   * @param {number} [keepWindowFor] ms to keep the window alive: a job that was
   *   handed over without a report gets this grace so the spooler is not cut
   *   off while it is still resolving the pages.
   */
  const cleanup = (keepWindowFor = 0) => {
    for (const temp of tempFiles) {
      try {
        fs.unlinkSync(temp);
      } catch {
        // already gone
      }
    }
    const closeWindow = () => {
      try {
        if (!printWin.isDestroyed()) printWin.destroy();
      } catch {
        // already gone
      }
    };
    if (keepWindowFor > 0) {
      const timer = setTimeout(closeWindow, keepWindowFor);
      if (typeof timer.unref === "function") timer.unref();
      return;
    }
    closeWindow();
  };

  try {
    // Which printer first: a PDF is written already fitted to that printer's
    // paper, so the paper has to be known before the file exists.
    const target = await printTarget(
      printWin.webContents,
      log,
      // An image page is laid out against the paper by src/printSheet.js, so the
      // job hands the printer the sheet edge and no guessed margins on top of it.
      isImage ? { margins: { marginType: "printableArea" } } : {},
      chosenPrinter
    );

    let printable = bytes;
    // The paper the printer really has: a PDF is fitted to it, and an image page
    // keeps clear of the border it reports (a class driver can claim it prints to
    // the very edge and then let the hardware cut the picture).
    const paper = isPdf || isImage ? await paperFor(target.printer) : null;

    // The zoom a broker calibrated for this document's series (src/printZoom.js).
    // It is read on EVERY job, so a reset in the Settings tab takes effect on the
    // very next print. A series without a zoom is not printed at all: the job
    // stops here and main.js asks the broker, on the document itself, because the
    // automatic fit comes from the printer's driver - the one thing that differs
    // between the office machine and the brokers' (the whole reason this exists).
    // The series is recognised from the file name, so the gate covers a document
    // delivered as a picture exactly like a PDF (the office's PDFs arrive as
    // JPEG page pictures now).
    const zoomKey =
      (isPdf || isImage) && !options.skipZoom ? printTypeKey(filename) : "";
    let calibrated = null;
    let offset = null;
    if (zoomKey) {
      const placement = printPlacementFor(zoomFile, zoomKey);
      if (placement) {
        calibrated = placement.zoom / 100;
        offset = { dx: placement.dx, dy: placement.dy };
        log(
          `"${filename}" is ${PRINT_ZOOM_LABEL}; using the zoom set on this computer (${placement.zoom} %${describeOffset(
            offset
          )}).`
        );
      } else {
        const suggested = await suggestedZoom(bytes, paper, { dpi: imageDpi });
        if (suggested === null) {
          log(
            `"${filename}" is ${PRINT_ZOOM_LABEL}, but the document could not be read for the zoom setup; printing it as it is.`
          );
        } else {
          log(
            `"${filename}" is ${PRINT_ZOOM_LABEL} and no zoom is set on this computer; asking for it before printing.`
          );
          const err = new Error(
            `The print zoom for ${PRINT_ZOOM_LABEL} has not been set on this computer`
          );
          err.code = "zoom-required";
          err.type = zoomKey;
          err.suggestedZoom = suggested;
          err.printer = target.printer;
          err.paper = paper;
          // The bytes are handed over so main.js can build the preview without
          // decoding the payload a second time; dpi lets a picture be shown at
          // its own size on the sheet.
          err.bytes = bytes;
          err.dpi = imageDpi;
          throw err;
        }
      }
    }

    let printedAsPdf = isPdf;
    if (isPdf) {
      // Chromium prints a PDF at 100 % with no margins (src/paperSize.js), so a
      // page whose ink is closer to its edge than the printer can print is cut.
      // The page is fitted to the paper here instead - and what Chromium then
      // prints already fits. With a calibrated zoom the fitter draws the page at
      // exactly that size and does not shrink it any further.
      const fitted = await fitPdfToPaper(
        bytes,
        paper,
        calibrated ? { scale: calibrated, offset } : {}
      );
      if (fitted) {
        printable = fitted.bytes;
        if (calibrated) {
          log(
            `Printed "${filename}" at the zoom set on this computer: ${Math.round(
              fitted.scale * 100
            )} % of the page${describeOffset(offset)}, ${mm(paper.widthPt)} x ${mm(
              paper.heightPt
            )} mm sheet.`
          );
        } else {
          log(
            `Fitted "${filename}" to the paper: ${mm(paper.widthPt)} x ${mm(paper.heightPt)} mm` +
              ` (${Math.round(fitted.scale * 100)}% of the page), ${mm(paper.insetPt)} mm clear on every edge.`
          );
        }
      } else {
        log(`Could not fit "${filename}" to the paper; printing it as it is.`);
      }
    }

    // A document of a calibrated series delivered as a PICTURE: the picture is
    // drawn onto a page of the printer's paper at the calibrated zoom (or the
    // automatic fit) and printed as that PDF, exactly like a PDF document - the
    // zoom and the offset keep their meaning for pictures too.
    if (isImage && zoomKey) {
      const fitted = await fitImageToPaper(
        bytes,
        paper,
        calibrated ? { scale: calibrated, offset, dpi: imageDpi } : { dpi: imageDpi }
      );
      if (fitted) {
        printable = fitted.bytes;
        printedAsPdf = true;
        if (calibrated) {
          log(
            `Printed "${filename}" at the zoom set on this computer: ${Math.round(
              fitted.scale * 100
            )} % of the page${describeOffset(offset)}, ${mm(paper.widthPt)} x ${mm(
              paper.heightPt
            )} mm sheet.`
          );
        } else {
          log(
            `Placed the picture "${filename}" on the paper: ${mm(paper.widthPt)} x ${mm(
              paper.heightPt
            )} mm (${Math.round(fitted.scale * 100)}% of the page), ${mm(
              paper.insetPt
            )} mm clear on every edge.`
          );
        }
      } else {
        log(
          `Could not place "${filename}" on the paper as a PDF; printing it as an image.`
        );
      }
    }

    // A picture placed on the paper as a PDF must be opened as a PDF (the
    // viewer prints it at 100 % of its page box); its file carries that name.
    const outputFile =
      printedAsPdf && isImage
        ? path.join(tempDir, `${stamp}-document.pdf`)
        : tempFile;
    fs.writeFileSync(outputFile, printable);
    tempFiles.push(outputFile);

    // An image file printed as it is comes out offset, cut and spilling onto a
    // second sheet: Chromium lays it out as a web page sized by this window.
    let pageFile = outputFile;
    if (isImage && !printedAsPdf) {
      pageFile = path.join(tempDir, `${stamp}-sheet.html`);
      const insetMm = mm(paper.insetPt);
      fs.writeFileSync(pageFile, imageSheet(path.basename(outputFile), insetMm), "utf8");
      tempFiles.push(pageFile);
      log(`Printing "${filename}" as an image, ${insetMm} mm clear of the paper edge.`);
    }

    const startedAt = Date.now();
    try {
      await withTimeout(
        printWin.loadFile(pageFile),
        LOAD_TIMEOUT_MS,
        `the document did not open within ${LOAD_TIMEOUT_MS} ms`
      );
    } catch (err) {
      const message = (err && err.message) || String(err);
      log(`Could not open "${filename}": ${message}`);
      throw new Error(`The document could not be opened for printing (${message})`);
    }
    log(`Opened "${filename}" in ${Date.now() - startedAt} ms.`);

    await waitForPrintableContent(printWin.webContents, printedAsPdf, log);
    if (printWin.webContents.isCrashed()) {
      const err = new Error("The print window stopped before the document was printed");
      throw err;
    }

    /** @type {{confirmed: boolean}} */
    const outcome = await new Promise((resolve, reject) => {
      let settled = false;
      let stopWatching = () => {};
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(handoffTimer);
        stopWatching();
        fn(value);
      };
      // Electron may never call back for a silently printed PDF (#47272): the
      // hand-off window turns that silence into "sent" instead of a retry loop,
      // and the window is kept open a little longer below.
      const handoffTimer = setTimeout(() => {
        log(`${SILENT_HANDOFF_MS} ms without a print result; treating the job as sent.`);
        finish(resolve, { confirmed: false });
      }, SILENT_HANDOFF_MS);

      // A renderer that dies mid-job prints nothing at all. Without this the wait
      // would end in "sent" and a white sheet in the tray.
      const onRendererGone = (event, details) => {
        log(
          `The print window stopped (${(details && details.reason) || "unknown"}); nothing was printed.`
        );
        finish(reject, new Error("The print window stopped before the document was printed"));
      };
      try {
        printWin.webContents.on("render-process-gone", onRendererGone);
        stopWatching = () => {
          try {
            printWin.webContents.removeListener("render-process-gone", onRendererGone);
          } catch {
            // window already gone
          }
        };
      } catch {
        // window already gone: the print below reports it
      }

      try {
        printWin.webContents.print(target.options, (success, failureReason) => {
          if (success) {
            log(`Printed "${filename}": the printer accepted the job.`);
            finish(resolve, { confirmed: true });
            return;
          }
          log(`Print failed: ${failureReason || "unknown reason"}`);
          finish(reject, new Error(failureReason || "The printer refused the job"));
        });
      } catch (err) {
        finish(reject, err);
      }
    });

    cleanup(outcome.confirmed ? 0 : UNCONFIRMED_GRACE_MS);
    return { printer: target.printer, confirmed: outcome.confirmed, filename };
  } catch (err) {
    cleanup();
    throw err;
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

