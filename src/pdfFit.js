"use strict";

// Shrinking a PDF onto the paper before Chromium prints it.
//
// Chromium prints a PDF at 100 % of its own page box and applies neither
// `margins` nor `scaleFactor` to it (measured on Electron 45.5.0; the scaling
// option for a PDF frame is `kSourceSize` - see src/paperSize.js for the whole
// story). A page whose ink reaches into the printer's unprintable border is
// therefore CUT, which is what the brokers reported, and what Acrobat does not
// do because it fits the page to the paper first.
//
// So the page is fitted here instead: every page is redrawn onto a page of the
// printer's own paper, scaled down (never up) until it clears the printable area,
// and centred. What Chromium then prints at 100 % already fits, whatever it does
// with margins and paper sizes.
//
// The page is embedded as a Form XObject (`embedPdf`), so the document stays
// VECTOR: text stays text, lines stay lines, and the file only grows by the
// cross-reference tables pdf-lib adds.
//
// pdf-lib is the one dependency this client takes for printing, and it is taken
// for this: rewriting a PDF by hand means implementing every corner of the format
// (cross-reference streams, object streams, encryption) that office paperwork
// actually uses. It is loaded on the first PDF that is printed, so starting the
// client does not pay for it. Anything pdf-lib refuses (a damaged or encrypted
// file) is not an error: the caller prints the original document exactly as it
// always did.

// The automatic fit never enlarges a page (fitPlan below). A CALIBRATED zoom may
// - the broker can print a page at 150 % on purpose - but not without a limit:
// this is the guard behind the store's own ceiling.
export const MAX_PLACE_SCALE = 2;

import { imageSize } from "./imageSize.js";

/**
 * The sheet a page is printed on: the printer's paper, turned round for a
 * landscape page (the printer feeds the long side across).
 */
export function sheetFor(page, paper) {
  const landscape = page.width > page.height;
  return {
    widthPt: landscape ? paper.heightPt : paper.widthPt,
    heightPt: landscape ? paper.widthPt : paper.heightPt,
  };
}

/**
 * Where one page goes on the paper.
 *
 * @param {{width: number, height: number}} page  the source page, in points
 * @param {{widthPt: number, heightPt: number, insetPt: number}} paper
 * @returns {{widthPt: number, heightPt: number, scale: number, x: number, y: number}}
 *   the new page's size, the scale for the source page, and where its lower-left
 *   corner goes. `scale` never exceeds 1: a small document is centred at its own
 *   size instead of being blown up.
 */
export function fitPlan(page, paper) {
  const inset = Math.max(0, paper.insetPt || 0);
  const sheet = sheetFor(page, paper);

  const boxWidth = Math.max(1, sheet.widthPt - 2 * inset);
  const boxHeight = Math.max(1, sheet.heightPt - 2 * inset);
  const scale = Math.min(1, boxWidth / page.width, boxHeight / page.height);

  return {
    widthPt: sheet.widthPt,
    heightPt: sheet.heightPt,
    scale,
    x: (sheet.widthPt - page.width * scale) / 2,
    y: (sheet.heightPt - page.height * scale) / 2,
  };
}

/**
 * Where one page goes when the broker has set the scale and the position
 * themselves.
 *
 * This is the calibrated zoom (src/printZoom.js): the page is drawn at exactly
 * that fraction of its own size, centred, and then moved by `offset` - a
 * percentage of the SHEET, so the placement keeps its meaning if the driver
 * later reports a different paper size. There is no shrink towards the printable
 * border: the border is what the broker was calibrating against, and the
 * printer's own report of it differs from machine to machine (which is the bug
 * this feature exists for). Above 100 % the page therefore runs past the sheet
 * and is cut by it - exactly what the preview window shows.
 *
 * @param {{width: number, height: number}} page
 * @param {{widthPt: number, heightPt: number}} paper
 * @param {number} scale  0.05 - MAX_PLACE_SCALE
 * @param {{dx?: number, dy?: number}} [offset]  percent of the sheet; +dx right,
 *   +dy up (the direction the page is drawn in)
 */
export function placePlan(page, paper, scale, offset) {
  const sheet = sheetFor(page, paper);
  const value = Math.min(MAX_PLACE_SCALE, Math.max(0.05, Number(scale) || 1));
  const dx = Number(offset && offset.dx) || 0;
  const dy = Number(offset && offset.dy) || 0;
  return {
    widthPt: sheet.widthPt,
    heightPt: sheet.heightPt,
    scale: value,
    x: (sheet.widthPt - page.width * value) / 2 + (dx / 100) * sheet.widthPt,
    y: (sheet.heightPt - page.height * value) / 2 + (dy / 100) * sheet.heightPt,
  };
}

/**
 * Does this page have anything to draw? pdf-lib refuses to embed a page with no
 * `/Contents` (a blank back side), and it only says so when the document is
 * saved - too late to skip just that page.
 */
