"use strict";
// The bridge between the window and the main process.
//
// Only what the broker pages actually need: the API host (read from
// src/config.js through the command line arguments main.js passes down), page
// navigation restricted by the main process, silent printing and the two
// diagnostics helpers the login form uses.

const { ipcRenderer, contextBridge } = require("electron");

const ArgValue = (prefix) => {
  const hit = (process.argv || []).find((arg) => String(arg).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length) : "";
};

const API_BASE = ArgValue("--api-base=");
const WS_URL = ArgValue("--ws-url=");

contextBridge.exposeInMainWorld("bridge", {
  // renderer/common.js reads these as API_BASE / WS_URL.
  ApiBase: API_BASE,
  WsUrl: WS_URL,

  // Navigate to one of this client's own pages (the main process refuses
  // anything that is not in its allow-list).
  LoadNewPage: (page) => {
    ipcRenderer.send("LoadPage", page);
  },

  // Print one document silently on the default printer.
  // file: { filename, mimeType, base64 }
  PrintDocument: (file) => ipcRenderer.invoke("PrintDocument", file),

  // "Excel export" on the History tab: the table the page is showing, saved as
  // an .xlsx the main process builds and writes (src/xlsx.js). The reply is
  // { ok: true, path } / { ok: false, canceled: true } / { ok: false, error }.
  ExportExcel: (payload) => ipcRenderer.invoke("ExportExcel", payload),

  // Timed GET /ping from the main process (DNS/connect/TLS/first byte), used to
  // explain a failed login.
  DiagnoseServer: () => ipcRenderer.invoke("ServerDiagnose"),

  // "Remember login details". The credentials are encrypted and kept by the main
  // process (Electron safeStorage - DPAPI on Windows, tied to the Windows
  // account); the window only asks for them back, so the password is never
  // stored in localStorage.
  LoadRememberedLogin: () => ipcRenderer.invoke("LoadRememberedLogin"),
  SaveRememberedLogin: (username, password) =>
    ipcRenderer.invoke("SaveRememberedLogin", { username, password }),
  ForgetRememberedLogin: () => ipcRenderer.invoke("ForgetRememberedLogin"),

  // Auto-update banner. The download state is owned by the main process (a page
  // change destroys this renderer), so a page asks for it once it has loaded and
  // then follows the broadcasts. See SetupAutoUpdater in src/main.js.
  UpdateGetState: () => ipcRenderer.invoke("UpdateGetState"),
  UpdateInstall: () => ipcRenderer.invoke("UpdateInstall"),
  UpdateDismiss: () => ipcRenderer.invoke("UpdateDismiss"),
  OnUpdateState: (callback) => {
    const listener = (event, state) => callback(state);
    ipcRenderer.on("UpdateState", listener);
    return () => ipcRenderer.removeListener("UpdateState", listener);
  },

  // Append one line to userData/logs/network.log.
  LogEvent: (channel, message) =>
    ipcRenderer.send("ClientLog", String(channel || "client"), String(message || "")),
});
