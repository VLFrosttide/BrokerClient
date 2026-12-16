"use strict";

// Which printer a silent job goes to.
//
// A document is printed on the printer chosen in the Settings tab when that
// printer is installed, and on the broker's DEFAULT printer otherwise - the one
// Windows would print on from Ctrl+P in any other program, and never on "the
// first printer in the list". That list is not sorted by usefulness: on a machine
// with OneNote installed it starts with "OneNote (Desktop)", a printer whose
// port is `nul:`, so the job is spooled into nothing and no paper comes out while
// the client happily reports "Sent to the printer".
//
// Electron used to answer the question itself (PrinterInfo.isDefault). It no
// longer does: on Electron 45.5.0 getPrintersAsync() returns only name,
// displayName, description and options, so `isDefault` is undefined on every
// printer and anything that trusted it fell back to printers[0]. The Windows
// default is therefore read from the registry
// (HKCU\...\CurrentVersion\Windows "Device" = "<name>,<port>,<driver>"), which
// Windows keeps up to date whenever the default changes, and matched against the
// printers Electron lists.
//
// When nothing matches, the caller passes no device name at all: Chromium then
// prints on the system default printer, which is the same printer without us
// having to guess its name.
//
// No Electron here - plain data in, plain data out - so the rules can be tested
// outside Electron (test/client/printerDefaults.test.cjs).

// The Windows key that holds the default printer of the current user.
export const WINDOWS_PRINTER_KEY =
  "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows";

// One `reg query` line: "    Device    REG_SZ    Brother DCP-L2510D series,..."
const DEVICE_LINE = /^\s*Device\s+REG_SZ\s+(.*)$/i;

/**
 * The printer name out of the "Device" value.
 *
 * The value is `<printer name>,<port>,<driver>`. A printer name may itself
 * contain commas ("HP, Office"), so the name is everything except the two
 * trailing parts.
 *
 * @param {string} value  e.g. "Brother DCP-L2510D series,winspool,Ne01:"
 * @returns {string} the printer name, or "" when the value carries none.
 */
export function printerDeviceName(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";
  // The two commas that introduce the port and the driver are the last two; a
  // printer name may itself contain commas, so the text is cut by position
  // instead of being split (which would also collapse the name's spacing).
  const last = raw.lastIndexOf(",");
  const secondLast = last > 0 ? raw.lastIndexOf(",", last - 1) : -1;
  if (secondLast <= 0) return raw;
  return raw.slice(0, secondLast).trim() || raw;
}

/**
 * The default printer named in the output of
 *
 *   reg query "HKCU\Software\Microsoft\Windows NT\CurrentVersion\Windows" /v Device
 *
 * @param {string} output  the command's stdout.
 * @returns {string} the printer name, or "" when the value is missing (no
 *   default printer, an unavailable registry, a translated output - the caller
 *   then lets Chromium pick).
 */
export function parseWindowsDefaultPrinter(output) {
  const lines = String(output == null ? "" : output).split(/\r?\n/);
  for (const line of lines) {
    const hit = DEVICE_LINE.exec(line);
    if (hit) return printerDeviceName(hit[1]);
  }
  return "";
}

/**
 * A printer the broker chose in Settings, matched against what is installed.
 *
 * The stored name is matched the way Windows matches printer names (ignoring
 * case) and answered with the spelling the print API uses, so a choice saved
 * before Windows renamed its casing still works.
 *
 * @param {Array<{name?: string, displayName?: string}>} printers  what
 *   `webContents.getPrintersAsync()` returned.
 * @param {string} wanted  the printer name saved in userData/printer.json.
 * @returns {string} the installed printer's name, or "" when it is not there
 *   (an uninstalled printer left behind by a previous machine - the caller
 *   falls back to the default printer).
 */
export function installedPrinterName(printers, wanted) {
  const list = (Array.isArray(printers) ? printers : []).filter(Boolean);
  const name = String(wanted == null ? "" : wanted).trim().toLowerCase();
  if (!name) return "";
  const match = list.find(
    (printer) => printerLabel(printer).toLowerCase() === name
  );
  return match ? printerLabel(match) : "";
}

/**
 * The printer a silent job should name when the broker has not chosen one.
 *
 * @param {Array<{name?: string, displayName?: string, isDefault?: boolean}>} printers
 *   what `webContents.getPrintersAsync()` returned.
 * @param {string} windowsDefaultName  the name read from the registry.
 * @returns {string} the printer to print on, or "" when there is no confident
 *   answer - never a guess taken from the order of the list.
 */
export function defaultPrinterName(printers, windowsDefaultName) {
  const list = (Array.isArray(printers) ? printers : []).filter(Boolean);

  // Older Electron (and other platforms) answer directly.
  const flagged = list.find((printer) => printer.isDefault === true);
  if (flagged) return printerLabel(flagged);

  return installedPrinterName(list, windowsDefaultName);
}

/** The name Windows and the print API know a printer by. */
function printerLabel(printer) {
  return String((printer && (printer.name || printer.displayName)) || "").trim();
}
