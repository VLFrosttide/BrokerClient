"use strict";

// Node test: choosing which scanner the board's Scan button uses.
//
// The Settings tab lists the scanners on this computer; the choice is stored
// per computer in userData/scanner.json (src/scannerChoice.js) and read fresh by
// every scan (src/main.js -> ScansScan). A chosen scanner that has since been
// unplugged is ignored by src/scans.js -> scanFlatbedInto (the first flatbed
// scanner answers instead) instead of failing the scan - see scans.test.cjs.
//
// Run with:  node test/client/scannerChoice.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const CHOICE_MODULE = pathToFileURL(path.join(ROOT, "src", "scannerChoice.js")).href;
const MAIN = read("src/main.js");
const PRELOAD = read("renderer/preload.js");
const PAGE_JS = read("renderer/SettingsPage/SettingsPage.js");
const PAGE_CSS = read("renderer/SettingsPage/SettingsPage.css");
const COMMON = read("renderer/common.js");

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
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/** One dictionary (en / bg / tr) of renderer/common.js. */
function dictionary(lang) {
  const start = COMMON.indexOf(`  ${lang}: {`);
  ok(start >= 0, `the ${lang} dictionary is missing`);
  const end = COMMON.indexOf("\n  },", start);
  return COMMON.slice(start, end);
}

