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
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  safeStorage,
  session,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import https from "node:https";
import dnsLookup from "node:dns";
import electronUpdater from "electron-updater";
import { API } from "./config.js";
import { printDocument, clearPrintTemp } from "./print.js";
import { buildXlsx, exportFileName } from "./xlsx.js";
import {
  readRememberedLogin,
  writeRememberedLogin,
  forgetRememberedLogin,
} from "./loginStore.js";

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

  win.loadFile(path.join(app.getAppPath(), "renderer", "LoginPage", "index.html"));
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
  win.loadFile(path.join(app.getAppPath(), target));
});

// Silent printing of one document (see src/print.js).
ipcMain.handle("PrintDocument", async (event, file) => {
  try {
    await printDocument(file, "[PrintDocument]");
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      code: (err && err.code) || null,
      error: (err && err.message) || String(err),
    };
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

ipcMain.on("ClientLog", (event, channel, message) => {
  appendLog(String(channel || "client"), String(message || ""));
});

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
  // A published release installs itself in the background; the strip on every
  // page reports the download (see SetupAutoUpdater above).
  SetupAutoUpdater();
  createWindow();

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