function hasContent(page) {
  try {
    const contents = page.node.Contents();
    if (!contents) return false;
    return typeof contents.size === "function" ? contents.size() > 0 : true;
  } catch {
    return true;
  }
}

/**
 * The same document, with every page placed onto `paper`.
 *
 * @param {Buffer} bytes
 * @param {{widthPt: number, heightPt: number, insetPt: number}} paper
 * @param {{scale?: number, offset?: {dx?: number, dy?: number}}} [options]
 *   `scale` is the zoom the broker calibrated for this document's series
 *   (0.5-1.5): the page is then drawn at exactly that size instead of being
 *   shrunk towards the printable border, and moved by `offset` (percent of the
 *   sheet). Without it the automatic fit is used, exactly as before.
 * @returns {Promise<{bytes: Buffer, pages: number, scale: number}|null>} null when
 *   the document cannot be rewritten (damaged, encrypted, no pages) - the caller
 *   then prints the original.
 */
export async function fitPdfToPaper(bytes, paper, options = {}) {
  if (!bytes || !bytes.length) return null;
  const fixed = Number(options.scale);
  const calibrated =
    Number.isFinite(fixed) && fixed > 0 && fixed <= MAX_PLACE_SCALE ? fixed : null;
  const offset = options.offset || null;
  try {
    const { PDFDocument } = await import("pdf-lib");
    const source = await PDFDocument.load(bytes, {
      // A PDF that only forbids copying is still the broker's own document, and
      // pdf-lib can read it: refusing to print it would be worse than printing it.
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const output = await PDFDocument.create();
    const pageCount = source.getPageCount();
    if (!pageCount) return null;

    let smallest = 1;
    for (let index = 0; index < pageCount; index++) {
      // The page's size is enough to place it, whether or not it has content: a
      // blank back side must not turn into a missing sheet.
      const sourcePage = source.getPage(index);
      const size = sourcePage.getSize();
      const plan = calibrated ? placePlan(size, paper, calibrated, offset) : fitPlan(size, paper);
      smallest = Math.min(smallest, plan.scale);
      const target = output.addPage([plan.widthPt, plan.heightPt]);
      if (!hasContent(sourcePage)) continue;
      const [embedded] = await output.embedPdf(source, [index]);
      if (!embedded) continue;
      target.drawPage(embedded, {
        x: plan.x,
        y: plan.y,
        xScale: plan.scale,
        yScale: plan.scale,
      });
    }

    const saved = await output.save();
    return { bytes: Buffer.from(saved), pages: pageCount, scale: smallest };
  } catch {
    return null;
  }
}

/**
 * The picture, drawn onto a page of the printer's paper.
 *
 * A document delivered as a picture is placed the same way a PDF is: the
 * picture's own size on paper is its pixels at the DPI the server rendered it
 * at (its natural page box), and the page is fitted/placed by `fitPlan` /
 * `placePlan` - so the broker's calibrated zoom and offset apply to pictures
 * exactly as they do to PDFs. The result is a one-page PDF sized to the paper,
 * which Chromium prints at 100 % like any other PDF.
 *
 * Returns null when the bytes are not a JPEG/PNG (pdf-lib embeds only those):
 * the caller then prints the picture the way it always did.
 *
 * @param {Buffer} bytes
 * @param {{widthPt: number, heightPt: number, insetPt: number}} paper
 * @param {{scale?: number, offset?: {dx?: number, dy?: number}, dpi?: number}} [options]
 * @returns {Promise<{bytes: Buffer, pages: number, scale: number}|null>}
 */
export async function fitImageToPaper(bytes, paper, options = {}) {
  if (!bytes || !bytes.length) return null;
  if (!paper || !(paper.widthPt > 0) || !(paper.heightPt > 0)) return null;
  const size = imageSize(bytes);
  if (!size) return null;
  if (size.format !== "jpeg" && size.format !== "png") return null;

  const dpi = Number(options.dpi) > 0 ? Number(options.dpi) : 200;
  const page = {
    width: (size.width * 72) / dpi,
    height: (size.height * 72) / dpi,
  };
  const fixed = Number(options.scale);
  const calibrated =
    Number.isFinite(fixed) && fixed > 0 && fixed <= MAX_PLACE_SCALE ? fixed : null;
  const offset = options.offset || null;

  try {
    const { PDFDocument } = await import("pdf-lib");
    const output = await PDFDocument.create();
    const plan = calibrated
      ? placePlan(page, paper, calibrated, offset)
      : fitPlan(page, paper);
    const sheet = output.addPage([plan.widthPt, plan.heightPt]);
    const picture =
      size.format === "jpeg"
        ? await output.embedJpg(bytes)
        : await output.embedPng(bytes);
    sheet.drawImage(picture, {
      x: plan.x,
      y: plan.y,
      width: page.width * plan.scale,
      height: page.height * plan.scale,
    });
    const saved = await output.save();
    return { bytes: Buffer.from(saved), pages: 1, scale: plan.scale };
  } catch {
    return null;
  }
}
