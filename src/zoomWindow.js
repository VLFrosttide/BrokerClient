"use strict";

// The window in which a broker sets the print zoom of a document series.
//
// It shows the document's CONTENT at the chosen zoom over a blank sheet of the
// printer's paper (src/printPreview.js), so the broker sees what the printer
// will be given - including the edges, which the document's own page box would
// hide. The slider is live: every change rebuilds the preview (debounced in the
// page) and swaps it in, and Save writes the number to userData/print-zoom.json
// (src/printZoom.js), where every later print of that series reads it.
//
// This module owns ONE session at a time, because the zoom belongs to the
// series rather than to the document: while the window is open, a second
// document of the same series is simply queued by the caller instead of opening
// a second identical window.
//
// No printing happens here. main.js prints the job that asked for the zoom once
// the broker saves, and tells the page the outcome.

import { app, BrowserWindow } from "electron";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { buildPreview } from "./printPreview.js";
import {
  DEFAULT_PRINT_ZOOM,
  MAX_PRINT_OFFSET,
  MIN_PRINT_ZOOM,
  MAX_PRINT_ZOOM,
  normalisePlacement,
  writePrintZoom,
} from "./printZoom.js";

export const ZOOM_PAGE = "renderer/ZoomPage/ZoomPage.html";

// The temp directory this window works in: the preview PDFs it shows, dropped
// as soon as the window is closed.
const TEMP_PREFIX = "broker-zoom-";

let session = null;

/** The viewer fragment: no Chromium toolbar, and the page fitted to its box. */
function previewUrl(file, counter) {
  return `${pathToFileURL(file).href}#toolbar=0&navpanes=0&view=Fit&v=${counter}`;
}

/**
 * The session of the window that asked, or null when that window is not the
 * zoom setup window. Every IPC handler below goes through this, so a broker page
 * cannot write a zoom by hand.
 */
export function zoomSessionFor(webContents) {
  if (!session || !webContents || session.win.isDestroyed()) return null;
  return session.win.webContents.id === webContents.id ? session : null;
}

function endSession(saved, zoom) {
  const current = session;
  if (!current) return;
  session = null;
  try {
    if (!current.win.isDestroyed()) current.win.destroy();
  } catch {
    // already gone
  }
  try {
    fs.rmSync(current.dir, { recursive: true, force: true });
  } catch {
    // in use; clearZoomTemp() gets it next start
  }
  try {
    if (typeof current.onResult === "function") {
      current.onResult({ saved: Boolean(saved), zoom: zoom || null, key: current.key });
    }
  } catch {
    // the caller's bookkeeping must not break the window
  }
}

/**
 * Open the zoom setup window for one document.
 *
 * @param {Object} options
 * @param {Electron.BrowserWindow} [options.owner]  the broker's window, so the
 *   setup window stays in front of it (and closes with it).
 * @param {string} options.key  the series (printTypeKey)
 * @param {string} options.label  "BG/02/FI"
 * @param {string} options.filename  for the window's subtitle
 * @param {Buffer} options.bytes  the document itself
 * @param {{widthPt: number, heightPt: number, insetPt: number}} options.paper
 * @param {number} options.zoom  the value to start on (the automatic fit)
 * @param {number} [options.dx]  where the page sits across the sheet, in percent
 * @param {number} [options.dy]  ... and up it (0, 0 = centred)
 * @param {(result: {saved: boolean, zoom: number|null, key: string}) => void} [options.onResult]
 * @returns {Promise<{ok: true, reused?: boolean} | {ok: false, error: string}>} an
 *   `ok: false` answer means the document cannot be shown (damaged, encrypted):
 *   the caller then prints it exactly as it always did.
 */
export async function openZoomSetup(options) {
  if (session && !session.win.isDestroyed()) return { ok: true, reused: true };

  let dir;
  try {
    dir = fs.mkdtempSync(path.join(app.getPath("temp"), TEMP_PREFIX));
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }

  const start = normalisePlacement({ zoom: options.zoom, dx: options.dx, dy: options.dy }) || {
    zoom: DEFAULT_PRINT_ZOOM,
    dx: 0,
    dy: 0,
  };
  const dpi = Number(options.dpi) > 0 ? Number(options.dpi) : 0;
  const preview = await buildPreview(options.bytes, {
    scale: start.zoom / 100,
    paper: options.paper,
    offset: { dx: start.dx, dy: start.dy },
    dpi,
  });
  if (!preview) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // nothing to clean
    }
    return { ok: false, error: "The document could not be read for the preview" };
  }

  const counter = 1;
  const previewFile = path.join(dir, `preview-${counter}.pdf`);
  fs.writeFileSync(previewFile, preview.bytes);

  const owner = options.owner && !options.owner.isDestroyed() ? options.owner : undefined;
  const win = new BrowserWindow({
    parent: owner,
    modal: Boolean(owner),
    width: 900,
    height: 1020,
    minWidth: 680,
    minHeight: 720,
    title: options.label || "Print zoom",
    backgroundColor: "#1e222a",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      // The page embeds the preview PDF; without the viewer plugin that frame
      // would stay blank.
      plugins: true,
      backgroundThrottling: false,
      preload: path.join(app.getAppPath(), "renderer", "preload.js"),
    },
  });

  session = {
    win,
    dir,
    key: String(options.key || ""),
    label: String(options.label || ""),
    filename: String(options.filename || ""),
    bytes: options.bytes,
    paper: options.paper,
    zoom: start.zoom,
    dx: start.dx,
    dy: start.dy,
    dpi,
    counter,
    previewFile,
    onResult: options.onResult,
  };

  win.on("closed", () => endSession(false, null));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });

  try {
    await win.loadFile(path.join(app.getAppPath(), ZOOM_PAGE));
  } catch (err) {
    endSession(false, null);
    return { ok: false, error: (err && err.message) || String(err) };
  }
  return { ok: true };
}

