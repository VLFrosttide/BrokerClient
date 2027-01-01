"use strict";
// BrokerClient - the broker's desktop window.
//
// One window, two pages: the login form and the requests dashboard. The window
// may only load the pages listed in src/config.js (ALLOWED_PAGES), so nothing in
// this client can be pointed at an office-client page even by a bug in the
// renderer. Everything else it needs - the API host, the CSP - also comes from
// config.js, which is the only file that names the server.

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  session,
  shell,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import https from "node:https";
import dnsLookup from "node:dns";
import electronUpdater from "electron-updater";
import { API } from "./config.js";
import { safeCheckoutUrl } from "./externalUrl.js";
import {
  printDocument,
  clearPrintTemp,
  describePrinter,
  listPrinterNames,
} from "./print.js";
import { PRINTER_CHOICE_FILE, writePrinterChoice } from "./printerChoice.js";
import {
  SCANNER_CHOICE_FILE,
  readScannerChoice,
  writeScannerChoice,
} from "./scannerChoice.js";
import { paperFor, storedPaperFor, usePaperStore } from "./paperSize.js";
import { buildXlsx, exportFileName } from "./xlsx.js";
import { decodeDocument } from "./documentBytes.js";
import { saveFileFilters, saveFileName, saveFilePath } from "./documentSave.js";
import {
  PRINT_ZOOM_TYPE,
  clearPrintZoom,
  printTypeLabel,
  printZoomEntries,
} from "./printZoom.js";
import {
  cancelZoom,
  clearZoomTemp,
  closeZoomSetup,
  openZoomSetup,
  previewZoom,
  saveZoom,
  zoomSetupState,
} from "./zoomWindow.js";
import {
  buildDiagnostics,
  createErrorDiary,
  createRateLimiter,
  listDiagnostics,
  pruneDiagnostics,
  writeDiagnostics,
} from "./diagnostics.js";
import {
  readRememberedLogin,
  writeRememberedLogin,
  forgetRememberedLogin,
} from "./loginStore.js";
import {
  ScanWatcher,
  ensureOcrLanguages,
  recognizeFile,
  scanFlatbedInto,
  listScanners,
} from "./scans.js";
import { createScanPreparer } from "./scanPrepare.js";

// electron-updater's singleton: releases come from this repo's GitHub Releases
// page (see SetupAutoUpdater below).
const { autoUpdater } = electronUpdater;

let win = null;
const PreloadPath = path.join(app.getAppPath(), "renderer", "preload.js");
const LogDir = () => path.join(app.getPath("userData"), "logs");
const LogFile = () => path.join(LogDir(), "network.log");

// The app's release number (package.json "version"). Reading it directly keeps
// the update banner accurate during `npm start`, where app.getVersion() would
// report Electron's own version instead of this release.
let APP_VERSION = "";
try {
  APP_VERSION = JSON.parse(
    fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")
  ).version;
} catch {
  APP_VERSION = app.getVersion();
}

// The one title this window ever shows: the program and the release it is
// running. The pages set their own document.title (a print header wants the
// page's name), but the title bar and the taskbar must always say what is
// running and which build - that is what a broker reads when they call the
// office, and what tells them an update actually landed. createWindow pins it.
const APP_TITLE = `Broker Client v${APP_VERSION || app.getVersion()}`;

console.log(`[API] Using ${API.apiBase} (WebSocket ${API.wsUrl})`);

// A packaged build and a development run keep separate profiles, so they can
// run side by side without fighting over one Chromium cache.
if (!app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "Broker (dev)"));
}
// ---------------------------------------------------------------------------
// Graphics: a window that paints nothing is a white window
// ---------------------------------------------------------------------------
// Brokers reported a WHITE WINDOW: the page is gone, nothing reacts, and only
// restarting the client helps. What they are looking at is a window whose
// renderer was killed (a long list out of memory, a Chromium bug) or whose GPU
// process keeps falling over - on office PCs, remote-desktop sessions and old
// Intel drivers that is not rare - and a window with no page paints nothing, so
// it is white.
//
// Two things follow, and both act only on evidence:
//  * a renderer that dies is logged and its page is loaded again, so the broker
//    gets the window back instead of a white rectangle (watchWindow below);
//  * when the GPU process has died twice, this profile records it and the next
//    start uses software rendering (app.disableHardwareAcceleration()), which
//    always paints. A new release clears the record and tries the card again, and
//    BROKER_GPU=1 does the same on demand.
//
// The decision has to be taken before `ready`, which is why it is here and not in
// app.whenReady().
const SoftwareRenderingFile = () =>
  path.join(app.getPath("userData"), "software-rendering.json");

function readSoftwareRenderingRecord() {
  try {
    const record = JSON.parse(fs.readFileSync(SoftwareRenderingFile(), "utf8"));
    return record && typeof record === "object" ? record : null;
  } catch {
    return null;
  }
}

function recordSoftwareRendering(reason) {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(
      SoftwareRenderingFile(),
      JSON.stringify({ version: APP_VERSION, reason, at: new Date().toISOString() }),
      "utf8"
    );
  } catch (err) {
    console.error("[App] could not record the software-rendering fallback:", err);
  }
}

if (process.env.BROKER_GPU === "1") {
  // "Try the graphics card again": forget the fallback.
  try {
    fs.rmSync(SoftwareRenderingFile(), { force: true });
  } catch {
    // nothing recorded
  }
} else {
  const RenderingRecord = readSoftwareRenderingRecord();
  if (RenderingRecord && RenderingRecord.version === APP_VERSION) {
    app.disableHardwareAcceleration();
    console.log(`[App] software rendering: ${RenderingRecord.reason || "graphics trouble before"}`);
  }
}

// Only one copy of the client may run per profile. This matters for the login
// form: a second Chromium on the same userData directory cannot open the disk
// cache ("Unable to move the cache: Access is denied"), and its page load never
// finishes - the broker is left in front of an empty dark window that takes
// many seconds to fill in, or never does.
//
// `app.quit()` on its own does NOT prevent that: it is not honoured before the
// `ready` event, so the copy that lost the lock still reaches app.whenReady()
// below and createWindow() opens the window anyway. The exit is therefore
// forced here; the copy that keeps the lock focuses its window instead
// ("second-instance").
const HasSingleInstanceLock = app.requestSingleInstanceLock();
if (!HasSingleInstanceLock) {
  app.quit();
  app.exit(0);
} else {
  app.on("second-instance", () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  });
}

function appendLog(channel, message) {
  try {
    fs.mkdirSync(LogDir(), { recursive: true });
    fs.appendFileSync(
      LogFile(),
      `${new Date().toISOString()} [${channel}] ${message}\n`,
      "utf8"
    );
  } catch {
    // Logging must never break the app.
  }
}

// A crash in THIS process is exactly when a bundle is worth having: the broker
// will say "it closed by itself", and the tail of the log is all anybody has.
// The bundle is written first, then the process ends the way it would have -
// this is not a place to keep running in an unknown state.
process.on("uncaughtException", (err) => {
  const message = (err && (err.stack || err.message)) || String(err);
  console.error("[App] uncaught exception:", err);
  try {
    ErrorDiary.remember({ code: "uncaught-exception", message });
    writeDiagnosticsNow("uncaught-exception");
  } catch {
    // nothing more can be done from here
  }
  appendLog("window", `uncaught exception: ${message}`);
  app.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const message = (reason && (reason.stack || reason.message)) || String(reason);
  console.error("[App] unhandled rejection:", reason);
  appendLog("window", `unhandled rejection: ${message}`);
  ErrorDiary.remember({ code: "unhandled-rejection", message });
  void collectDiagnostics("unhandled-rejection");
});

