"use strict";

// Node test: a window that loses its page is a white window (src/main.js).
//
// Brokers reported a white window: nothing on it, nothing reacts, only a restart
// helps. That is a renderer that died (a long list out of memory, a Chromium bug)
// or a GPU process that keeps falling over - the page is gone, so the window
// paints nothing. The client has to notice and bring the page back, and it has to
// leave a line in the log, because the office cannot fix what it cannot see.
//
// This test reads src/main.js (like windowTitle.test.cjs does): the handlers are
// Chromium events, so the wiring is what can be checked without a broken driver.
//
// Run with:  node test/client/windowRecovery.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const MAIN = fs.readFileSync(path.join(ROOT, "src", "main.js"), "utf8");
const PRINT = fs.readFileSync(path.join(ROOT, "src", "print.js"), "utf8");

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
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

/** Where `needle` first appears in `haystack`, or -1. */
function at(haystack, needle) {
  return haystack.indexOf(needle);
}

check("a page that dies is loaded again", () => {
  ok(/render-process-gone/.test(MAIN), "a dead renderer is not noticed at all");
  // The handler also remembers the failure for the diagnostics bundle, so the
  // window is 1600 characters rather than "the next statement".
  ok(
    /render-process-gone[\s\S]{0,1600}?loadFile\(path\.join\(app\.getAppPath\(\), currentPage\)\)/.test(MAIN),
    "the window is not loaded again after its renderer dies"
  );
});

check("the broker comes back to the page they were on", () => {
  ok(/let currentPage = LOGIN_PAGE/.test(MAIN), "the current page is not tracked");
  ok(
    /ipcMain\.on\("LoadPage"[\s\S]{0,400}?currentPage = target/.test(MAIN),
    "LoadPage does not record the page it shows"
  );
});

check("a page that kills itself is not reloaded in a loop", () => {
  ok(/RENDERER_RELOAD_GAP_MS/.test(MAIN), "no limit between reloads");
  const handler = MAIN.slice(at(MAIN, "render-process-gone"), at(MAIN, "unresponsive"));
  ok(/lastRendererReloadAt/.test(handler), "reloads are not throttled");
});

check("a window that cannot load its page says so in the log", () => {
  ok(/did-fail-load/.test(MAIN), "a failed page load is silent - the broker sees white");
  ok(
    /did-fail-load[\s\S]{0,400}?appendLog\("window"/.test(MAIN),
    "the failed load is not written to the log"
  );
  ok(
    /unresponsive[\s\S]{0,300}?appendLog\("window"/.test(MAIN),
    "a page that stops answering is not written to the log"
  );
});

check("the window watcher is installed on the window", () => {
  ok(/function watchWindow\(window\)/.test(MAIN), "no watcher");
  ok(/createWindow[\s\S]{0,4000}?watchWindow\(win\)/.test(MAIN), "the watcher is never attached");
});

check("graphics trouble falls back to software rendering", () => {
  ok(/child-process-gone/.test(MAIN), "a dying GPU process is not noticed");
  ok(/app\.disableHardwareAcceleration\(\)/.test(MAIN), "no software fallback exists");
  ok(
    at(MAIN, "app.disableHardwareAcceleration()") < at(MAIN, "app.whenReady()"),
    "the fallback is applied after ready, where it has no effect"
  );
  ok(/software-rendering\.json/.test(MAIN), "the fallback is not remembered between runs");
  ok(/BROKER_GPU/.test(MAIN), "there is no way to try the graphics card again");
  ok(
    /RenderingRecord\.version === APP_VERSION/.test(MAIN),
    "a new release does not get a fresh try at the graphics card"
  );
});

check("a print window that dies is not reported as printed", () => {
  ok(
    /render-process-gone/.test(PRINT),
    "a dead print renderer would wait out the hand-off and be reported as sent"
  );
  ok(/isCrashed\(\)/.test(PRINT), "the print window is not checked before the job starts");
});

check("the white paper race is waited out, not guessed at", () => {
  // The viewer reports the document itself; printing before that is a blank page.
  ok(/documentDimensions/.test(PRINT), "the PDF viewer is never asked whether it has the document");
  ok(/PDF_VIEWER_PROBE/.test(PRINT), "no readiness probe");
  ok(
    /waitForPdfViewer[\s\S]{0,200}?executeJavaScript/.test(PRINT),
    "the probe is not run inside the viewer"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
