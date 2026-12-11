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
  const landscape = page.width > page.height;
  // The paper is reported the way it sits in the tray; a landscape page needs a
  // landscape sheet, and the printer rotates the paper it feeds.
  const widthPt = landscape ? paper.heightPt : paper.widthPt;
  const heightPt = landscape ? paper.widthPt : paper.heightPt;

  const boxWidth = Math.max(1, widthPt - 2 * inset);
  const boxHeight = Math.max(1, heightPt - 2 * inset);
  const scale = Math.min(1, boxWidth / page.width, boxHeight / page.height);

  return {
    widthPt,
    heightPt,
    scale,
    x: (widthPt - page.width * scale) / 2,
    y: (heightPt - page.height * scale) / 2,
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
 * The same document, with every page fitted onto `paper`.
 *
 * @param {Buffer} bytes
 * @param {{widthPt: number, heightPt: number, insetPt: number}} paper
 * @returns {Promise<{bytes: Buffer, pages: number, scale: number}|null>} null when
 *   the document cannot be rewritten (damaged, encrypted, no pages) - the caller
 *   then prints the original.
 */
export async function fitPdfToPaper(bytes, paper) {
  if (!bytes || !bytes.length) return null;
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
      const plan = fitPlan(sourcePage.getSize(), paper);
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