/**
 * Timed GET /ping from the main process: DNS, TCP, TLS and first-byte timings.
 * The login form shows the summary in the tooltip of a failed attempt, which is
 * what separates "the server is down" from "this network is slow or blocking".
 */
function diagnoseServer() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const host = API.domain;
    const result = { ok: false, host };
    let connectMs = null;

    dnsLookup.lookup(host, { all: false }, (dnsErr) => {
      if (dnsErr) {
        result.stage = "dns";
        result.error = dnsErr.code || dnsErr.message;
        resolve(result);
        return;
      }
      result.dnsMs = Date.now() - startedAt;

      const req = https.get(
        `${API.apiBase}/ping`,
        { timeout: 15000, headers: { "User-Agent": "BrokerClient-diagnose" } },
        (res) => {
          result.ttfbMs = Date.now() - startedAt;
          result.status = res.statusCode;
          result.ok = true;
          res.resume();
          resolve(result);
        }
      );

      req.on("socket", (socket) => {
        socket.once("connect", () => {
          connectMs = Date.now() - startedAt;
          result.connectMs = connectMs;
        });
        socket.once("secureConnect", () => {
          result.tlsMs = Date.now() - startedAt;
        });
      });

      req.on("timeout", () => {
        result.stage = "timeout";
        result.error = "No answer within 15 s";
        result.timeoutMs = 15000;
        req.destroy();
        resolve(result);
      });

      req.on("error", (err) => {
        if (result.ok) return;
        result.stage = connectMs ? "tls" : "connect";
        result.error = err && (err.code || err.message);
        resolve(result);
      });
    });
  });
}

// The page the window is showing. A window whose renderer dies is loaded again
// on this page, so the broker comes back to where they were instead of the login
// form (or, worse, a white window). Only LoadPage and createWindow change it.
const LOGIN_PAGE = "renderer/LoginPage/index.html";
let currentPage = LOGIN_PAGE;

// A renderer that dies twice in a row is a page that kills itself (or a machine
// in real trouble); reloading it forever would be a loop, not a repair.
const RENDERER_RELOAD_GAP_MS = 20000;
let lastRendererReloadAt = 0;

/**
 * Keep the window paintable.
 *
 * Everything here is logged to userData/logs/network.log (channel "window"): the
 * office cannot fix a white window it cannot see.
 */
function watchWindow(window) {
  window.webContents.on("render-process-gone", (event, details) => {
    const reason = (details && details.reason) || "unknown";
    const exitCode = details && details.exitCode ? ` (exit ${details.exitCode})` : "";
    console.error(`[Window] renderer stopped: ${reason}${exitCode}`);
    appendLog("window", `renderer stopped: ${reason}${exitCode}; loading the page again`);
    ErrorDiary.remember({ code: "renderer-gone", message: `${reason}${exitCode}` });
    // A dead renderer is a client problem the office will be asked about: keep a
    // bundle so the answer does not depend on the broker remembering anything.
    void collectDiagnostics(`window:${reason}`);

    if (window.isDestroyed()) return;
    if (Date.now() - lastRendererReloadAt < RENDERER_RELOAD_GAP_MS) {
      appendLog("window", "the page stopped again right away; waiting for the next load");
      return;
    }
    lastRendererReloadAt = Date.now();
    try {
      const reload = window.loadFile(path.join(app.getAppPath(), currentPage));
      // A window that is being closed (or a page that fails again) rejects here;
      // it must not become an unhandled rejection in the main process.
      if (reload && typeof reload.catch === "function") {
        reload.catch((err) =>
          appendLog("window", `the page did not load again: ${(err && err.message) || err}`)
        );
      }
    } catch (err) {
      appendLog("window", `could not load ${currentPage} again: ${(err && err.message) || err}`);
    }
  });

  // A page that stops answering may come back on its own (a long export, a big
  // list); it is logged, not reloaded, so nothing the broker typed is lost.
  window.webContents.on("unresponsive", () => {
    console.error("[Window] the page is not answering");
    appendLog("window", "the page is not answering");
  });
  window.webContents.on("responsive", () => appendLog("window", "the page answers again"));

  // A window that failed to load shows nothing at all - white. The browser shows
  // the reason only in a developer console, so it goes to the log.
  window.webContents.on("did-fail-load", (event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: a navigation the app itself replaced
    console.error(`[Window] could not load ${url}: ${code} ${description}`);
    appendLog("window", `could not load ${url}: ${code} ${description}`);
    ErrorDiary.remember({ code: "did-fail-load", message: `${code} ${description}`, url });
    void collectDiagnostics(`window:did-fail-load:${code}`);
  });
}

// The GPU (and other Chromium child processes) dying is what leaves a window
// that never paints. Two GPU deaths in one run is a pattern, not an accident:
// the profile then starts in software rendering next time.
let gpuCrashes = 0;
app.on("child-process-gone", (event, details) => {
  const type = (details && details.type) || "unknown";
  const reason = (details && details.reason) || "unknown";
  console.error(`[App] ${type} process stopped: ${reason}`);
  appendLog("window", `${type} process stopped: ${reason}`);
  if (type !== "GPU") return;
  gpuCrashes += 1;
  ErrorDiary.remember({ code: "gpu-gone", message: reason });
  void collectDiagnostics(`gpu:${reason}`);
  if (gpuCrashes < 2) return;
  recordSoftwareRendering(`the graphics process stopped twice (${reason})`);
});

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: APP_TITLE,
    backgroundColor: "#1e222a",
    webPreferences: {
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      preload: PreloadPath,
      // The Content-Security-Policy is a <meta> tag in each page: a file://
      // window receives no headers, and a meta tag is the one form Chromium
      // enforces there. test/client/csp.test.cjs keeps it in step with
      // src/config.js.
      additionalArguments: API.rendererArgs,
    },
  });

  // A page may set document.title (its own name), but it must not rename the
  // WINDOW: the title above stays "Broker Client v<version>" from the login form
  // to the last tab, so the title bar always says which build is running.
  win.on("page-title-updated", (event) => event.preventDefault());

  Menu.setApplicationMenu(null);

  // No new windows and no navigation away from the app: a link or a stray
  // window.open must not be able to leave the broker's own pages.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  // A window that loses its renderer paints nothing, i.e. white. Watch it so it
  // is loaded again (see watchWindow).
  watchWindow(win);

  currentPage = LOGIN_PAGE;
  win.loadFile(path.join(app.getAppPath(), LOGIN_PAGE));
}

// ---------------------------------------------------------------------------
// Renderer bridge
// ---------------------------------------------------------------------------

// "Remember login details": userData/login.json, encrypted by safeStorage (see
// src/loginStore.js). The renderer only asks for it, loads it and forgets it -
// the window's localStorage never holds the password.
const LoginFile = () => path.join(app.getPath("userData"), "login.json");

// Page navigation, restricted to the pages this client owns.
ipcMain.on("LoadPage", (event, page) => {
  const target = String(page || "").replace(/\\/g, "/");
  if (!API.allowedPages.includes(target)) {
    console.error(`[LoadPage] Refused to load "${target}": not a broker page`);
    return;
  }
  if (!win || win.isDestroyed()) return;
  currentPage = target;
  win.loadFile(path.join(app.getAppPath(), target));
});

