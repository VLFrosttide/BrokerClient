"use strict";

// Node test: the client asks a printer for its paper only when Windows says the
// printer is connected (src/paperSize.js).
//
// Asking the driver of a printer that is not there - switched off, unplugged, off
// the network - makes Windows show its own dialog "Please wait for printer
// connection or cancel connection" over the client. The client did that on every
// start, because the printer warm-up in src/main.js reads the paper of the
// printer documents go to (src/paperSize.js -> paperFor), and again before every
// print. The query now reads the spooler's own view of the printer first
// (Win32_Printer: WorkOffline, or the Offline status) and only asks the driver
// when Windows says the printer is there (parsePaperProbe).
//
// What can be checked without a printer: how the query's report is read, that
// the script asks the spooler before the driver, and that the warm-up which
// reads the paper at start is still there - it is what fills the cache for the
// first Settings open and the first print.
//
// Run with:  node test/client/printerOffline.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const PAPER = pathToFileURL(path.join(ROOT, "src", "paperSize.js")).href;
const PAPER_SOURCE = fs.readFileSync(path.join(ROOT, "src", "paperSize.js"), "utf8");
const MAIN = fs.readFileSync(path.join(ROOT, "src", "main.js"), "utf8");

const MM = 72 / 25.4;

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
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(
      `${label || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}
function near(actual, expected, tolerance, label) {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${label || "value"}: expected ~${expected}, got ${actual}`);
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

// The PowerShell script queryWindowsPaper() builds, as written in src/paperSize.js.
const SCRIPT_BLOCK = (
  /const script = \[([\s\S]*?)\]\.join\(" "\);/.exec(PAPER_SOURCE) || ["", ""]
)[1];

async function main() {
  const { parsePaperProbe } = await import(PAPER);

  check("a printer that is not connected is not asked for its driver", () => {
    const probe = parsePaperProbe("status=offline");
    eq(probe.state, "offline", "state");
    eq(probe.paper, null, "paper");
  });

  check("a printer Windows does not know gives no paper", () => {
    const probe = parsePaperProbe("status=missing");
    eq(probe.state, "missing", "state");
    eq(probe.paper, null, "paper");
  });

  check("a connected printer's paper is read", () => {
    // Exactly what the script prints for the Canon MF410 (A4, 5 mm border).
    const probe = parsePaperProbe("status=online\r\npaper=827x1169;area=20,20,787,1130\r\n");
    eq(probe.state, "online", "state");
    ok(probe.paper, "the paper was not read");
    near(probe.paper.widthPt / MM, 210, 1, "A4 width mm");
    near(probe.paper.heightPt / MM, 297, 1, "A4 height mm");
  });

  check("a connected printer whose driver says nothing gives no paper", () => {
    const probe = parsePaperProbe("status=online\r\ninvalid");
    eq(probe.state, "invalid", "state");
    eq(probe.paper, null, "paper");
  });

  check("an output with no probe line is never taken as connected", () => {
    // A locked-down PowerShell prints an error, not the probe; the old bare
    // report must not be mistaken for a connected printer either.
    for (const text of [
      "",
      null,
      "Add-Type : Cannot add type. The language mode is restricted.",
      "paper=827x1169;area=20,20,787,1130",
    ]) {
      const probe = parsePaperProbe(text);
      eq(probe.paper, null, `paper for ${JSON.stringify(text)}`);
      ok(probe.state !== "online", `taken as connected: ${JSON.stringify(text)}`);
    }
  });

  check("the script asks the spooler before the driver", () => {
    ok(SCRIPT_BLOCK, "the PowerShell script was not found");
    const spooler = SCRIPT_BLOCK.indexOf("Win32_Printer");
    const workOffline = SCRIPT_BLOCK.indexOf("WorkOffline");
    const offlineStatus = SCRIPT_BLOCK.indexOf("PrinterStatus -eq 7");
    const driverSettings = SCRIPT_BLOCK.indexOf("System.Drawing.Printing.PrinterSettings");
    const addType = SCRIPT_BLOCK.indexOf("Add-Type");
    const defaults = SCRIPT_BLOCK.indexOf("DefaultPageSettings");
    ok(spooler > 0, "the printer's state is never read from the spooler");
    ok(workOffline > 0, "WorkOffline is not checked");
    ok(offlineStatus > 0, "the Offline status (7) is not checked");
    ok(driverSettings > 0 && defaults > 0, "the driver's paper is never read");
    ok(spooler < driverSettings, "the driver is loaded before the spooler is asked");
    ok(workOffline < driverSettings, "WorkOffline is checked after the driver is loaded");
    ok(offlineStatus < addType, "Add-Type is loaded before the printer is checked");
    ok(offlineStatus < defaults, "the Offline status is checked after the driver is asked");
    // Both offline checks leave before the driver is touched at all.
    ok(
      /WorkOffline -eq \$true\) \{ 'status=offline'; exit 0 \}/.test(SCRIPT_BLOCK),
      "an offline (WorkOffline) printer does not stop before the driver"
    );
    ok(
      /ExtendedPrinterStatus -eq 7\) \{ 'status=offline'; exit 0 \}/.test(SCRIPT_BLOCK),
      "a printer Windows reports Offline does not stop before the driver"
    );
    ok(
      /const probe = parsePaperProbe\(stdout\)/.test(PAPER_SOURCE) &&
        /probe\.state === "online"/.test(PAPER_SOURCE),
      "the query's answer is not read through parsePaperProbe"
    );
  });

  check("the printer warm-up at start is still there", () => {
    ok(/async function warmPrinterPaper\(/.test(MAIN), "the printer warm-up is gone");
    ok(
      /setImmediate\(\(\) => void warmPrinterPaper\(\)\)/.test(MAIN),
      "the warm-up is not started at startup"
    );
    ok(/paperFor\(info\.printer\)/.test(MAIN), "the warm-up no longer reads the paper");
  });

  check("the query has time for the probe and the driver", () => {
    const hit = /const PAPER_TIMEOUT_MS = (\d+);/.exec(PAPER_SOURCE);
    ok(hit, "PAPER_TIMEOUT_MS is gone");
    ok(
      Number(hit[1]) >= 10000,
      `PAPER_TIMEOUT_MS is ${hit[1]} ms, too short for the spooler probe plus the driver`
    );
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});

