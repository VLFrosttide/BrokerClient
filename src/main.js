"use strict";
// BrokerClient - the broker's desktop window.
//
// One window, two pages: the login form and the requests dashboard. The window
// may only load the pages listed in src/config.js (ALLOWED_PAGES), so nothing in
// this client can be pointed at an office-client page even by a bug in the
// renderer. Everything else it needs - the API host, the CSP - also comes from
// config.js, which is the only file that names the server.

import { app, BrowserWindow, ipcMain, Menu, safeStorage, session } from "electron";
import path from "node:path";
import fs from "node:fs";
import https from "node:https";
import dnsLookup from "node:dns";
import { API } from "./config.js";
import { printDocument, clearPrintTemp } from "./print.js";
import {
  readRememberedLogin,
  writeRememberedLogin,
  forgetRememberedLogin,
} from "./loginStore.js";

let win = null;
const PreloadPath = path.join(app.getAppPath(), "renderer", "preload.js");
const LogDir = () => path.join(app.getPath("userData"), "logs");
const LogFile = () => path.join(LogDir(), "network.log");

console.log(`[API] Using ${API.apiBase} (WebSocket ${API.wsUrl})`);

// A packaged build and a development run keep separate profiles, so they can
// run side by side without fighting over one Chromium cache.
if (!app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "Broker (dev)"));
}

const HasSingleInstanceLock = app.requestSingleInstanceLock();
if (!HasSingleInstanceLock) {
  app.quit();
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
    title: "Broker",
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

// The remembered login details of the login form.
ipcMain.handle("LoadRememberedLogin", () =>
  readRememberedLogin(LoginFile(), safeStorage)
);

ipcMain.handle("SaveRememberedLogin", (event, credentials) => {
  const data = credentials || {};
  const result = writeRememberedLogin(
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
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

