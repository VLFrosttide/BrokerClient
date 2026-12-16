"use strict";

// Node test: choosing which printer documents are printed on.
//
// The Settings tab lists the installed printers; the choice is stored per
// computer in userData/printer.json (src/printerChoice.js) and read fresh by
// every print (src/print.js). A chosen printer that has since been uninstalled
// falls back to the Windows default instead of failing the job - and the default
// itself still beats the order of the printer list (test/client/printerDefaults).
//
// Run with:  node test/client/printerChoice.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PRINTER_MODULE = pathToFileURL(path.join(ROOT, "src", "printerName.js")).href;
const CHOICE_MODULE = pathToFileURL(path.join(ROOT, "src", "printerChoice.js")).href;
const PRINT = read("src/print.js");
const MAIN = read("src/main.js");
const PRELOAD = read("renderer/preload.js");
const PAGE_JS = read("renderer/SettingsPage/SettingsPage.js");
const PAGE_CSS = read("renderer/SettingsPage/SettingsPage.css");
const COMMON = read("renderer/common.js");

// Exactly what Electron 45.5.0 hands out: no isDefault, no status.
const ELECTRON_45 = [
  { name: "OneNote (Desktop)", displayName: "OneNote (Desktop)", description: "", options: {} },
  { name: "Microsoft Print to PDF", displayName: "Microsoft Print to PDF", description: "", options: {} },
  { name: "Brother DCP-L2510D series", displayName: "Brother DCP-L2510D series", description: "", options: {} },
];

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
  const { installedPrinterName, defaultPrinterName } = await import(PRINTER_MODULE);
  const { PRINTER_CHOICE_FILE, readPrinterChoice, writePrinterChoice } = await import(
    CHOICE_MODULE
  );

  check("a chosen printer is matched against what is installed", () => {
    eq(
      installedPrinterName(ELECTRON_45, "Brother DCP-L2510D series"),
      "Brother DCP-L2510D series"
    );
    eq(
      installedPrinterName(ELECTRON_45, "brother dcp-l2510d SERIES"),
      "Brother DCP-L2510D series",
      "case"
    );
    eq(
      installedPrinterName(ELECTRON_45, "  OneNote (Desktop)  "),
      "OneNote (Desktop)",
      "trimmed"
    );
    eq(installedPrinterName(ELECTRON_45, "Kyocera removed yesterday"), "", "missing");
    eq(installedPrinterName(ELECTRON_45, ""), "", "no choice");
    eq(installedPrinterName(null, "OneNote (Desktop)"), "", "no list");
    // Windows knows printers by `name`; displayName is only a label.
    eq(
      installedPrinterName([{ name: "\\\\PC\\Brother", displayName: "Brother" }], "\\\\pc\\brother"),
      "\\\\PC\\Brother"
    );
  });

  check("the default printer still wins when no printer is chosen", () => {
    eq(
      defaultPrinterName(ELECTRON_45, "Brother DCP-L2510D series"),
      "Brother DCP-L2510D series"
    );
    eq(defaultPrinterName(ELECTRON_45, "Kyocera removed yesterday"), "");
  });

  check("the choice is stored, read back and can be cleared", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-printer-"));
    const file = path.join(dir, "printer.json");
    try {
      eq(readPrinterChoice(file).printer, "", "a missing store means the default");
      eq(readPrinterChoice(file).problem, "");
      eq(PRINTER_CHOICE_FILE, "printer.json");

      const saved = writePrinterChoice(file, "  Brother DCP-L2510D series  ");
      eq(saved.ok, true);
      eq(saved.printer, "Brother DCP-L2510D series");
      eq(readPrinterChoice(file).printer, "Brother DCP-L2510D series");
      ok(JSON.parse(fs.readFileSync(file, "utf8")).version >= 1, "the store carries a version");

      const cleared = writePrinterChoice(file, "");
      eq(cleared.ok, true);
      eq(readPrinterChoice(file).printer, "", "the choice is cleared");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  check("a damaged store is reported, never fatal", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-printer-"));
    const file = path.join(dir, "printer.json");
    try {
      fs.writeFileSync(file, "{ not json", "utf8");
      const broken = readPrinterChoice(file);
      eq(broken.printer, "", "the default printer is used");
      ok(/not valid JSON/.test(broken.problem), "the problem is not reported");

      fs.writeFileSync(file, JSON.stringify([1, 2, 3]), "utf8");
      ok(/unexpected content/.test(readPrinterChoice(file).problem), "an array is accepted");

      const blocked = path.join(file, "nested", "printer.json");
      const refused = writePrinterChoice(blocked, "OneNote (Desktop)");
      eq(refused.ok, false, "a write that cannot happen pretends to succeed");
      ok(refused.error, "nothing explains the failed write");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  check("every print reads the choice fresh, and falls back when it is gone", () => {
    ok(/from "\.\/printerChoice\.js"/.test(PRINT), "print.js does not read the choice store");
    ok(/readPrinterChoice\(/.test(PRINT), "the chosen printer is never read");
    ok(/PRINTER_CHOICE_FILE/.test(PRINT), "the shared file name is not used");
    ok(/chosenPrinter/.test(PRINT), "the choice is not passed to the print target");
    ok(/installedPrinterName\(printers, wanted\)/.test(PRINT), "the choice is not checked");
    ok(
      /is not installed on this computer; using the default printer/.test(PRINT),
      "a missing printer does not fall back"
    );
    ok(/Printing on the selected printer/.test(PRINT), "the selected printer is never logged");
    ok(
      /info\.selected = installedPrinterName/.test(PRINT),
      "the Settings tab cannot see the selection"
    );
    ok(
      /export async function listPrinterNames/.test(PRINT),
      "the main process cannot validate a choice"
    );
  });

  check("only an installed printer can be stored from Settings", () => {
    ok(/ipcMain\.handle\("PrintPrinterSet"/.test(MAIN), "PrintPrinterSet is not handled");
    ok(
      /listPrinterNames\(/.test(MAIN),
      "the chosen name is not checked against the installed printers"
    );
    ok(
      /writePrinterChoice\(PrinterFile\(\)/.test(MAIN),
      "the choice is not written through the store"
    );
    ok(/PRINTER_CHOICE_FILE/.test(MAIN), "main.js does not share the store's file name");
    ok(
      /selectedPrinter:\s*printer\.selected/.test(MAIN),
      "PrintSettings does not report the selection"
    );
    ok(
      /printers:\s*printer\.printers/.test(MAIN),
      "PrintSettings does not report the installed printers"
    );
    ok(
      /PrintPrinterSet:\s*\(printer\)\s*=>\s*ipcRenderer\.invoke\("PrintPrinterSet"/.test(PRELOAD),
      "PrintPrinterSet is not on the bridge"
    );
  });

  check("the Settings tab offers a dropdown and saves the choice", () => {
    ok(/function printerRow\(/.test(PAGE_JS), "there is no printer row");
    ok(/id:\s*"PrinterSelect"/.test(PAGE_JS), "there is no printer dropdown");
    ok(/choosePrinter\(select\.value\)/.test(PAGE_JS), "changing the dropdown does nothing");
    ok(/function choosePrinter\(/.test(PAGE_JS), "there is no choice action");
    ok(/PrintPrinterSet\(/.test(PAGE_JS), "the choice does not go through the bridge");
    ok(/state\.printers/.test(PAGE_JS), "the installed printers are ignored");
    ok(/settings\.printerSetFailed/.test(PAGE_JS), "a failed change is not shown");
    ok(!/localStorage\.setItem/.test(PAGE_JS), "the choice is stored in the window");
  });

  check("the dropdown has a look of its own", () => {
    ok(/\.settings-select\s*\{/.test(PAGE_CSS), "the dropdown is unstyled");
    ok(/\.settings-printer-control\s*\{/.test(PAGE_CSS), "the dropdown has no control box");
  });

  check("the new strings exist in every language", () => {
    for (const key of [
      "settings.printerDefault",
      "settings.printerDefaultNamed",
      "settings.printerChosenHint",
      "settings.printerDefaultHint",
      "settings.printerMissing",
      "settings.printerSetDone",
      "settings.printerSetDefaultDone",
      "settings.printerSetFailed",
      "settings.printerStoreProblem",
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

