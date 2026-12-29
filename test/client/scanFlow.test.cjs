"use strict";

// Node test for the Scans folder flow of the broker client: a scan dropped into
// Desktop\Scans is read (src/scans.js, src/scanPrepare.js - the office client's
// kiosk reader), its paper copy is printed and the request form is filled from
// it (renderer/requestScanFill.js + renderer/RequestPage).
//
// The pure mapping runs in its own test (requestScanFill.test.cjs); this one
// checks the wiring on the REAL sources, the way the other tests in this suite
// do for code that cannot run without Electron.
//
// Run with:  node test/client/scanFlow.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const MAIN = read("src/main.js");
const PREPARE = read("src/scanPrepare.js");
const PRELOAD = read("renderer/preload.js");
const PAGE_JS = read("renderer/RequestPage/RequestPage.js");
const PAGE_HTML = read("renderer/RequestPage/RequestPage.html");
const BOARD_JS = read("renderer/RequestsPage/RequestsPage.js");
const BOARD_CSS = read("renderer/RequestsPage/RequestsPage.css");
const COMMON = read("renderer/common.js");

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}\n", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

// The request page's form builder is one long function: its scan helper is
// sliced out by its own markers instead.
function slice(source, from, to) {
  const start = source.indexOf(from);
  ok(start >= 0, `"${from}" not found`);
  const end = source.indexOf(to, start + from.length);
  ok(end >= 0, `"${to}" not found after "${from}"`);
  return source.slice(start, end);
}