/** What the page needs to draw itself (only the setup window may ask). */
export function zoomSetupState(webContents) {
  const current = zoomSessionFor(webContents);
  if (!current) return { ok: false, error: "This window is not a zoom setup window" };
  return {
    ok: true,
    key: current.key,
    label: current.label,
    filename: current.filename,
    zoom: current.zoom,
    dx: current.dx,
    dy: current.dy,
    min: MIN_PRINT_ZOOM,
    max: MAX_PRINT_ZOOM,
    maxOffset: MAX_PRINT_OFFSET,
    // The sheet on screen keeps the paper's proportions (the window draws it).
    paper: { widthPt: current.paper.widthPt, heightPt: current.paper.heightPt },
    preview: previewUrl(current.previewFile, current.counter),
  };
}

/**
 * Rebuild the preview at the zoom and position the broker set, and hand back the
 * file to show.
 *
 * @param {number|{zoom: number, dx?: number, dy?: number}} payload  the layout;
 *   a bare number is a centred page.
 * @returns {{ok: true, zoom: number, dx: number, dy: number, preview: string, pages: number}
 *   | {ok: false, error: string}}
 */
export async function previewZoom(webContents, payload) {
  const current = zoomSessionFor(webContents);
  if (!current) return { ok: false, error: "This window is not a zoom setup window" };

  const layout = normalisePlacement(payload);
  if (!layout) return { ok: false, error: "The zoom is not a number" };

  const preview = await buildPreview(current.bytes, {
    scale: layout.zoom / 100,
    paper: current.paper,
    offset: { dx: layout.dx, dy: layout.dy },
    dpi: current.dpi,
  });
  if (!preview) {
    return { ok: false, error: "The preview could not be built for this document" };
  }
  current.counter += 1;
  const file = path.join(current.dir, `preview-${current.counter}.pdf`);
  try {
    fs.writeFileSync(file, preview.bytes);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
  current.zoom = layout.zoom;
  current.dx = layout.dx;
  current.dy = layout.dy;
  return {
    ok: true,
    zoom: layout.zoom,
    dx: layout.dx,
    dy: layout.dy,
    preview: previewUrl(file, current.counter),
    pages: preview.pages,
  };
}

/**
 * Store the calibration and close the window.
 *
 * @param {string} file  userData/print-zoom.json
 * @param {number|{zoom: number, dx?: number, dy?: number}} payload
 * @returns {{ok: true, zoom: number, dx: number, dy: number} | {ok: false, error: string}}
 *   on failure the window stays open and shows the reason (the broker has not
 *   lost the position they just found).
 */
export function saveZoom(webContents, payload, file) {
  const current = zoomSessionFor(webContents);
  if (!current) return { ok: false, error: "This window is not a zoom setup window" };

  const stored = writePrintZoom(file, current.key, payload);
  if (!stored.ok) return { ok: false, error: stored.error || "The zoom could not be saved" };
  endSession(true, stored.zoom);
  return { ok: true, zoom: stored.zoom, dx: stored.dx, dy: stored.dy };
}

/** The broker closed the window without saving: nothing is stored, nothing prints. */
export function cancelZoom(webContents) {
  const current = zoomSessionFor(webContents);
  if (!current) return { ok: false, error: "This window is not a zoom setup window" };
  endSession(false, null);
  return { ok: true };
}

/** Close whatever setup window is open (the app is quitting). */
export function closeZoomSetup() {
  if (session) endSession(false, null);
}

// Leftovers of a killed run: the window cleans up after itself, but a crash does
// not. Called once at start, like clearPrintTemp in src/print.js.
export function clearZoomTemp() {
  try {
    const root = app.getPath("temp");
    for (const name of fs.readdirSync(root)) {
      if (!name.startsWith(TEMP_PREFIX)) continue;
      try {
        fs.rmSync(path.join(root, name), { recursive: true, force: true });
      } catch {
        // in use; leave it
      }
    }
  } catch {
    // no temp directory: nothing to clear
  }
}