async function main() {
  const { SCANNER_CHOICE_FILE, readScannerChoice, writeScannerChoice } = await import(
    CHOICE_MODULE
  );

  check("the choice is stored, read back and can be cleared", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-scanner-"));
    const file = path.join(dir, "scanner.json");
    try {
      eq(readScannerChoice(file).scanner, "", "a missing store means the first flatbed scanner");
      eq(readScannerChoice(file).problem, "");
      eq(SCANNER_CHOICE_FILE, "scanner.json");

      const id = "\\\\?\\usb#vid_04b8&pid_0110#58363430343437351#{6bdd1fc6-810f-11d0-bec7-08002be2092f}";
      const saved = writeScannerChoice(file, `  ${id}  `);
      eq(saved.ok, true);
      eq(saved.scanner, id, "trimmed");
      eq(readScannerChoice(file).scanner, id, "read back");
      ok(JSON.parse(fs.readFileSync(file, "utf8")).version >= 1, "the store carries a version");

      const cleared = writeScannerChoice(file, "");
      eq(cleared.ok, true);
      eq(readScannerChoice(file).scanner, "", "the choice is cleared");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  check("a damaged store is reported, never fatal", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-scanner-"));
    const file = path.join(dir, "scanner.json");
    try {
      fs.writeFileSync(file, "{ not json", "utf8");
      const broken = readScannerChoice(file);
      eq(broken.scanner, "", "the first flatbed scanner is used");
      ok(/not valid JSON/.test(broken.problem), "the problem is not reported");

      fs.writeFileSync(file, JSON.stringify([1, 2, 3]), "utf8");
      ok(/unexpected content/.test(readScannerChoice(file).problem), "an array is accepted");

      const blocked = path.join(file, "nested", "scanner.json");
      const refused = writeScannerChoice(blocked, "scan-1");
      eq(refused.ok, false, "a write that cannot happen pretends to succeed");
      ok(refused.error, "nothing explains the failed write");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  check("every scan reads the choice fresh", () => {
    ok(/from "\.\/scannerChoice\.js"/.test(MAIN), "main.js does not import the choice store");
    ok(/readScannerChoice\(ScannerFile\(\)\)/.test(MAIN), "the chosen scanner is never read");
    ok(/SCANNER_CHOICE_FILE/.test(MAIN), "main.js does not share the store's file name");
    const start = MAIN.indexOf('ipcMain.handle("ScansScan"');
    ok(start >= 0, "ScansScan is not handled");
    const body = MAIN.slice(start, MAIN.indexOf("\n});", start) + 4);
    ok(body.includes("readScannerChoice(ScannerFile())"), "the scan ignores the saved choice");
    ok(body.includes("{ scanner, log: SCAN_LOG }"), "the choice is not passed to the scanner");
  });

  check("only a scanner that is connected can be stored", () => {
    ok(/ipcMain\.handle\("ScanSettings"/.test(MAIN), "ScanSettings is not handled");
    ok(/ipcMain\.handle\("ScanScannerSet"/.test(MAIN), "ScanScannerSet is not handled");
    const start = MAIN.indexOf('ipcMain.handle("ScanScannerSet"');
    const body = MAIN.slice(start, MAIN.indexOf("\n});", start) + 4);
    ok(/listScanners\(\)/.test(body), "the chosen id is not checked against the scanners present");
    ok(/writeScannerChoice\(ScannerFile\(\)/.test(body), "the choice is not written through the store");
    ok(/is not connected to this computer/.test(body), "a stale id is not refused");
    ok(/return \{ ok: true, scanner: chosen \}/.test(body), "the stored value is not reported back");
    const settings = MAIN.indexOf('ipcMain.handle("ScanSettings"');
    const settingsBody = MAIN.slice(settings, MAIN.indexOf("\n});", settings) + 4);
    ok(/listScanners\(\)/.test(settingsBody), "ScanSettings does not list the scanners");
    ok(/selected: scanner/.test(settingsBody), "ScanSettings does not report the choice");
    ok(/listProblem/.test(settingsBody), "a scanner list that failed is not reported");
    ok(
      /ScanSettings:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ScanSettings"\)/.test(PRELOAD),
      "ScanSettings is not on the bridge"
    );
    ok(
      /ScanScannerSet:\s*\(id\)\s*=>\s*ipcRenderer\.invoke\("ScanScannerSet", id\)/.test(PRELOAD),
      "ScanScannerSet is not on the bridge"
    );
  });

  check("the Settings tab offers a dropdown and saves the choice", () => {
    ok(/function scannerRow\(/.test(PAGE_JS), "there is no scanner row");
    ok(/function scannerSection\(/.test(PAGE_JS), "there is no scanner card");
    ok(/scannerSection\(\)/.test(PAGE_JS), "the scanner card never reaches the page");
    ok(/id:\s*"ScannerSelect"/.test(PAGE_JS), "there is no scanner dropdown");
    ok(/chooseScanner\(select\.value\)/.test(PAGE_JS), "changing the dropdown does nothing");
    ok(/function chooseScanner\(/.test(PAGE_JS), "there is no choice action");
    ok(/ScanScannerSet\(/.test(PAGE_JS), "the choice does not go through the bridge");
    ok(/ScanSettings\(/.test(PAGE_JS), "the scanner list is never asked for");
    ok(/state\.scanners/.test(PAGE_JS), "the scanners are ignored");
    ok(/settings\.scannerSetFailed/.test(PAGE_JS), "a failed change is not shown");
    ok(!/localStorage\.setItem/.test(PAGE_JS), "the choice is stored in the window");
  });

  check("the scanner row has a look of its own", () => {
    ok(/\.settings-scanner-row/.test(PAGE_CSS), "the row has no rule");
    ok(/\.settings-scanner-control/.test(PAGE_CSS), "the dropdown has no control box");
  });

  check("the new strings exist in every language", () => {
    for (const key of [
      "settings.scanTitle",
      "settings.scanHint",
      "settings.scanner",
      "settings.scannerDefault",
      "settings.scannerNone",
      "settings.scannerChosenHint",
      "settings.scannerMissing",
      "settings.scannerSetDone",
      "settings.scannerSetDefaultDone",
      "settings.scannerSetFailed",
      "settings.scannerStoreProblem",
      "settings.scannerListProblem",
    ]) {
      const pattern = new RegExp(`"${key.replace(/\./g, "\\.")}":`);
      for (const lang of ["en", "bg", "tr"]) {
        ok(pattern.test(dictionary(lang)), `${key} is missing from ${lang}`);
      }
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
