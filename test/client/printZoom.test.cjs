"use strict";

// Node test: the print zoom a broker calibrates per document series
// (src/printZoom.js).
//
// The feature exists because the automatic fit comes from the printer's driver,
// so the same policy came out at a different size on different machines. What
// must never drift:
//   * which documents belong to the series (the office's file name is the only
//     thing the client has) - and that nothing else is dragged into it;
//   * the store: a percentage inside 50-100, read on every print, forgettable;
//   * a damaged store is not a crash and not a silent zero.
//
// Run with:  node test/client/printZoom.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "printZoom.js")).href;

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
    DEFAULT_PRINT_ZOOM,
    MAX_PRINT_OFFSET,
    MAX_PRINT_ZOOM,
    MIN_PRINT_ZOOM,
    PRINT_ZOOM_LABEL,
    PRINT_ZOOM_TYPE,
    clearPrintZoom,
    normalisePlacement,
    normalisePrintOffset,
    normalisePrintZoom,
    printPlacementFor,
    printTypeKey,
    printTypeLabel,
    printZoomEntries,
    printZoomFor,
    readPrintZooms,
    writePrintZoom,
  } = await import(MODULE);

  check("the office's file names belong to the series", () => {
    // The example the office sends: BG/02/FI26200420 written with underscores.
    eq(printTypeKey("BG_02_FI26200420.pdf"), PRINT_ZOOM_TYPE, "the real file name");
    eq(printTypeKey("bg_02_fi26200420.PDF"), PRINT_ZOOM_TYPE, "lower case");
    eq(printTypeKey("BG-02-FI26200420.pdf"), PRINT_ZOOM_TYPE, "dashes");
    eq(printTypeKey("BG 02 FI 26200420.pdf"), PRINT_ZOOM_TYPE, "spaces");
    eq(printTypeKey("BG/02/FI26200420.pdf"), PRINT_ZOOM_TYPE, "the document's own number");
    eq(printTypeKey("BG02FI26200420.pdf"), PRINT_ZOOM_TYPE, "no separators at all");
    eq(printTypeKey("BG_02_FI.pdf"), PRINT_ZOOM_TYPE, "a file without the number");
  });

  check("nothing else is dragged into it", () => {
    eq(printTypeKey("CCF_000149.pdf"), "", "another office document");
    eq(printTypeKey("policy.pdf"), "", "a plain name");
    eq(printTypeKey("BG_02_FILM.pdf"), "", "a name that only starts like one");
    eq(printTypeKey(""), "", "empty");
    eq(printTypeKey(null), "", "null");
    eq(printTypeKey(undefined), "", "undefined");
  });

  check("the series is written the way the office writes it", () => {
    eq(printTypeLabel(PRINT_ZOOM_TYPE), PRINT_ZOOM_LABEL, "the label");
    eq(PRINT_ZOOM_LABEL, "BG/02/FI");
  });

  check("a stored zoom is a percentage inside the range", () => {
    eq(normalisePrintZoom(96), 96);
    eq(normalisePrintZoom(96.4), 96, "rounded");
    eq(normalisePrintZoom("88"), 88, "a string from the slider");
    eq(normalisePrintZoom(120), 120, "above 100 % is allowed now");
    eq(normalisePrintZoom(MIN_PRINT_ZOOM - 20), MIN_PRINT_ZOOM, "clamped up");
    eq(normalisePrintZoom(MAX_PRINT_ZOOM + 20), MAX_PRINT_ZOOM, "clamped down");
    eq(MAX_PRINT_ZOOM, 150, "the ceiling the slider shows");
    eq(DEFAULT_PRINT_ZOOM, 100, "where a new calibration starts");
    eq(normalisePrintZoom(0), null, "zero is not a zoom");
    eq(normalisePrintZoom(-5), null, "a negative zoom");
    eq(normalisePrintZoom("abc"), null, "not a number");
    eq(normalisePrintZoom(null), null, "null");
    eq(normalisePrintZoom(undefined), null, "undefined");
  });

  check("the offset is a tenth of a percent, inside its own limit", () => {
    eq(normalisePrintOffset(2.44), 2.4, "one decimal");
    eq(normalisePrintOffset("-3.14"), -3.1, "a string from the drag");
    eq(normalisePrintOffset(MAX_PRINT_OFFSET + 40), MAX_PRINT_OFFSET, "clamped right");
    eq(normalisePrintOffset(-MAX_PRINT_OFFSET - 40), -MAX_PRINT_OFFSET, "clamped left");
    eq(normalisePrintOffset("sideways"), 0, "not a number is the centre");
    eq(normalisePrintOffset(null), 0, "null is the centre");
    eq(MAX_PRINT_OFFSET, 50, "how far the drag may go");
  });

  check("a placement is a zoom plus where the page sits", () => {
    eq(
      JSON.stringify(normalisePlacement({ zoom: 120, dx: 2.5, dy: -1 })),
      JSON.stringify({ zoom: 120, dx: 2.5, dy: -1 })
    );
    // What older stores hold: a bare zoom, drawn centred.
    eq(
      JSON.stringify(normalisePlacement(96)),
      JSON.stringify({ zoom: 96, dx: 0, dy: 0 })
    );
    eq(
      JSON.stringify(normalisePlacement({ zoom: 96 })),
      JSON.stringify({ zoom: 96, dx: 0, dy: 0 }),
      "a placement without an offset is centred"
    );
    eq(normalisePlacement({ zoom: 0 }), null, "no zoom, no placement");
    eq(normalisePlacement("nothing"), null);
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-zoom-"));
  const file = path.join(dir, "print-zoom.json");

  try {
    check("a machine that never calibrated has no zoom", () => {
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), null, "missing store");
      const store = readPrintZooms(file);
      eq(store.problem, "", "a missing store is not a problem");
      eq(printZoomEntries(file).entries.length, 0, "no entries");
    });

    check("the zoom survives a write and a read", () => {
      const result = writePrintZoom(file, PRINT_ZOOM_TYPE, 96);
      eq(result.ok, true, "written");
      eq(result.zoom, 96, "the value stored");
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), 96, "read back");
      const entries = printZoomEntries(file).entries;
      eq(entries.length, 1, "one entry");
      eq(entries[0].key, PRINT_ZOOM_TYPE);
      eq(entries[0].label, PRINT_ZOOM_LABEL, "labelled for the screen");
      eq(entries[0].zoom, 96);
      eq(entries[0].dx, 0, "a bare zoom is centred");
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      eq(raw.zooms[PRINT_ZOOM_TYPE].zoom, 96, "the file is JSON with the series in it");
    });

    check("a zoom and a position survive a write and a read", () => {
      const result = writePrintZoom(file, PRINT_ZOOM_TYPE, { zoom: 120, dx: 4.5, dy: -2 });
      eq(result.ok, true, "written");
      eq(result.zoom, 120);
      eq(result.dx, 4.5);
      eq(result.dy, -2);
      const placed = printPlacementFor(file, PRINT_ZOOM_TYPE);
      eq(placed.zoom, 120, "the zoom above 100 %");
      eq(placed.dx, 4.5, "moved right");
      eq(placed.dy, -2, "moved down");
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      eq(raw.zooms[PRINT_ZOOM_TYPE].dx, 4.5, "the offset is what was written");
      eq(raw.version, 2, "the store says what it holds");
    });

    check("a store from before the offset still reads", () => {
      // What version 1 wrote: a plain number per series.
      fs.writeFileSync(file, JSON.stringify({ version: 1, zooms: { [PRINT_ZOOM_TYPE]: 94 } }));
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), 94, "the zoom is kept");
      const placed = printPlacementFor(file, PRINT_ZOOM_TYPE);
      eq(placed.dx, 0, "an old calibration is centred");
      eq(placed.dy, 0);
    });

    check("a value out of range is clamped, not refused", () => {
      eq(writePrintZoom(file, PRINT_ZOOM_TYPE, 10).zoom, MIN_PRINT_ZOOM);
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), MIN_PRINT_ZOOM);
      eq(writePrintZoom(file, PRINT_ZOOM_TYPE, 500).zoom, MAX_PRINT_ZOOM);
    });

    check("a reset forgets the series - the next print asks again", () => {
      writePrintZoom(file, PRINT_ZOOM_TYPE, { zoom: 94, dx: 6, dy: -3 });
      const result = clearPrintZoom(file, PRINT_ZOOM_TYPE);
      eq(result.ok, true);
      eq(result.removed.length, 1, "one series was removed");
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), null, "the zoom is gone");
      eq(printPlacementFor(file, PRINT_ZOOM_TYPE), null, "the position is gone with it");
      // Reading after the reset in the SAME run is what the print path does: the
      // store is never cached, so a reset bites on the very next job.
      eq(printZoomEntries(file).entries.length, 0);
    });

    check("a hand-edited file is read, not trusted", () => {
      fs.writeFileSync(file, JSON.stringify({ version: 1, zooms: { [PRINT_ZOOM_TYPE]: 30 } }));
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), MIN_PRINT_ZOOM, "clamped on the way in");
      fs.writeFileSync(file, JSON.stringify({ version: 1, zooms: { [PRINT_ZOOM_TYPE]: "high" } }));
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), null, "a value that is not a number");
    });

    check("a damaged store is reported, not thrown", () => {
      fs.writeFileSync(file, "{ this is not json");
      const store = readPrintZooms(file);
      eq(store.problem.length > 0, true, "the problem is said out loud");
      eq(printZoomFor(file, PRINT_ZOOM_TYPE), null, "nothing is printed with it");
      fs.writeFileSync(file, JSON.stringify([1, 2, 3]));
      ok(readPrintZooms(file).problem, "an unexpected shape is reported too");
    });

    check("a store that cannot be written says why", () => {
      const blocked = path.join(file, "not-a-directory", "print-zoom.json");
      const result = writePrintZoom(blocked, PRINT_ZOOM_TYPE, 90);
      eq(result.ok, false, "it did not pretend to save");
      ok(result.error, "and it carries the reason");
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
