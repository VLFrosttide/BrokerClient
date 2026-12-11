"use strict";

// Node test: which printer a silent print goes to (src/printerName.js).
//
// This is the rule the brokers' "I cannot print the documents" report was
// about. Electron 45.5.0 returns printers WITHOUT `isDefault` (only name,
// displayName, description and options - checked on the shipped build), so the
// old code fell back to `printers[0]`. On a machine with OneNote installed that
// is "OneNote (Desktop)", whose port is `nul:`: the job is spooled into nothing,
// the client reports "Sent to the printer" and no paper ever comes out.
//
// The Windows default printer comes from the registry instead, which is the
// printer the broker sees everywhere else in Windows.
//
// Run with:  node test/client/printerDefaults.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "printerName.js")).href;
const PRINT_SOURCE = fs.readFileSync(path.join(ROOT, "src", "print.js"), "utf8");

// Exactly what Electron 45.5.0 hands out: no isDefault, no status.
const ELECTRON_45 = [
  { name: "OneNote (Desktop)", displayName: "OneNote (Desktop)", description: "", options: {} },
  { name: "Microsoft Print to PDF", displayName: "Microsoft Print to PDF", description: "", options: {} },
  { name: "Brother DCP-L2510D series", displayName: "Brother DCP-L2510D series", description: "", options: {} },
];

// The same machine, printed by
//   reg query "HKCU\Software\Microsoft\Windows NT\CurrentVersion\Windows" /v Device
const REG_OUTPUT_BROTHER = [
  "",
  "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows",
  "    Device    REG_SZ    Brother DCP-L2510D series,winspool,Ne01:",
  "",
  "",
].join("\r\n");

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

async function main() {
  const {
    defaultPrinterName,
    parseWindowsDefaultPrinter,
    printerDeviceName,
    WINDOWS_PRINTER_KEY,
  } = await import(MODULE);

  check("the registry value is <name>,<port>,<driver>", () => {
    eq(printerDeviceName("Brother DCP-L2510D series,winspool,Ne01:"), "Brother DCP-L2510D series");
    eq(printerDeviceName("OneNote (Desktop),winspool,nul:"), "OneNote (Desktop)");
    // A printer name may contain commas: only the two trailing parts go.
    eq(printerDeviceName("HP, Office,winspool,192.168.0.9"), "HP, Office");
    eq(printerDeviceName(""), "");
    eq(printerDeviceName(null), "");
    eq(printerDeviceName("Solo"), "Solo");
  });

  check("the default printer is read out of the reg output", () => {
    eq(parseWindowsDefaultPrinter(REG_OUTPUT_BROTHER), "Brother DCP-L2510D series");
    // LF only, like a redirected file that lost its CRs.
    eq(
      parseWindowsDefaultPrinter("    Device    REG_SZ    OneNote (Desktop),winspool,nul:\n"),
      "OneNote (Desktop)"
    );
    // No value / a failed query: nothing to report.
    eq(parseWindowsDefaultPrinter(""), "");
    eq(
      parseWindowsDefaultPrinter("ERROR: The system was unable to find the specified registry key."),
      ""
    );
    eq(parseWindowsDefaultPrinter(null), "");
  });

  check("the Windows default wins over the order of the list", () => {
    // The regression: OneNote is listed first, the broker's printer is the default.
    eq(
      defaultPrinterName(ELECTRON_45, "Brother DCP-L2510D series"),
      "Brother DCP-L2510D series"
    );
  });

  check("the name is matched the way Windows matches it", () => {
    eq(
      defaultPrinterName(ELECTRON_45, "brother dcp-l2510d SERIES"),
      "Brother DCP-L2510D series",
      "case"
    );
    eq(
      defaultPrinterName(ELECTRON_45, "Microsoft Print to PDF"),
      "Microsoft Print to PDF",
      "a virtual printer that is genuinely the default"
    );
  });

  check("an older Electron that still reports isDefault is believed", () => {
    const printers = [
      { name: "OneNote (Desktop)", isDefault: false },
      { name: "Brother DCP-L2510D series", isDefault: true },
    ];
    eq(defaultPrinterName(printers, ""), "Brother DCP-L2510D series");
    // Even when the registry says something else, Electron's own answer is the
    // one Chromium will print on.
    eq(defaultPrinterName(printers, "OneNote (Desktop)"), "Brother DCP-L2510D series");
  });

  check("a default nothing can be matched to is not guessed", () => {
    // Chromium then prints on its own default printer instead of a made-up one.
    eq(defaultPrinterName(ELECTRON_45, ""), "", "no registry answer");
    eq(defaultPrinterName(ELECTRON_45, "Kyocera removed yesterday"), "", "unknown printer");
    eq(defaultPrinterName([], "Brother DCP-L2510D series"), "", "nothing installed");
    eq(defaultPrinterName(null, "Brother DCP-L2510D series"), "", "no list at all");
  });

  check("a printer is named by its system name", () => {
    // Windows knows printers by `name`; displayName is only a label.
    const printers = [{ name: "\\\\PC\\Brother", displayName: "Brother" }];
    eq(defaultPrinterName(printers, "\\\\PC\\Brother"), "\\\\PC\\Brother");
  });

  check("print.js never falls back to printers[0] or isDefault alone", () => {
    ok(!/printers\[0\]/.test(PRINT_SOURCE), "the first printer in the list is used again");
    ok(/from "\.\/printerName\.js"/.test(PRINT_SOURCE), "print.js does not use the printer rules");
    ok(/readWindowsDefaultPrinter/.test(PRINT_SOURCE), "the Windows default printer is never read");
    ok(/WINDOWS_PRINTER_KEY/.test(PRINT_SOURCE), "the registry key is not imported");
  });

  check("the registry key is the one Windows keeps the default in", () => {
    eq(WINDOWS_PRINTER_KEY, "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows");
  });

  check("a print that never answers cannot hang the page", () => {
    const RENDERER = fs.readFileSync(path.join(ROOT, "renderer", "requestPrint.js"), "utf8");
    ok(/PRINT_ANSWER_TIMEOUT_MS/.test(RENDERER), "no timeout around the print request");
    ok(/Promise\.race/.test(RENDERER), "the print request is awaited unbounded");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