// ---------------------------------------------------------------------------
// Diagnostics: the one file the office reads
// ---------------------------------------------------------------------------
// Every step of a print is already in userData/logs/network.log, but that file
// sits three folders deep in the broker's profile. A bundle (src/diagnostics.js)
// puts the log tail, the printer, the paper, the zoom and the last errors in ONE
// JSON, and it is collected BY ITSELF when something fails - so support only has
// to ask for "the newest diagnostics file", and the broker only has to open the
// Settings tab, which shows where it is.

const DiagnosticsDir = () => path.join(app.getPath("userData"), "logs", "diagnostics");

// What went wrong before the bundle was made: a print fails, the broker calls an
// hour later, and the bundle still explains it.
const ErrorDiary = createErrorDiary(50);

// A print loop, or a renderer that keeps dying, must not fill the disk: one
// bundle per reason per ten minutes.
const DiagnosticsLimiter = createRateLimiter({ gapMs: 10 * 60 * 1000 });

// Who is using this machine, as the pages report it on load (common.js). Never a
// password or a token - just the name, so the office knows whose bundle it is.
let clientIdentity = { username: "", role: "" };

/** The last `maxBytes` of the log (a log that has grown for months is not read whole). */
function readLogTail(maxBytes = 1024 * 1024) {
  try {
    const file = LogFile();
    const stat = fs.statSync(file);
    const start = Math.max(0, stat.size - maxBytes);
    const length = stat.size - start;
    const handle = fs.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(length);
      fs.readSync(handle, buffer, 0, length, start);
      return buffer.toString("utf8");
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return "";
  }
}

function timezoneName() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

/** The release this window runs, and the runtimes under it. */
function appFacts() {
  return {
    version: APP_VERSION,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    packaged: app.isPackaged,
  };
}

function osFacts() {
  return {
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    locale: app.getLocale(),
    timezone: timezoneName(),
  };
}

/**
 * Write one bundle right now - synchronously, because the crash handlers that
 * use it may not get another turn of the event loop.
 *
 * @param {string} reason
 * @param {Object} [printer]  { default, paper, installed } when it could be read
 * @returns {string} the file's path
 */
function writeDiagnosticsNow(reason, printer) {
  const report = buildDiagnostics({
    reason,
    logText: readLogTail(),
    logFile: LogFile(),
    app: appFacts(),
    os: osFacts(),
    session: clientIdentity,
    printer: printer || {},
    printZoom: Object.fromEntries(
      printZoomEntries(ZoomFile()).entries.map((entry) => [
        entry.key,
        { zoom: entry.zoom, dx: entry.dx, dy: entry.dy },
      ])
    ),
    errors: ErrorDiary.list(),
  });
  const file = writeDiagnostics(DiagnosticsDir(), report);
  pruneDiagnostics(DiagnosticsDir(), 10);
  appendLog("diagnostics", `collected (${reason}): ${file}`);
  return file;
}

/**
 * Write one bundle, reading the printer first (the driver's paper is half the
 * story of a print that came out wrong).
 *
 * @param {string} reason  what asked for it ("print-failed:no-printer", "manual")
 * @param {{force?: boolean}} [options]  the broker pressing the button is not
 *   rate-limited; a failing job is.
 * @returns {Promise<{ok: true, file: string} | {ok: false, error?: string, skipped?: boolean}>}
 */
