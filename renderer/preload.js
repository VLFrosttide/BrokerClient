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

  // Print one document silently on the printer chosen in Settings (or the
  // Windows default printer when none is chosen).
  // file: { filename, mimeType, base64 }
  PrintDocument: (file) => ipcRenderer.invoke("PrintDocument", file),

  // Save one document on this computer - the "Save" half of a document row:
  // the main process opens the normal Windows save dialog and writes the bytes
  // the page fetched. The reply is { ok: true, path } / { ok: false, canceled }
  // / { ok: false, error }.
  // file: { filename, mimeType, base64 }
  SaveDocument: (file) => ipcRenderer.invoke("SaveDocument", file),

  // The outcome of a print that was waiting for the broker to set the zoom
  // (see src/printZoom.js): main.js sends it once the document really printed.
  // payload: { printId, ok, printer, confirmed, error }
  OnPrintResult: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on("PrintResult", listener);
    return () => ipcRenderer.removeListener("PrintResult", listener);
  },

  // The Settings tab: what this computer has calibrated for printing, and the
  // diagnostics file (src/printZoom.js, src/diagnostics.js).
  PrintSettings: () => ipcRenderer.invoke("PrintSettings"),
  // The paper of the printer the Settings tab is showing. A separate, slower
  // call: the driver's answer can take seconds (src/paperSize.js), so the page
  // draws everything else at once and blurs only this value until it arrives.
  PrintPaper: (printer) => ipcRenderer.invoke("PrintPaper", printer),
  PrintZoomReset: (key) => ipcRenderer.invoke("PrintZoomReset", key),
  // Choose the printer this computer prints on; "" means the Windows default.
  PrintPrinterSet: (printer) => ipcRenderer.invoke("PrintPrinterSet", printer),
  DiagnosticsCollect: () => ipcRenderer.invoke("DiagnosticsCollect"),
  DiagnosticsReveal: () => ipcRenderer.invoke("DiagnosticsReveal"),

  // The zoom setup window (renderer/ZoomPage). The main process refuses these
  // from any other window, so a broker page cannot write a zoom by hand.
  ZoomSetup: () => ipcRenderer.invoke("ZoomSetup"),
  ZoomPreview: (percent) => ipcRenderer.invoke("ZoomPreview", percent),
  ZoomSave: (percent) => ipcRenderer.invoke("ZoomSave", percent),
  ZoomCancel: () => ipcRenderer.invoke("ZoomCancel"),

  // "Excel export" on the History tab: the table the page is showing, saved as
  // an .xlsx the main process builds and writes (src/xlsx.js). The reply is
  // { ok: true, path } / { ok: false, canceled: true } / { ok: false, error }.
  ExportExcel: (payload) => ipcRenderer.invoke("ExportExcel", payload),

  // Card payments on the History tab: open the hosted Stripe Checkout page in
  // the system browser. The main process only accepts a real
  // https://checkout.stripe.com/c/pay/... URL (src/externalUrl.js).
  OpenCheckout: (url) => ipcRenderer.invoke("OpenCheckout", url),
  // Put a payment link on the clipboard ("Copy link").
  CopyText: (text) => ipcRenderer.invoke("CopyText", text),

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

  // A scan read from Desktop\Scans waiting to fill the request form
  // ({ name, mimeType, size, base64, fields, suspicious, text }), or null. Taken
  // once: the main process forgets it as it is handed over. Main sends
  // "ScanReady" when the scan arrived while this page was already open.
  ScansTake: () => ipcRenderer.invoke("ScansTake"),
  OnScanReady: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("ScanReady", listener);
    return () => ipcRenderer.removeListener("ScanReady", listener);
  },
  // The board's Scan button: one page from the flatbed scanner into
  // Desktop\Scans. The reply is { ok: true, name } once the page is acquired (the
  // form arrives on its own, through main -> the request page), or
  // { ok: false, error }.
  ScansScan: () => ipcRenderer.invoke("ScansScan"),
  // The Settings tab: the scanners on this computer and which one the Scan
  // button uses ("" = the first flatbed scanner).
  ScanSettings: () => ipcRenderer.invoke("ScanSettings"),
  ScanScannerSet: (id) => ipcRenderer.invoke("ScanScannerSet", id),
  // A scan that was acquired but could not be read (main.js -> SetupScans): the
  // board stops waiting for a form that is not coming.
  OnScanFailed: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on("ScanFailed", listener);
    return () => ipcRenderer.removeListener("ScanFailed", listener);
  },

  // Who is using this window, so a diagnostics bundle (src/diagnostics.js) says
  // whose computer it came from. A name and a role - never a password or a token.
  Identify: (username, role) =>
    ipcRenderer.send("ClientIdentify", {
      username: String(username || ""),
      role: String(role || ""),
    }),
});
