"use strict";

// The sheet an image document is printed on.
//
// An image file handed to Chromium as a document is laid out as a WEB PAGE, and
// what comes out of the printer is not the picture:
//
//  * the page is the browser's: an 8 px body margin (plus the print job's own
//    margins) shifts the picture down and to the right, so the sheet looks
//    offset against a PDF of the same document;
//  * the picture is sized in PIXELS read as CSS pixels, and - measured on
//    Electron 45.5.0 - scaled by the size of the off-screen print window, not by
//    the paper. That window is 900x1200 and nobody sees it: a 300 dpi A4 scan
//    (2480x3508) came out ~9 x 13 INCHES on an 8.5 x 11 sheet, cut at the right
//    and bottom edges with the rest spilling onto a second sheet. That is the
//    "the document is offset and the page is cut" report.
//
// So an image is printed from a page of our own instead: no browser margin, the
// picture shrunk (never stretched, never cropped) until it fits the printable
// area of the sheet, and centred there. There is deliberately no `@page` rule -
// the print job's margin setting owns the page box, so `100%` here is the
// printable area the driver can actually put ink on.
//
// No Electron here: plain string in, plain string out
// (test/client/printLayout.test.cjs).

// `src="..."` is an attribute: a bare & or " would end it early. The client
// names the file itself (a hex stamp), so this is only ever the ugly-name case.
function escapeAttribute(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * A printable page carrying one image.
 *
 * @param {string} imageFileName  The image next to the sheet, as written to disk.
 * @param {number} [insetMm]  How far from the paper edge the picture must stay.
 *   The job asks Chromium for the printer's printable area, but a class driver
 *   may claim it can print to the very edge and then let the hardware cut the
 *   picture (src/paperSize.js knows the real border). This is the floor.
 * @returns {string} the HTML of the page.
 */
export function imageSheet(imageFileName, insetMm = 0) {
  const src = escapeAttribute(imageFileName);
  const inset = Math.max(0, Number(insetMm) || 0);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>document</title>
<style>
  /* No browser margin: the printable area is the page. */
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
  /* The padding is inside the page box, so it never grows the sheet. */
  body { box-sizing: border-box; padding: ${inset}mm; display: flex; align-items: center; justify-content: center; }
  /* Fit the sheet, keep the picture's shape: shrink a scan, never blow up a
     small logo and never crop an edge. */
  img { max-width: 100%; max-height: 100%; width: auto; height: auto; }
</style>
</head>
<body><img src="./${src}" alt=""></body>
</html>`;
}