async function collectDiagnostics(reason, options = {}) {
  if (!options.force && !DiagnosticsLimiter.allow(reason)) return { ok: false, skipped: true };
  try {
    const info = await describePrinter(win && !win.isDestroyed() ? win.webContents : null);
    // The driver's paper is half the story of a print that came out wrong, and
    // this runs in the background: waiting for it here costs the broker nothing.
    let paper = null;
    if (info.printer) {
      try {
        paper = await paperFor(info.printer);
      } catch {
        // the bundle says less
      }
    }
    const file = writeDiagnosticsNow(reason, {
      default: info.printer,
      selected: info.selected,
      paper,
      installed: info.printers,
    });
    return { ok: true, file };
  } catch (err) {
    const message = (err && err.message) || String(err);
    console.error("[Diagnostics] could not collect:", err);
    appendLog("diagnostics", `could not collect (${reason}): ${message}`);
    return { ok: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// Printing: the zoom a broker calibrates, and the answer the page waits for
// ---------------------------------------------------------------------------
// A document of a calibrated series (src/printZoom.js) is not printed until this
// machine knows the zoom it should be printed at: the first print SHOWS it, and
// the broker sets the number on the document itself (renderer/ZoomPage). The job
// then waits here, keyed by the id the page sent, and is printed - and reported
// back to that page - the moment the zoom is saved.

const ZoomFile = () => path.join(app.getPath("userData"), "print-zoom.json");
const PrinterFile = () => path.join(app.getPath("userData"), PRINTER_CHOICE_FILE);
// What each printer's driver reported for paper on earlier runs (src/paperSize.js):
// read at start so the Settings tab and the first print know it without waiting
// for PowerShell again.
const PaperFile = () => path.join(app.getPath("userData"), "print-paper.json");

const pendingZoomJobs = new Map();

/** Tell the page that asked how the zoomed print ended (renderer/requestPrint.js). */
function sendPrintResult(sender, payload) {
  try {
    if (sender && !sender.isDestroyed()) sender.send("PrintResult", payload);
  } catch {
    // the page is gone; the log still has the outcome
  }
}

/**
 * The zoom was saved (or the window was closed without saving): print every job
 * that was waiting for it and report each one to the page that asked.
 */
async function printZoomedJobs(saved, logPrint) {
  const jobs = Array.from(pendingZoomJobs.values());
  pendingZoomJobs.clear();
  for (const job of jobs) {
    if (!saved) {
      logPrint(`The print zoom was not set; "${job.filename}" was not printed.`);
      sendPrintResult(job.sender, {
        printId: job.printId,
        ok: false,
        code: "zoom-cancelled",
        error: "The print zoom was not set",
      });
      continue;
    }
    try {
      const result = await printDocument(job.file, { tag: "[PrintDocument]", log: logPrint });
      sendPrintResult(job.sender, {
        printId: job.printId,
        ok: true,
        printer: result.printer,
        confirmed: result.confirmed,
      });
    } catch (err) {
      const code = (err && err.code) || null;
      const error = (err && err.message) || String(err);
      logPrint(`Print failed after the zoom was set[${code || "error"}]: ${error}`);
      ErrorDiary.remember({ code: code || "print-failed", message: error, file: job.filename });
      void collectDiagnostics(`print-failed:${code || "error"}`);
      sendPrintResult(job.sender, { printId: job.printId, ok: false, code, error });
    }
  }
}

/**
 * Show the document over a blank sheet and ask for the zoom, instead of printing
 * a page nobody has checked.
 *
 * A document that cannot be shown (damaged, encrypted) is printed exactly as the
 * client always did: asking for a zoom nobody can see would only block it.
 */
async function askForZoom(event, file, err, printId, logPrint) {
  const label = printTypeLabel(err.type) || err.type;
  const paper = err.paper || {};
  logPrint(
    `Zoom setup for ${label}: starting at ${err.suggestedZoom || "?"} %` +
      ` (paper ${Math.round(paper.widthPt || 0)} x ${Math.round(paper.heightPt || 0)} pt).`
  );
  const opened = await openZoomSetup({
    owner: win && !win.isDestroyed() ? win : null,
    key: err.type,
    label,
    filename: (file && file.filename) || "",
    bytes: err.bytes,
    paper: err.paper,
    zoom: err.suggestedZoom,
    dpi: err.dpi,
    onResult: (result) => {
      void printZoomedJobs(result.saved, logPrint);
    },
  });

  if (!opened.ok) {
    logPrint(
      `The zoom of ${label} could not be shown (${opened.error}); printing "${
        (file && file.filename) || ""
      }" as it is.`
    );
    ErrorDiary.remember({ code: "zoom-preview-failed", message: opened.error, type: label });
    void collectDiagnostics("zoom-preview-failed");
    try {
      const result = await printDocument(file, {
        tag: "[PrintDocument]",
        log: logPrint,
        skipZoom: true,
      });
      return { ok: true, printer: result.printer, confirmed: result.confirmed };
    } catch (next) {
      return printFailure(next, logPrint);
    }
  }

  pendingZoomJobs.set(printId || `${Date.now()}`, {
    printId,
    sender: event.sender,
    file,
    filename: (file && file.filename) || "",
  });
  return {
    ok: false,
    code: "zoom-required",
    type: label,
    suggestedZoom: err.suggestedZoom,
  };
}

/** One place for a failed job: log it, remember it, and answer the page. */
function printFailure(err, logPrint) {
  const code = (err && err.code) || null;
  const error = (err && err.message) || String(err);
  logPrint(`Print failed[${code || "error"}]: ${error}`);
  ErrorDiary.remember({ code: code || "error", message: error });
  void collectDiagnostics(`print-failed:${code || "error"}`);
  return { ok: false, code, error };
}

/**
 * A development hook, in the style of BROKER_UPDATE_DEMO:
 *
 *   $env:BROKER_ZOOM_DEMO = "C:\path\to\BG_02_FI....pdf"; npm start
 *
 * prints that file through the real path on start, so the zoom setup window can
 * be looked at without a broker request behind it. It is the real job: with a
 * zoom already calibrated it prints, so reset it in the Settings tab first.
 */
async function openZoomDemo() {
  const file = String(process.env.BROKER_ZOOM_DEMO || "");
  if (!file || app.isPackaged) return;
  const logPrint = (message) => appendLog("print", message);
  let payload;
  try {
    payload = {
      filename: path.basename(file),
      mimeType: "application/pdf",
      base64: fs.readFileSync(file).toString("base64"),
      printId: "zoom-demo",
    };
  } catch (err) {
    logPrint(`zoom demo: could not read ${file}: ${(err && err.message) || err}`);
    return;
  }
  logPrint(`zoom demo: printing ${payload.filename} through the real path`);
  try {
    const result = await printDocument(payload, { tag: "[ZoomDemo]", log: logPrint });
    logPrint(`zoom demo: printed on "${result.printer || "the system default"}" (a zoom was already set)`);
    return;
  } catch (err) {
    if (!err || err.code !== "zoom-required") {
      logPrint(`zoom demo failed[${(err && err.code) || "error"}]: ${(err && err.message) || err}`);
      return;
    }
    const answer = await askForZoom(
      { sender: win && win.webContents },
      payload,
      err,
      "zoom-demo",
      logPrint
    );
    logPrint(`zoom demo: ${answer.code || answer.printer || "opened"}`);
  }
}

// Silent printing of one document (see src/print.js).
//
// The printer that took the job, and whether it confirmed it, go back to the
// page: printing is silent, so the document's own state is the only thing that
// can tell the broker which printer their paperwork went to. Every step is also
// written to userData/logs/network.log, which is what the office reads when a
// broker reports that nothing came out.
ipcMain.handle("PrintDocument", async (event, file) => {
  const logPrint = (message) => appendLog("print", message);
  const printId = String((file && file.printId) || "");
  try {
    const result = await printDocument(file, { tag: "[PrintDocument]", log: logPrint });
    return { ok: true, printer: result.printer, confirmed: result.confirmed };
  } catch (err) {
    // A calibrated series without a zoom on this machine: the document is not
    // printed, it is SHOWN (renderer/ZoomPage) and printed when the broker saves.
    if (err && err.code === "zoom-required") {
      try {
        return await askForZoom(event, file, err, printId, logPrint);
      } catch (next) {
        return printFailure(next, logPrint);
      }
    }
    return printFailure(err, logPrint);
  }
});

// Saving one document on the broker's computer: the "Save" half of a document
// row. The page hands over the bytes it already fetched for the row (the same
// base64 the print path gets) and this process opens the normal Windows save
// dialog and writes the file. The window is sandboxed and cannot write to disk
// itself - the same reason ExportExcel builds its workbook here.
//
// The dialog opens in Documents, where the broker keeps the month's paperwork.
// A closed dialog is not an error: it comes back as `canceled`, and the page
// says nothing about it.
ipcMain.handle("SaveDocument", async (event, file) => {
  const data = file && typeof file === "object" ? file : {};
  const name = saveFileName(data.filename);
  const bytes = decodeDocument(data.base64);
  if (!bytes) {
    appendLog("save", `"${name}" was not saved: the document carried no bytes`);
    return { ok: false, error: "The document could not be read" };
  }

  let defaultPath = name;
  try {
    defaultPath = path.join(app.getPath("documents"), name);
  } catch {
    // No Documents folder on this machine: the dialog opens where it likes.
  }

  const owner = BrowserWindow.fromWebContents(event.sender) || win;
  const options = {
    defaultPath,
    filters: saveFileFilters(name),
    properties: ["createDirectory", "showOverwriteConfirmation"],
  };

  let choice = null;
  try {
    choice =
      owner && !owner.isDestroyed()
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options);
  } catch (err) {
    appendLog("save", `"${name}" was not saved: ${(err && err.message) || err}`);
    return { ok: false, error: (err && err.message) || String(err) };
  }
  if (!choice || choice.canceled || !choice.filePath) {
    return { ok: false, canceled: true };
  }

  const target = saveFilePath(choice.filePath, name);
  try {
    fs.writeFileSync(target, bytes);
    appendLog("save", `document saved as ${target} (${bytes.length} bytes)`);
    return { ok: true, path: target };
  } catch (err) {
    appendLog("save", `could not write ${target}: ${(err && err.message) || err}`);
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// Card payments (History tab -> "Take payment"): open the hosted Stripe
// Checkout page in the broker's own browser. Only a real hosted Checkout URL
// is accepted (src/externalUrl.js) - the renderer cannot ask this process to
// open any other address. The card form stays on Stripe's page; no card data
// ever reaches this client or the server.
ipcMain.handle("OpenCheckout", async (event, rawUrl) => {
  const url = safeCheckoutUrl(rawUrl);
  if (!url) {
    appendLog("payments", `Refused to open an external payment address: ${String(rawUrl || "").slice(0, 120)}`);
    return { ok: false, error: "Only Stripe Checkout links can be opened here" };
  }
  try {
    await shell.openExternal(url);
    appendLog("payments", "Opened the Stripe Checkout page in the system browser");
    return { ok: true };
  } catch (err) {
    appendLog("payments", `Could not open the Stripe Checkout page: ${(err && err.message) || err}`);
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// Copy a payment link (or any short text the page built) to the Windows
// clipboard. The sandboxed renderer has no reliable clipboard API of its own,
// so the main process does it.
ipcMain.handle("CopyText", (event, text) => {
  try {
    clipboard.writeText(String(text === undefined || text === null ? "" : text).slice(0, 8000));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("ServerDiagnose", async () => diagnoseServer());

// "Excel export" on the History tab. The page hands over the table it is showing
// (a plain sheet description, see src/xlsx.js) and the workbook is built and
// written here: the window is sandboxed, so it cannot save a file itself, and
// keeping the bytes in this process means no download trick has to pass the
// page's Content-Security-Policy.
//
// The broker picks the file with the normal Windows dialog, so the export lands
// where they keep the month's paperwork. A closed dialog is not an error: it
// comes back as `canceled`, and the page says nothing about it.
ipcMain.handle("ExportExcel", async (event, payload) => {
  const data = payload && typeof payload === "object" ? payload : {};

  let bytes = null;
  try {
    bytes = buildXlsx(data.sheet || {});
  } catch (err) {
    console.error("[ExportExcel] could not build the workbook:", err);
    return { ok: false, error: (err && err.message) || String(err) };
  }

  let defaultPath = exportFileName(data.filename);
  try {
    defaultPath = path.join(app.getPath("documents"), defaultPath);
  } catch {
    // No Documents folder on this machine: the dialog opens where it likes.
  }

  const owner = BrowserWindow.fromWebContents(event.sender) || win;
  const options = {
    defaultPath,
    filters: [{ name: "Excel", extensions: ["xlsx"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  };

  let choice = null;
  try {
    choice =
      owner && !owner.isDestroyed()
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
  if (!choice || choice.canceled || !choice.filePath) {
    return { ok: false, canceled: true };
  }

  const file = /\.xlsx$/i.test(choice.filePath)
    ? choice.filePath
    : `${choice.filePath}.xlsx`;
  try {
    fs.writeFileSync(file, bytes);
    appendLog("export", `history table saved as ${file} (${bytes.length} bytes)`);
    return { ok: true, path: file };
  } catch (err) {
    appendLog("export", `could not write ${file}: ${(err && err.message) || err}`);
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// The remembered login details of the login form. The store is asynchronous
// (safeStorage's synchronous calls are deprecated and gone in Electron 46), so
// the handler hands its promise back and the reply is sent when it settles.
ipcMain.handle("LoadRememberedLogin", async () =>
  readRememberedLogin(LoginFile(), safeStorage)
);

ipcMain.handle("SaveRememberedLogin", async (event, credentials) => {
  const data = credentials || {};
  const result = await writeRememberedLogin(
    LoginFile(),
    safeStorage,
    data.username,
    data.password
  );
  if (!result.ok) {
    // The broker is told nothing: the login itself has succeeded and the window
    // is moving on. The trail is here for support.
    console.error(
      `[SaveRememberedLogin] not stored: ${result.code}`,
      result.error || ""
    );
    appendLog(
      "login",
      `remember refused: ${result.code}${result.error ? ` (${result.error})` : ""}`
    );
  }
  return result;
});

ipcMain.handle("ForgetRememberedLogin", () => {
  const result = forgetRememberedLogin(LoginFile());
  if (!result.ok) {
    console.error("[ForgetRememberedLogin] could not remove the record:", result.error);
  }
  return result;
});

// ---------------------------------------------------------------------------
// Settings tab: the print zoom of this machine, and the diagnostics file
// ---------------------------------------------------------------------------

ipcMain.handle("PrintSettings", async () => {
  try {
    const { entries, problem } = printZoomEntries(ZoomFile());
    const printer = await describePrinter(win && !win.isDestroyed() ? win.webContents : null);
    const dir = DiagnosticsDir();
    // The paper a previous run read, when there is one: the page draws it at
    // once and does not wait for the driver. Without one the page asks for it
    // separately (PrintPaper) and keeps that one row blurred until it arrives.
    const savedPaper = printer.printer ? storedPaperFor(printer.printer) : null;
    return {
      ok: true,
      // The series that can be calibrated today; a series with no zoom yet still
      // has to appear, so the page can say it is not set.
      types: [{ key: PRINT_ZOOM_TYPE, label: printTypeLabel(PRINT_ZOOM_TYPE) }],
      zooms: entries,
      problem,
      // The printer the client will actually print on (the chosen one when it is
      // installed, else the Windows default), the choice that is saved, and every
      // printer the Settings dropdown can offer.
      printer: printer.printer,
      printers: printer.printers,
      selectedPrinter: printer.selected,
      defaultPrinter: printer.defaultPrinter,
      requestedPrinter: printer.requested,
      printerProblem: printer.problem,
      paper: savedPaper,
      paperPending: Boolean(printer.printer && !savedPaper),
      diagnostics: { dir, files: listDiagnostics(dir, 10) },
    };
  } catch (err) {
    const message = (err && err.message) || String(err);
    appendLog("print", `settings could not be read: ${message}`);
    return { ok: false, error: message };
  }
});

// The paper of the printer the Settings tab is showing. Asked separately because
// the driver can take seconds to answer (src/paperSize.js): the page is already
// on screen and only this one value waits, blurred, until the reply.
ipcMain.handle("PrintPaper", async (event, printer) => {
  const name = String(printer == null ? "" : printer).trim();
  if (!name) return { ok: true, printer: "", paper: null };
  try {
    const paper = await paperFor(name);
    return { ok: true, printer: name, paper };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/**
 * Warm the printer cache (the installed printers, the default one, and the
 * paper of the printer documents go to) right after start. Best effort: the
 * result is only the cache entry the Settings tab and the first print reuse.
 */
async function warmPrinterPaper() {
  try {
    const info = await describePrinter(win && !win.isDestroyed() ? win.webContents : null);
    if (info.printer) await paperFor(info.printer);
  } catch (err) {
    appendLog("print", `printer warm-up stopped: ${(err && err.message) || err}`);
  }
}

// Choosing which installed printer documents go to (the Settings dropdown). An
// empty name clears the choice and returns to the Windows default printer. The
// name is checked against what is installed right now, so a stale or invented
// name cannot be stored; every print reads the store fresh (src/print.js).
ipcMain.handle("PrintPrinterSet", async (event, printer) => {
  const wanted = String(printer == null ? "" : printer).trim();
  let chosen = "";
  if (wanted) {
    const webContents = win && !win.isDestroyed() ? win.webContents : event.sender;
    const installed = await listPrinterNames(webContents);
    chosen = installed.find((name) => name.toLowerCase() === wanted.toLowerCase()) || "";
    if (!chosen) {
      const error = `The printer "${wanted}" is not installed on this computer`;
      appendLog("print", `printer choice refused: ${error}`);
      return { ok: false, error };
    }
  }
  const result = writePrinterChoice(PrinterFile(), chosen);
  if (!result.ok) {
    appendLog("print", `printer choice could not be saved: ${result.error}`);
    ErrorDiary.remember({ code: "printer-choice-failed", message: result.error });
    return { ok: false, error: result.error };
  }
  appendLog("print", chosen ? `printer choice: "${chosen}"` : "printer choice: system default");
  return { ok: true, printer: result.printer };
});

// Resetting is not destructive to anything but a number: the next print of that
// series asks for the zoom again (the store is read on every job, never cached).
ipcMain.handle("PrintZoomReset", (event, key) => {
  const target = String(key || "");
  const result = clearPrintZoom(ZoomFile(), target);
  if (!result.ok) {
    appendLog("print", `zoom reset failed: ${result.error}`);
    ErrorDiary.remember({ code: "zoom-reset-failed", message: result.error });
    return { ok: false, error: result.error };
  }
  appendLog("print", `zoom reset: ${result.removed.join(", ") || "nothing was set"}`);
  return { ok: true, removed: result.removed };
});

ipcMain.handle("DiagnosticsCollect", () => collectDiagnostics("manual", { force: true }));

ipcMain.handle("DiagnosticsReveal", async () => {
  try {
    const dir = DiagnosticsDir();
    fs.mkdirSync(dir, { recursive: true });
    const newest = listDiagnostics(dir, 1)[0];
    if (newest) shell.showItemInFolder(newest.file);
    else await shell.openPath(dir);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// Who is using this computer (common.js sends it once a page has a session), so a
// bundle says whose machine it came from - a name, never a password or a token.
ipcMain.on("ClientIdentify", (event, identity) => {
  const data = identity && typeof identity === "object" ? identity : {};
  clientIdentity = {
    username: String(data.username || ""),
    role: String(data.role || ""),
  };
});

// The zoom setup window (renderer/ZoomPage). Only that window may use them - the
// session check in src/zoomWindow.js refuses a broker page that calls them.
ipcMain.handle("ZoomSetup", (event) => zoomSetupState(event.sender));
ipcMain.handle("ZoomPreview", (event, layout) => previewZoom(event.sender, layout));

ipcMain.handle("ZoomSave", (event, layout) => {
  const result = saveZoom(event.sender, layout, ZoomFile());
  if (!result.ok) {
    appendLog("print", `zoom could not be saved: ${result.error}`);
    ErrorDiary.remember({ code: "zoom-save-failed", message: result.error });
    void collectDiagnostics("zoom-save-failed");
    return result;
  }
  appendLog(
    "print",
    `zoom saved: ${result.zoom} %` +
      (result.dx || result.dy ? ` (offset ${result.dx} %, ${result.dy} %)` : "")
  );
  return result;
});

ipcMain.handle("ZoomCancel", (event) => cancelZoom(event.sender));

ipcMain.on("ClientLog", (event, channel, message) => {
  appendLog(String(channel || "client"), String(message || ""));
});

// ---------------------------------------------------------------------------
// Scans folder (Desktop\Scans)
// ---------------------------------------------------------------------------
// A scan dropped into Desktop\Scans is read the way the office client's kiosk
// reads one: the picture is turned upright and cut to the certificate's outline
// (src/scanPrepare.js), the OCR engine built into Windows reads it (src/scans.js
// is that reader, ported from the kiosk), and the printed fields are mapped -
// plate, VIN, engine number, make, model, colour, capacity, power, owner.
//
// The scan's own paper copy is printed on the printer chosen in Settings, and
// the broker's request form is filled in from the fields with the scan itself
// attached. Nothing is sent: the broker reads the form over and presses Send.
const REQUEST_PAGE = "renderer/RequestPage/RequestPage.html";
// Nobody is signed in on these pages, so there is no form a scan could fill.
const SIGNED_OUT_PAGES = new Set([LOGIN_PAGE, "renderer/RegisterPage/RegisterPage.html"]);

const LogScan = (message) => appendLog("scans", String(message || ""));

// A logger in the shape src/scans.js and src/scanPrepare.js take (console-like),
// writing every line to userData/logs/network.log under the scans channel.
function scanLogger(...args) {
  const line = args
    .map((arg) => (arg && arg.message ? arg.message : typeof arg === "string" ? arg : String(arg)))
    .join(" ");
  LogScan(line);
}
const SCAN_LOG = { log: scanLogger, warn: scanLogger, error: scanLogger };

// What the next new-request form fills from: the read scan and its file. A scan
// read while the broker is on another page waits here until the request form
// takes it (ScansTake); one nobody takes is dropped.
const PENDING_SCAN_FILL_MS = 10 * 60 * 1000;
let pendingScanFill = null;
let scanWatcher = null;

const ScanDir = () => path.join(app.getPath("desktop"), "Scans");
// The scanner the broker chose in Settings (src/scannerChoice.js); read on
// every scan, never cached.
const ScannerFile = () => path.join(app.getPath("userData"), SCANNER_CHOICE_FILE);

/** The MIME type of a scan file, from its extension. */
function scanMimeType(name) {
  const extension = path.extname(String(name || "")).toLowerCase();
  if (extension === ".pdf") return "application/pdf";
  if (extension === ".png") return "image/png";
  if (extension === ".bmp") return "image/bmp";
  if (extension === ".tif" || extension === ".tiff") return "image/tiff";
  return "image/jpeg";
}

/**
 * Print the scan's own paper copy: the document the request carries - the
 * straightened, trimmed page the straightener made when it made one, the
 * scanned file itself otherwise. A failed print is logged, never thrown: the
 * form is still worth filling.
 */
async function printScanCopy(scan, attachment) {
  if (!attachment) return;
  const payload = {
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    base64: attachment.base64,
    printId: "scan",
  };
  try {
    const result = await printDocument(payload, { tag: "[Scan]", log: LogScan });
    LogScan(`"${scan.name}" scanned copy printed on "${result.printer || "the system default"}"`);
  } catch (err) {
    LogScan(`"${scan.name}" scanned copy was not printed: ${(err && err.message) || err}`);
  }
}

/**
 * Show the form a read scan is for. On the request page the page takes the
 * fill itself (ScanReady); on any other signed-in page the request page is
 * loaded and its init takes it. A scan read before sign-in fills nothing - the
 * paper copy has still been printed.
 */
function deliverScanFill() {
  if (!pendingScanFill || !win || win.isDestroyed()) return;
  if (SIGNED_OUT_PAGES.has(currentPage)) {
    LogScan(`"${pendingScanFill.name}" was read before sign-in; no form to fill`);
    pendingScanFill = null;
    return;
  }
  if (currentPage === REQUEST_PAGE) {
    win.webContents.send("ScanReady");
    return;
  }
  currentPage = REQUEST_PAGE;
  const loading = win.loadFile(path.join(app.getAppPath(), REQUEST_PAGE));
  // A page that fails to load is logged (as watchWindow does), never left as an
  // unhandled rejection in the main process.
  if (loading && typeof loading.catch === "function") {
    loading.catch((err) =>
      LogScan(`the request page did not load for "${pendingScanFill ? pendingScanFill.name : ""}": ${(err && err.message) || err}`)
    );
  }
}

// The request form asks for the scan waiting for it (renderer/preload.js ->
// ScansTake). Taken once: the form that gets it fills from it.
ipcMain.handle("ScansTake", () => {
  const pending = pendingScanFill;
  pendingScanFill = null;
  if (!pending) return null;
  if (Date.now() - pending.at > PENDING_SCAN_FILL_MS) {
    LogScan(`"${pending.name}" was not picked up in time; no form filled from it`);
    return null;
  }
  return pending;
});

/**
 * Tell the page waiting for a scan's form that it will not come (the board's
 * Scan button, which is showing "Reading the scan…"). The request page takes a
 * scan itself and a signed-out page has no form, so neither is told.
 */
function notifyScanFailed(name, error) {
  if (!win || win.isDestroyed()) return;
  if (currentPage === REQUEST_PAGE || SIGNED_OUT_PAGES.has(currentPage)) return;
  try {
    win.webContents.send("ScanFailed", { name: String(name || ""), error: String(error || "") });
  } catch (err) {
    // The window is closing: nothing to tell.
  }
}

/**
 * One scan has been read (src/scans.js): print its paper copy and hand the
 * fields, and the document that was printed, to the request form.
 *
 * The document the request carries IS the one that is printed: the page as the
 * straightener left it (upright, cut to the certificate's outline), so the
 * office receives the readable page and not a sideways photograph. A scan with
 * nothing to straighten (a PDF, a picture with no outline) travels as its own
 * file.
 */
async function HandleScanRead(scan) {
  let attachment = null;
  if (scan.picture) {
    const picture = Buffer.from(String(scan.picture), "base64");
    if (picture.length > 0) {
      attachment = {
        filename: `${path.parse(scan.name).name}.jpg`,
        mimeType: "image/jpeg",
        size: picture.length,
        base64: String(scan.picture),
      };
    }
  }
  if (!attachment) {
    try {
      const bytes = await fs.promises.readFile(scan.file);
      attachment = {
        filename: scan.name,
        mimeType: scanMimeType(scan.name),
        size: bytes.length,
        base64: bytes.toString("base64"),
      };
    } catch (err) {
      LogScan(`"${scan.name}" could not be read back for the request: ${(err && err.message) || err}`);
    }
  }
  const fields = Object.keys(scan.fields || {});
  LogScan(
    `"${scan.name}" read: ${fields.length} field(s)` +
      (fields.length ? ` (${fields.join(", ")})` : "") +
      (scan.unreadable ? " - no text found" : "") +
      (Array.isArray(scan.suspicious) && scan.suspicious.length
        ? `; check: ${scan.suspicious.join(", ")}`
        : "")
  );
  await printScanCopy(scan, attachment);
  if (!attachment) {
    LogScan(`"${scan.name}" fills no form: there is no document to print or attach`);
    notifyScanFailed(scan.name, "The scan carried no usable page.");
    return;
  }
  pendingScanFill = {
    at: Date.now(),
    name: scan.name,
    attachment,
    fields: { ...(scan.fields || {}) },
    suspicious: Array.isArray(scan.suspicious) ? [...scan.suspicious] : [],
    text: String(scan.text || ""),
  };
  deliverScanFill();
}

// The board's Scan button (renderer/RequestsPage -> ScansScan): one page from
// the flatbed scanner into Desktop\Scans. The watcher reads it like any new
// scan - the paper copy is printed, the request form opens filled - so the
// reply only says whether the page was acquired. The scanner is the one chosen
// in Settings, read fresh on every press (src/scannerChoice.js); "" is the
// first flatbed scanner.
ipcMain.handle("ScansScan", async () => {
  const { scanner } = readScannerChoice(ScannerFile());
  const result = await scanFlatbedInto(ScanDir(), { scanner, log: SCAN_LOG });
  if (!result || result.ok !== true) {
    return { ok: false, error: (result && result.error) || "The scan failed." };
  }
  LogScan(`"${result.name}" acquired from the scanner at ${result.dpi} dpi; waiting to be read`);
  return { ok: true, name: result.name };
});

// The Settings tab: the scanners on this computer and which one the Scan button
// uses. The list is read fresh every time it is asked for - a scanner is
// plugged in or out while the client runs - and can take a second (PowerShell),
// so the page draws the rest of Settings first and fills this row in when the
// answer arrives.
ipcMain.handle("ScanSettings", async () => {
  const { scanner, problem } = readScannerChoice(ScannerFile());
  try {
    const scanners = await listScanners();
    return { ok: true, scanners, selected: scanner, problem, listProblem: "" };
  } catch (err) {
    // The saved choice still counts: the row can say what is stored even when
    // no scanner answered (none plugged in, a scanner driver that fell over).
    const message = (err && err.message) || String(err);
    return { ok: true, scanners: [], selected: scanner, problem, listProblem: message };
  }
});

// Choosing the scanner the Scan button uses (the Settings dropdown). An empty
// id clears the choice and returns to the first flatbed scanner. The id is
// checked against the scanners connected right now, so a stale or invented id
// cannot be stored; every scan reads the store fresh.
ipcMain.handle("ScanScannerSet", async (event, id) => {
  const wanted = String(id == null ? "" : id).trim();
  let chosen = "";
  if (wanted) {
    let present = [];
    try {
      present = await listScanners();
    } catch (err) {
      present = [];
    }
    chosen = present.some((scanner) => scanner && scanner.id === wanted) ? wanted : "";
    if (!chosen) {
      const error = `The scanner "${wanted}" is not connected to this computer`;
      LogScan(`scanner choice refused: ${error}`);
      return { ok: false, error };
    }
  }
  const result = writeScannerChoice(ScannerFile(), chosen);
  if (!result.ok) {
    LogScan(`scanner choice could not be saved: ${result.error}`);
    return { ok: false, error: result.error };
  }
  LogScan(
    chosen
      ? `scanner chosen: ${chosen}`
      : "scanner choice cleared: the first flatbed scanner"
  );
  return { ok: true, scanner: chosen };
});

/**
 * Watch Desktop\Scans for new scans. The folder is created when it is missing -
 * the scanner writes there - and the OCR engine is asked for the Turkish
 * language pack once (Windows shows its own prompt when it has to be
 * installed). A failure to watch is logged: the rest of the client carries on.
 */
function SetupScans() {
  try {
    const prepare = createScanPreparer({
      nativeImage,
      log: SCAN_LOG,
      recognize: (file, options) => recognizeFile(file, options),
    });
    scanWatcher = new ScanWatcher({
      dir: ScanDir(),
      // The recognised text is not written next to the folder: the fields it
      // gave the form are in the log (userData/logs/network.log, channel scans).
      outFile: null,
      log: SCAN_LOG,
      // A scan made moments before the app finished starting is still read;
      // anything older was already in the folder and is not a new scan.
      startupGraceMs: 2 * 60 * 1000,
      prepare,
      onScan: (scan) => void HandleScanRead(scan),
      onError: (info) => {
        const error = info.error || "unknown error";
        LogScan(`"${info.name}" could not be read: ${error}`);
        notifyScanFailed(info.name, error);
      },
    });
    scanWatcher.start();
    LogScan(`watching ${ScanDir()}`);
  } catch (err) {
    LogScan(`the scans folder could not be watched: ${(err && err.message) || err}`);
  }
  ensureOcrLanguages({ log: SCAN_LOG }).catch((err) =>
    LogScan(`the OCR language packs could not be checked: ${(err && err.message) || err}`)
  );
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  // Nothing in this client needs the camera, the microphone or a location.
  try {
    session.defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback) => callback(false)
    );
  } catch (err) {
    console.warn("Could not install the permission handler:", err);
  }

  clearPrintTemp();
  // What earlier runs learned about the printers' paper (src/paperSize.js).
  usePaperStore(PaperFile());
  // The zoom window's preview files, if a run was killed with the window open.
  clearZoomTemp();
  // A published release installs itself in the background; the strip on every
  // page reports the download (see SetupAutoUpdater above).
  SetupAutoUpdater();
  createWindow();
  // Desktop\Scans: a new scan is read, printed and fills the request form
  // (see the Scans folder section above).
  SetupScans();

  // Read the printer and its paper in the background, so the first Settings open
  // and the first print find them cached instead of waiting for the driver.
  setImmediate(() => void warmPrinterPaper());

  // BROKER_ZOOM_DEMO: look at the zoom setup window without a request behind it.
  setImmediate(() => void openZoomDemo());

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// ---------------------------------------------------------------------------
// Auto-update: download state + banner
// ---------------------------------------------------------------------------
// electron-updater downloads a new release in the background (autoDownload is
// on). The renderer draws a strip along the top of the window with the live
// percentage and, once the download has finished, the "Restart now / Later"
// buttons - the same banner the office client shows, so a broker who also uses
// it recognises it.
//
// The state lives here, not in a page: every page change destroys the renderer,
// so a freshly loaded page asks for the current state (UpdateGetState) and then
// follows the broadcasts.
const UpdateState = {
  phase: "idle", // "idle" | "downloading" | "ready"
  version: null, // release being downloaded / waiting to be installed
  percent: null, // 0-100; null while the total size is still unknown
  transferred: 0,
  total: 0,
  bytesPerSecond: 0,
  demo: false, // set by BROKER_UPDATE_DEMO, see SetupUpdateDemo below
  dismissedVersion: null, // the broker chose "Later" for this version
};

const UpdateStateSnapshot = () => ({
  phase: UpdateState.phase,
  version: UpdateState.version,
  percent: UpdateState.percent,
  transferred: UpdateState.transferred,
  total: UpdateState.total,
  bytesPerSecond: UpdateState.bytesPerSecond,
  demo: UpdateState.demo,
});

// Push a payload to every open window (the banner lives on each page).
const BroadcastToWindows = (channel, payload) => {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
};

// Merge a patch into the state and push it to every open window.
const SetUpdateState = (patch) => {
  Object.assign(UpdateState, patch);
  BroadcastToWindows("UpdateState", UpdateStateSnapshot());
};

// Unpackaged builds never download a release, so during `npm start` the banner
// would never appear. BROKER_UPDATE_DEMO=1 walks the real states (0 -> 100 %
// and then "ready") with a fake version, so the look can be checked without
// publishing anything; its buttons are inert.
const SetupUpdateDemo = () => {
  const version = `${APP_VERSION}-demo`;
  UpdateState.demo = true;
  let percent = 0;
  SetUpdateState({
    phase: "downloading",
    version,
    percent: 0,
    transferred: 0,
    total: 0,
    bytesPerSecond: 0,
  });
  const timer = setInterval(() => {
    percent = Math.min(100, percent + 4);
    SetUpdateState({
      percent,
      transferred: percent,
      total: 100,
      bytesPerSecond: 1250 * 1024,
    });
    if (percent >= 100) {
      clearInterval(timer);
      SetUpdateState({ phase: "ready" });
    }
  }, 400);
  console.log(`Auto-update: DEMO mode, simulating version ${version}.`);
};

// Auto-update from GitHub Releases. Only runs in the packaged app, but the IPC
// handlers are registered on every build so the renderer can always ask for the
// state (an unpackaged build simply never leaves "idle").
const SetupAutoUpdater = () => {
  ipcMain.handle("UpdateGetState", () => UpdateStateSnapshot());

  // "Restart now" in the banner. The reply is returned before the restart so
  // the renderer can still report a failure.
  ipcMain.handle("UpdateInstall", () => {
    if (UpdateState.phase !== "ready") return { ok: false, error: "not-ready" };
    // The demo has no downloaded installer behind it.
    if (UpdateState.demo) return { ok: false, error: "demo" };
    appendLog("update", "restarting to install the downloaded release");
    setImmediate(() => autoUpdater.quitAndInstall());
    return { ok: true };
  });

  // "Later" in the banner: take it off the screen for this version.
  // autoInstallOnAppQuit then installs the update the next time the app closes,
  // and a newer release asks again.
  ipcMain.handle("UpdateDismiss", () => {
    UpdateState.dismissedVersion = UpdateState.version;
    SetUpdateState({ phase: "idle" });
    return { ok: true };
  });

  if (!app.isPackaged) {
    if (process.env.BROKER_UPDATE_DEMO === "1") SetupUpdateDemo();
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  // Every lifecycle step also goes to userData/logs/network.log, so "is the
  // update working?" can be answered from the machine that has the problem.
  autoUpdater.on("checking-for-update", () => {
    console.log("Auto-update: checking for updates…");
    appendLog("update", "checking for updates");
  });
  autoUpdater.on("update-available", (info) => {
    console.log(`Auto-update: version ${info.version} available, downloading…`);
    appendLog("update", `version ${info.version} available, downloading`);
    // "Later" was chosen for exactly this release: keep it off the screen.
    if (UpdateState.dismissedVersion === info.version) return;
    SetUpdateState({
      phase: "downloading",
      version: info.version,
      percent: 0,
      transferred: 0,
      total: 0,
      bytesPerSecond: 0,
    });
  });
  autoUpdater.on("update-not-available", () => {
    console.log("Auto-update: already up to date.");
    appendLog("update", "already up to date");
  });

  // The progress event fires for every chunk; the banner only needs a few
  // updates per second (its CSS keeps the line moving in between), so the
  // broadcasts are throttled. The final 100 % is always sent.
  let lastProgressAt = 0;
  autoUpdater.on("download-progress", (progress) => {
    const total = Number(progress && progress.total) || 0;
    const transferred = Number(progress && progress.transferred) || 0;
    const reported = Number(progress && progress.percent);
    const percent = Number.isFinite(reported)
      ? reported
      : total > 0
        ? (transferred / total) * 100
        : null;
    const rounded =
      percent === null ? null : Math.max(0, Math.min(100, Math.round(percent)));
    const now = Date.now();
    if (rounded !== 100 && now - lastProgressAt < 250) return;
    lastProgressAt = now;
    SetUpdateState({
      phase: "downloading",
      percent: rounded,
      transferred,
      total,
      bytesPerSecond: Number(progress && progress.bytesPerSecond) || 0,
    });
  });

  autoUpdater.on("error", (err) => {
    console.error("Auto-update error:", err);
    appendLog("update", `error: ${(err && err.message) || err}`);
    // Never leave the banner stuck at "downloading 37 %": an error that stops
    // the download takes it off the screen.
    if (UpdateState.phase === "downloading") SetUpdateState({ phase: "idle" });
  });

  // The download has finished: the banner turns into the "Restart now / Later"
  // prompt. A periodic re-check re-emits this event for the cached download, so
  // "Later" is remembered per version and a newer release asks again.
  autoUpdater.on("update-downloaded", (info) => {
    console.log(`Auto-update: version ${info.version} downloaded.`);
    appendLog("update", `version ${info.version} downloaded`);
    if (info.version === UpdateState.dismissedVersion) return;
    SetUpdateState({ phase: "ready", version: info.version, percent: 100 });
  });

  // Check for new releases while the app keeps running, so a broker does not
  // have to restart the window just to discover that an update is live. One
  // check an hour is enough: a published release stays published, and the
  // focus/resume checks below catch the moment the broker comes back to the app.
  const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // hourly background poll
  const MIN_CHECK_GAP_MS = 60 * 1000; // throttle for focus/resume triggers
  let checking = false;
  let lastCheckAt = 0;

  const check = async () => {
    if (checking) return;
    checking = true;
    lastCheckAt = Date.now();
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // Already logged by the "error" listener above.
    } finally {
      checking = false;
    }
  };

  // Extra checks on window focus / wake-from-sleep, throttled so they never
  // hammer the release server.
  const checkIfStale = () => {
    if (Date.now() - lastCheckAt >= MIN_CHECK_GAP_MS) check();
  };

  check();
  setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  app.on("browser-window-focus", checkIfStale);
  // Timers do not run while the PC sleeps; check as soon as it wakes up.
  powerMonitor.on("resume", checkIfStale);
  powerMonitor.on("unlock-screen", checkIfStale);
};

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// A setup window left open must not keep the process alive, and its temp preview
// must not be left behind.
app.on("before-quit", () => {
  closeZoomSetup();
});
