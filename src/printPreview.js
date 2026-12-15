"use strict";

// The page the broker calibrates the print zoom on.
//
// The zoom setup window (src/zoomWindow.js, renderer/ZoomPage) has to show what
// the printer will be given: the document's CONTENT, at the chosen zoom, on a
// blank sheet of the printer's paper - not the document's own page box, whose
// white rectangle would hide exactly the edges the broker is looking at.
//
// So the preview is built the same way the print is (src/pdfFit.js): every page
// is embedded as a Form XObject and drawn onto a new page of the paper at the
// given scale, centred. Only the page's content reaches that page - text, lines,
// logos, the lot - because `drawPage` draws the content stream and nothing else.
// The new page is the blank A4 sheet underneath.
//
// The one deliberate difference from the print: nothing is shrunk to fit. If the
// content at 96 % still runs past the sheet, the page box cuts it, which is
// exactly what the printer would do - the broker sees the truth and picks a
// smaller zoom. Above 100 % that is the whole point: the head of a form can be
// pushed off the sheet edge on purpose, and the same clip happens on paper.
//
// The broker may also DRAG the page off the centre of the sheet (a form is not
// always centred on the paper). The offset is a percentage of the sheet and is
// applied here exactly as `src/pdfFit.js` applies it to the print, so the window
// and the printer agree.
//
// pdf-lib is loaded here (as in src/pdfFit.js) only when a preview is actually
// built.

import { fitPlan, placePlan } from "./pdfFit.js";
import { MAX_PRINT_ZOOM as MAX_ZOOM, MIN_PRINT_ZOOM as MIN_ZOOM } from "./printZoom.js";
import { imagePageSize, imageSize } from "./imageSize.js";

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
 * The zoom the client would use on its own for this document - the value the
 * slider starts on, so a broker who finds it right only has to press Save.
 *
 * Works for a PDF (its first page) and for a picture (the documents the server
 * renders from PDFs): a picture's page box is its pixels at the DPI it was
 * rendered at (`options.dpi`, 200 by default).
 *
 * @param {Buffer} bytes
 * @param {{widthPt: number, heightPt: number, insetPt: number}} paper
 * @param {{dpi?: number}} [options]
 * @returns {Promise<number|null>} a percent (50-100), or null when the document
 *   cannot be read - which is also the answer to "can this be previewed at all".
 */
export async function suggestedZoom(bytes, paper, options = {}) {
  if (!bytes || !bytes.length) return null;
  if (!paper || !(paper.widthPt > 0) || !(paper.heightPt > 0)) return null;
  if (imageSize(bytes)) {
    const page = imagePageSize(bytes, options.dpi);
    if (!page || !(page.width > 0) || !(page.height > 0)) return null;
    const plan = fitPlan(page, paper);
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(plan.scale * 100)));
  }
  try {
    const { PDFDocument } = await import("pdf-lib");
    const source = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    if (!source.getPageCount()) return null;
    const plan = fitPlan(source.getPage(0).getSize(), paper);
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(plan.scale * 100)));
  } catch {
    return null;
  }
}

/**
 * The document's content on blank sheets of `paper`, at `scale`.
 *
 * A picture document (a PDF the server rendered to a JPEG page) is drawn onto
 * the sheet the same way a PDF page is: its natural size on paper is its pixels
 * at `options.dpi` (200 by default), placed by the same `placePlan`.
 *
 * @param {Buffer} bytes  the document as it arrived
 * @param {{scale: number, paper: {widthPt: number, heightPt: number}, offset?: {dx?: number, dy?: number}, dpi?: number}} options
 * @returns {Promise<{bytes: Buffer, pages: number, scale: number}|null>} null when
 *   the document cannot be read (damaged, encrypted, no pages): the caller then
 *   prints it exactly as it always did instead of asking for a zoom it cannot
 *   show.
 */
export async function buildPreview(bytes, options = {}) {
  if (!bytes || !bytes.length) return null;
  const paper = options.paper;
  if (!paper || !(paper.widthPt > 0) || !(paper.heightPt > 0)) return null;
  const scale = Number(options.scale);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const offset = options.offset || null;

  const picture = imageSize(bytes);
  if (picture) {
    try {
      if (picture.format !== "jpeg" && picture.format !== "png") return null;
      const page = imagePageSize(bytes, options.dpi);
      if (!page || !(page.width > 0) || !(page.height > 0)) return null;
      const { PDFDocument } = await import("pdf-lib");
      const output = await PDFDocument.create();
      const plan = placePlan(page, paper, scale, offset);
      const sheet = output.addPage([plan.widthPt, plan.heightPt]);
      const embedded =
        picture.format === "jpeg"
          ? await output.embedJpg(bytes)
          : await output.embedPng(bytes);
      sheet.drawImage(embedded, {
        x: plan.x,
        y: plan.y,
        width: page.width * plan.scale,
        height: page.height * plan.scale,
      });
      const saved = await output.save();
      return { bytes: Buffer.from(saved), pages: 1, scale };
    } catch {
      return null;
    }
  }

  try {
    const { PDFDocument } = await import("pdf-lib");
    const source = await PDFDocument.load(bytes, {
      // The office's files are sometimes only "protected" against copying; the
      // broker's own document must still be previewable.
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const output = await PDFDocument.create();
    const pageCount = source.getPageCount();
    if (!pageCount) return null;

    for (let index = 0; index < pageCount; index++) {
      const sourcePage = source.getPage(index);
      const plan = placePlan(sourcePage.getSize(), paper, scale, offset);
      const sheet = output.addPage([plan.widthPt, plan.heightPt]);
      if (!hasContent(sourcePage)) continue;
      const [embedded] = await output.embedPdf(source, [index]);
      if (!embedded) continue;
      sheet.drawPage(embedded, {
        x: plan.x,
        y: plan.y,
        xScale: plan.scale,
        yScale: plan.scale,
      });
    }

    const saved = await output.save();
    return { bytes: Buffer.from(saved), pages: pageCount, scale };
  } catch {
    return null;
  }
}