(async () => {
  // -------------------------------------------------------------------------
  // The reader (src/scans.js) and the straightener (src/scanPrepare.js)
  // -------------------------------------------------------------------------

  await check("the scans module is the kiosk reader, flatbed acquisition included", async () => {
    const scans = await import(pathToFileURL(path.join(ROOT, "src", "scans.js")).href);
    for (const name of [
      "ScanWatcher",
      "recognizeFile",
      "scanRecord",
      "ensureOcrLanguages",
      "scanFlatbedInto",
      "listScanners",
    ]) {
      ok(typeof scans[name] === "function", `${name} is exported`);
    }
    ok(scans.SCAN_EXTENSIONS.has(".jpg") && scans.SCAN_EXTENSIONS.has(".pdf"), "the file types");
    eq(scans.OCR_LANGUAGES.tr, "tr-TR", "the certificate's language");
    eq(scans.SCAN_DPI, 200, "the flatbed is asked for 200 dpi");
    eq(scans.WIA_SCANNER_PREFIX, "wia:", "the WIA fallback's device prefix");
    const record = scans.scanRecord([
      {
        texts: [
          {
            text: "PLAKA\n34 CGR 718",
            lines: [
              {
                text: "PLAKA",
                words: [{ text: "PLAKA", x: 10, y: 10, width: 40, height: 12 }],
              },
            ],
          },
        ],
      },
    ]);
    ok(record && typeof record.fields === "object", "a read page still gives a record");
  });

  await check("the straightener takes nativeImage and the logger as arguments", () => {
    ok(PREPARE.includes("export function createScanPreparer("), "a factory, no Electron import");
    ok(!/from "electron"/.test(PREPARE), "src/scanPrepare.js does not import Electron");
    ok(PREPARE.includes('from "./scans.js"'), "it reads through the scans module");
    ok(PREPARE.includes("readLeftPanel(") && PREPARE.includes("readRightPanel("), "the panels");
  });

  // -------------------------------------------------------------------------
  // Main: the folder, the print and the hand-over
  // -------------------------------------------------------------------------

  await check("main.js starts the scans folder watcher at startup", () => {
    const scansImport = /import \{([\s\S]*?)\} from "\.\/scans\.js"/.exec(MAIN);
    ok(scansImport, "the reader is imported");
    for (const name of [
      "ScanWatcher",
      "ensureOcrLanguages",
      "recognizeFile",
      "scanFlatbedInto",
      "listScanners",
    ]) {
      ok(scansImport[1].includes(name), `${name} is imported`);
    }
    ok(
      /import \{ createScanPreparer \} from "\.\/scanPrepare\.js"/.test(MAIN),
      "the straightener"
    );
    ok(
      /app\.whenReady\(\)\.then\(\(\) => \{[\s\S]*?SetupScans\(\);/.test(MAIN),
      "SetupScans runs when the app is ready"
    );
    const setup = functionBody(MAIN, "SetupScans");
    ok(setup.includes("new ScanWatcher("), "the watcher is built");
    ok(setup.includes("dir: ScanDir()"), "watching the Scans folder");
    ok(setup.includes("outFile: null"), "no text file is written beside the folder");
    ok(setup.includes("startupGraceMs:"), "a scan made at startup is still read");
    ok(setup.includes("prepare,"), "the picture is straightened before the read");
    ok(setup.includes("onScan: (scan) => void HandleScanRead(scan)"), "a read scan is handled");
    ok(setup.includes("ensureOcrLanguages("), "the Turkish pack is checked");
    ok(
      /const ScanDir = \(\) => path\.join\(app\.getPath\("desktop"\), "Scans"\)/.test(MAIN),
      "Desktop\\Scans is the folder"
    );
  });

  await check("main.js prints the document the request will carry", () => {
    const print = functionBody(MAIN, "printScanCopy");
    ok(print.includes("printDocument("), "the client's own print path");
    ok(print.includes("attachment.filename"), "named for the file that is attached");
    ok(print.includes("attachment.base64"), "the straightened page when there is one");
    ok(!print.includes("throw"), "a failed print never stops the form being filled");
  });

  await check("the attachment is the straightened, trimmed page - the one printed", () => {
    const handle = functionBody(MAIN, "HandleScanRead");
    ok(handle.includes("if (scan.picture)"), "the straightener's picture wins");
    ok(
      handle.includes("Buffer.from(String(scan.picture), \"base64\")"),
      "the picture is measured as bytes"
    );
    ok(
      handle.includes('filename: `${path.parse(scan.name).name}.jpg`'),
      "attached under the scan's own name, as the JPEG it is"
    );
    ok(handle.includes('mimeType: "image/jpeg"'), "the picture's own type");
    ok(handle.includes("fs.promises.readFile(scan.file)"), "the scanned file otherwise");
    ok(handle.includes("await printScanCopy(scan, attachment)"), "the paper copy is printed");
    ok(handle.includes("pendingScanFill = {"), "it waits for the form");
    ok(handle.includes("fields: { ...(scan.fields || {}) }"), "with the read fields");
    ok(handle.includes("attachment,"), "and the document to attach");
    ok(handle.includes("deliverScanFill()"), "the form is shown");
  });

  await check("the board's Scan button takes one page from the flatbed", () => {
    const start = MAIN.indexOf('ipcMain.handle("ScansScan"');
    ok(start >= 0, "the handler is registered");
    const body = MAIN.slice(start, MAIN.indexOf("\n});", start) + 4);
    ok(body.includes("scanFlatbedInto(ScanDir()"), "its page lands in Desktop\\Scans");
    ok(body.includes("{ scanner, log: SCAN_LOG }"), "on the scanner chosen in Settings");
    ok(body.includes("{ ok: false, error:"), "a scanner that failed says why");
    ok(body.includes("{ ok: true, name: result.name }"), "and the page says it arrived");
  });

  await check("a scan that cannot be read tells the page waiting for it", () => {
    const notify = functionBody(MAIN, "notifyScanFailed");
    ok(notify.includes('win.webContents.send("ScanFailed"'), "the board is told");
    ok(notify.includes("currentPage === REQUEST_PAGE"), "the request page takes a scan itself");
    ok(notify.includes("SIGNED_OUT_PAGES.has(currentPage)"), "a signed-out page has no form");
    ok(notify.includes("isDestroyed()"), "a closed window is left alone");
    const setup = functionBody(MAIN, "SetupScans");
    ok(setup.includes("notifyScanFailed(info.name, error)"), "a read that failed is reported");
    const handle = functionBody(MAIN, "HandleScanRead");
    ok(handle.includes("notifyScanFailed(scan.name"), "and so is a scan with no usable page");
  });

  await check("the form is shown: loaded, or announced when it is already open", () => {
    const deliver = functionBody(MAIN, "deliverScanFill");
    ok(deliver.includes("SIGNED_OUT_PAGES.has(currentPage)"), "nobody signed in, no form");
    ok(deliver.includes('win.webContents.send("ScanReady")'), "an open request page is told");
    ok(deliver.includes("win.loadFile(path.join(app.getAppPath(), REQUEST_PAGE))"), "or loaded");
    ok(
      /const REQUEST_PAGE = "renderer\/RequestPage\/RequestPage\.html"/.test(MAIN),
      "the request page is the one loaded"
    );
  });

  await check("ScansTake hands the scan over once and forgets it", () => {
    const start = MAIN.indexOf('ipcMain.handle("ScansTake"');
    ok(start >= 0, "the handler is registered");
    const body = MAIN.slice(start, MAIN.indexOf("\n});", start) + 4);
    ok(body.includes("const pending = pendingScanFill;"), "the waiting scan is taken");
    ok(body.includes("pendingScanFill = null;"), "and forgotten");
    ok(body.includes("PENDING_SCAN_FILL_MS"), "one nobody took expires");
    ok(body.includes("return pending;"), "what was waiting goes back");
  });

  // -------------------------------------------------------------------------
  // The bridge and the request page
  // -------------------------------------------------------------------------

  await check("preload.js exposes the scan hand-over", () => {
    ok(
      /ScansTake:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ScansTake"\)/.test(PRELOAD),
      "ScansTake"
    );
    ok(
      /OnScanReady:\s*\(callback\)\s*=>\s*\{[\s\S]*?ipcRenderer\.on\("ScanReady", listener\)/.test(
        PRELOAD
      ),
      "OnScanReady"
    );
    ok(
      /ScansScan:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ScansScan"\)/.test(PRELOAD),
      "ScansScan (the board's Scan button)"
    );
    ok(
      /OnScanFailed:\s*\(callback\)\s*=>\s*\{[\s\S]*?ipcRenderer\.on\("ScanFailed", listener\)/.test(
        PRELOAD
      ),
      "OnScanFailed"
    );
  });

  await check("the board carries a Scan button beside New request", () => {
    const render = functionBody(BOARD_JS, "render");
    ok(render.includes('class: "secondary scan-action"'), "the button");
    ok(render.includes('t("requests.scan")'), "its label");
    ok(render.includes("scanDocument()"), "pressing it scans");
    ok(
      render.indexOf("scan-action") < render.indexOf('class: "primary-action"'),
      "Scan comes before New request"
    );
    const scan = functionBody(BOARD_JS, "scanDocument");
    ok(scan.includes("window.bridge.ScansScan()"), "through the bridge");
    ok(scan.includes('t("requests.scanning")'), "it says the scanner is working");
    ok(scan.includes('t("requests.scanReading")'), "then that the scan is being read");
    ok(scan.includes("scanButtonNode.disabled") || scan.includes("setScanBusy("), "it cannot be pressed twice");
    ok(scan.includes('t("requests.scanFailed")'), "a scanner that failed says so");
    const failed = functionBody(BOARD_JS, "scanReadFailed");
    ok(failed.includes("setScanBusy(false"), "a scan that cannot be read gives the button back");
    ok(failed.includes('t("requests.scanFailed")'), "with the reason");
    const init = functionBody(BOARD_JS, "init");
    ok(init.includes("OnScanFailed("), "the board hears the failure");
    ok(/\.scan-action\s*\{/.test(BOARD_CSS), "the button has a rule of its own");
    ok(/\.scan-action\[disabled\]\s*\{/.test(BOARD_CSS), "and one for while it works");
  });

  await check("the request page loads the mapping before its own script", () => {
    const fill = PAGE_HTML.indexOf('<script src="../requestScanFill.js" defer></script>');
    const page = PAGE_HTML.indexOf('<script src="RequestPage.js" defer></script>');
    ok(fill >= 0, "requestScanFill.js is loaded");
    ok(page > fill, "and before the page that uses it");
    ok(
      PAGE_HTML.indexOf('<script src="../requestFields.js" defer></script>') < fill,
      "after the form model it reads"
    );
  });

  await check("the page takes a waiting scan into a new request", () => {
    const init = functionBody(PAGE_JS, "init");
    ok(init.includes("takeRequestPageTarget()"), "an opened request still wins");
    ok(init.includes('state.mode = "new"'), "a new request without one");
    ok(init.includes("window.bridge.OnScanReady("), "a scan arriving now is heard");
    ok(init.includes("takeScanPrefill().then("), "a scan waiting in main is taken");
    ok(
      /takeScanPrefill\(\)\.then\(\(prefill\) => \{[\s\S]*?if \(prefill\) applyScanPrefill\(prefill\);\s*else render\(\);/.test(
        init
      ),
      "the form renders from the scan, or empty"
    );
    const take = functionBody(PAGE_JS, "takeScanPrefill");
    ok(take.includes("window.bridge") && take.includes(".ScansTake()"), "through the bridge");
    ok(take.includes(".catch(() => null)"), "a bridge failure is not a crash");
  });

  await check("a scan fills the express form and lets the old page go", () => {
    const apply = functionBody(PAGE_JS, "applyScanPrefill");
    ok(apply.includes("releaseClaim()"), "the old request's lease is given back");
    ok(apply.includes('state.mode = "new"'), "a new request");
    ok(apply.includes("state.request = null"), "not the old one");
    ok(apply.includes("state.requestMode = REQUEST_MODE_EXPRESS"), "the express form");
    ok(apply.includes("state.scanPrefill = prefill"), "handed to the render");
    ok(apply.includes('t("requests.form.scanFilled")'), "the broker is told");
    ok(apply.includes('t("requests.form.scanCheck")'), "and what to look over");
  });

  await check("a scan arriving over unsent work asks first", () => {
    const ready = functionBody(PAGE_JS, "handleScanReady");
    ok(ready.includes("mountedForm.isDirty()"), "a touched form is not overwritten");
    ok(ready.includes("appConfirm("), "the broker is asked");
    ok(ready.includes('t("requests.form.scanConfirm")'), "with the warning");
    ok(
      /if \(!take\) \{[\s\S]*?await takeScanPrefill\(\);[\s\S]*?return;/.test(ready),
      "a refused scan is dropped, not kept"
    );
  });

  await check("the form fills from the scan once, and attaches the scan itself", () => {
    const fill = slice(
      PAGE_JS,
      "  function applyScanFill(prefill) {",
      "  renderFiles();\n  refreshSubject();"
    );
    ok(fill.includes("requestScanFillValues(scan.fields, scan.suspicious)"), "the mapping");
    ok(fill.includes("applyValues(fill.fields)"), "into the controls");
    ok(fill.includes("scan.attachment"), "the document that was printed is the one attached");
    ok(fill.includes("attachment.filename"), "under its own name");
    ok(fill.includes("attachment.base64"), "with its own bytes");
    ok(fill.includes("MAX_REQUEST_FILES"), "the form's file limit");
    ok(fill.includes("MAX_REQUEST_FILE_BYTES"), "the form's size limit");
    ok(fill.includes("isAcceptedRequestFile("), "the form's own file rule");
    ok(fill.includes("file.filename === name"), "one copy of the scan, never two");
    ok(fill.includes("pickedFiles.push("), "the scan is attached");
    ok(fill.includes("markDirty()"), "the filled form is unsaved work");
    const render = functionBody(PAGE_JS, "render");
    ok(render.includes("let preserved = mountedForm"), "what was typed is kept");
    ok(render.includes("state.scanPrefill = null;"), "the scan is taken once");
    ok(render.includes("form.applyScanFill(scanPrefill)"), "the form is filled");
    ok(render.includes("preserved = null;"), "and what was there before is not put back");
  });

  await check("the scan flow speaks all three languages", () => {
    for (const key of [
      "requests.form.scanTitle",
      "requests.form.scanConfirm",
      "requests.form.scanYes",
      "requests.form.scanFilled",
      "requests.form.scanCheck",
      "requests.scan",
      "requests.scanning",
      "requests.scanReading",
      "requests.scanFailed",
    ]) {
      const hits = COMMON.split(`"${key}":`).length - 1;
      eq(hits, 3, `${key} in bg, en and tr`);
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
