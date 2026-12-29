"use strict";

// Preparing a scan before it is read.
//
// A scan dropped into Desktop\Scans is usually a photograph or a scan of a
// vehicle registration certificate: sideways or upside down, turned by a few
// degrees, only partly filling the picture, printed in two panels with a spine
// between them. The OCR engine only undoes the quarter turn a phone stores in
// EXIF, so the page is straightened and cropped here first - in memory, with
// Electron's nativeImage: the picture the OCR engine then reads is the bytes
// handed back, never a file on disk.
//
// Ported from the office client's main.js (the walk-in kiosk's
// PrepareScanPicture, ScanPreview and the panel readers' glue). nativeImage,
// the logger and the OCR reader are passed in, so this module has no Electron
// import of its own (test/client/scans.test.cjs loads it with a fake).
//
// The way up comes from the QR code the page prints in its bottom right corner
// (jsQR, or the code's dark block - src/scanOrient.js). When neither can be read
// the OCR engine itself decides: it reads the certificate's printed words in
// the page that is the right way up and only gibberish in the one turned over.
import path from "node:path";
import { analyzeScan, orientScan, flipPlan } from "./scanOrient.js";
import { panelCrops } from "./scanSplit.js";
import {
  analyzeLeftPanel,
  analyzeRightPanel,
  readLeftPanel,
  readRightPanel,
  pageWords,
  grayLevels,
  engineScale,
} from "./scanPanels.js";
import { recognizeFile, scanWordHits } from "./scans.js";

// The file types the straightener handles. A PDF is read by the OCR engine as
// it is: its pages have no outline to find.
export const SCAN_PICTURE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".bmp"]);

// The certificate's panels are read in ONE pass: a 5x upscaled greyscale copy
// with the levels stretched (the best single pass in the office client's
// measurements). The OCR word rectangles come back in the scaled picture
// (halved/scaled by the engine's own Read-Frame, see engineScale in
// src/scanPanels.js).
const PANEL_READ_SCALE = 5;

/**
 * Build the prepare hook the scans folder watcher calls
 * (`prepare(file) -> { image, base64, previewPlan, pages, panelRead, ... }`).
 *
 * @param {{nativeImage: Object, log?: Object, recognize?: Function}} options
 * @returns {(file: string) => Promise<Object|null>}
 */
export function createScanPreparer({ nativeImage, log = console, recognize = recognizeFile } = {}) {
  const name = (file) => path.basename(String(file || ""));

  // The pixels of an encoded JPEG (in memory), or `fallback` when it cannot be
  // decoded. The panel readers were tuned on saved JPEG panels, so the crop is
  // encoded and decoded in memory once so the 5x pass and the grid see the same
  // picture.
  function decodeScanJpeg(bytes, fallback) {
    try {
      const decoded = nativeImage.createFromBuffer(bytes);
      if (decoded.isEmpty()) return fallback;
      const size = decoded.getSize();
      return { width: size.width, height: size.height, data: decoded.toBitmap() };
    } catch (err) {
      return fallback;
    }
  }

  // One panel's pixels as the readers were tuned on (JPEG 92): the crop is
  // encoded and decoded in memory once - a few milliseconds - so the 5x pass
  // and the grid see the same picture.
  function panelPicture(panel) {
    try {
      const encoded = nativeImage
        .createFromBitmap(Buffer.from(panel.data), {
          width: panel.width,
          height: panel.height,
        })
        .toJPEG(92);
      return decodeScanJpeg(encoded, panel);
    } catch (err) {
      return panel;
    }
  }

  // One panel as the OCR engine reads it: greyscale + levels stretched, upscaled
  // PANEL_READ_SCALE times with nativeImage's best filter, JPEG 95 - in memory.
  function panelScaledPicture(panel) {
    const pixels = panelPicture(panel);
    const gray = grayLevels(pixels);
    return nativeImage
      .createFromBitmap(Buffer.from(gray.data), {
        width: gray.width,
        height: gray.height,
      })
      .resize({
        width: Math.round(gray.width * PANEL_READ_SCALE),
        height: Math.round(gray.height * PANEL_READ_SCALE),
        quality: "best",
      })
      .toJPEG(95);
  }

  // The scale the OCR words of one panel pass are in: the panel's own upscale
  // times what the engine's Read-Frame did to the picture it was handed.
  function panelWordScale(panel) {
    const width = Math.round(panel.width * PANEL_READ_SCALE);
    const height = Math.round(panel.height * PANEL_READ_SCALE);
    return PANEL_READ_SCALE * engineScale(width, height);
  }

  function pageOcrText(page) {
    const texts = page && page.texts ? page.texts : [];
    return texts.map((entry) => entry.text || "").join(" ");
  }

  // How many of the certificate's printed words an OCR read of one picture finds.
  async function scanPictureWords(file, image) {
    try {
      const pages = await recognize(file, { image });
      const text = pages
        .map((page) => page.texts.map((entry) => entry.text).join(" "))
        .join(" ");
      return { hits: scanWordHits(text), length: text.replace(/\s+/g, " ").trim().length };
    } catch (err) {
      log.error(
        `[Scans] "${name(file)}" could not be read while choosing the way up: ${String(
          (err && err.message) || err
        )}`
      );
      return { hits: -1, length: 0 };
    }
  }

  // The upright colour page, trimmed to the certificate's outline: what the
  // paper copy is printed from.
  function scanPreview(image, plan) {
    const trimmed = orientScan(image, plan, { trim: true });
    const safe =
      trimmed.cropped &&
      trimmed.width >= plan.size.width * 0.85 &&
      trimmed.height >= plan.size.height * 0.85;
    const page = safe ? trimmed : orientScan(image, plan);
    return nativeImage
      .createFromBitmap(Buffer.from(page.data), {
        width: page.width,
        height: page.height,
      })
      .toJPEG(92)
      .toString("base64");
  }

  /** Straighten, split and read the panels of one scanned picture. */
  async function prepare(file) {
    let fallback = null;
    try {
      if (!SCAN_PICTURE_EXTENSIONS.has(path.extname(String(file || "")).toLowerCase())) {
        return null;
      }
      const picture = nativeImage.createFromPath(file);
      if (picture.isEmpty()) return null;
      const size = picture.getSize();
      const image = { width: size.width, height: size.height, data: picture.toBitmap() };
      const plan = analyzeScan(image);
      if (!plan.ok) return null;

      const encode = (result) =>
        nativeImage
          .createFromBitmap(Buffer.from(result.data), {
            width: result.width,
            height: result.height,
          })
          .toJPEG(92);

      let chosenPlan = plan;
      // Keep the original colours and centre spine. The trimmed preview must not
      // change the pixels or coordinates used by the two OCR readers.
      const preview = () => {
        try {
          return scanPreview(image, chosenPlan);
        } catch {
          return bytes.toString("base64");
        }
      };
      const previewPlan = () => {
        const { crop, trim, angle, flip, size } = chosenPlan;
        return { ok: true, crop, trim, angle, flip, size };
      };
      let fixed = orientScan(image, plan);
      let bytes = encode(fixed);
      fallback = () => ({ image: bytes, base64: preview(), previewPlan: previewPlan() });
      let orientation = plan.qr.method;
      const base = name(file);

      // The two panels the certificate is printed in: outer blue border cut off
      // and the whole spine band dropped (src/scanSplit.js panelCrops). A
      // picture with no middle spine is a single-page document: NOT cut, read
      // as before.
      let panels = panelCrops(decodeScanJpeg(bytes, fixed));
      if (!panels.ok) {
        if (plan.qr.method === "none" || !plan.checks.qrBottomRight) {
          const turnedPlan = flipPlan(plan);
          const turned = orientScan(image, turnedPlan);
          const turnedBytes = encode(turned);
          const [upright, flipped] = await Promise.all([
            scanPictureWords(file, bytes),
            scanPictureWords(file, turnedBytes),
          ]);
          const flippedBetter =
            flipped.hits > upright.hits ||
            (flipped.hits === upright.hits && flipped.length > upright.length + 60);
          log.log(
            `[Scans] "${base}" way up by OCR: ${upright.hits} -> ${flipped.hits} words${
              flippedBetter ? " (turned over)" : ""
            }`
          );
          if (flippedBetter) {
            chosenPlan = turnedPlan;
            fixed = turned;
            bytes = turnedBytes;
          }
          orientation = `${orientation}+ocr`;
        }
        return {
          image: bytes,
          base64: preview(),
          previewPlan: previewPlan(),
          width: fixed.width,
          height: fixed.height,
          images: [],
          sections: [],
          plan: {
            angle: chosenPlan.angle,
            turn: chosenPlan.turn,
            tilt: chosenPlan.tilt,
            width: fixed.width,
            height: fixed.height,
            orientation,
            qrText: chosenPlan.qr.text || "",
            aspect: chosenPlan.checks.aspect,
            split: { ok: false, reason: panels.reason },
          },
        };
      }

      // Read the panels: one 5x greyscale pass each. The QR picks the way up
      // when it could be read; when it could not, the engine reads the left
      // panel both ways up and the read that finds the certificate's printed
      // words wins - that page is kept, so nothing is read twice.
      let leftPage = null;
      let rightPage = null;
      const voteByOcr = plan.qr.method === "none" || !plan.checks.qrBottomRight;
      if (voteByOcr) {
        const turnedPlan = flipPlan(plan);
        const turned = orientScan(image, turnedPlan);
        const turnedBytes = encode(turned);
        const turnedPanels = panelCrops(decodeScanJpeg(turnedBytes, turned));
        const uprightBytes = panelScaledPicture(panels.left);
        if (turnedPanels.ok) {
          const flippedBytes = panelScaledPicture(turnedPanels.left);
          const probe = await recognize(file, {
            images: [uprightBytes, flippedBytes],
            sections: ["left|upright", "left|flipped"],
          });
          const uprightHits = scanWordHits(pageOcrText(probe[0]));
          const flippedHits = scanWordHits(pageOcrText(probe[1]));
          const flippedBetter = flippedHits > uprightHits;
          log.log(
            `[Scans] "${base}" way up by OCR (left panel): ${uprightHits} -> ${flippedHits} words${
              flippedBetter ? " (turned over)" : ""
            }`
          );
          if (flippedBetter) {
            chosenPlan = turnedPlan;
            fixed = turned;
            bytes = turnedBytes;
            panels = turnedPanels;
            orientation = `${orientation}+ocr`;
            leftPage = probe[1];
          } else {
            leftPage = probe[0];
            orientation = `${orientation}+ocr`;
          }
        } else {
          // The turned picture has no panels to vote on: keep the upright read.
          const upright = await recognize(file, {
            images: [uprightBytes],
            sections: ["left"],
          });
          leftPage = upright[0];
          orientation = `${orientation}+ocr`;
        }
        const rightBytes = panelScaledPicture(panels.right);
        const rightPages = await recognize(file, {
          images: [rightBytes],
          sections: ["right"],
        });
        rightPage = rightPages[0];
      } else {
        const pictures = [panelScaledPicture(panels.left), panelScaledPicture(panels.right)];
        const pages = await recognize(file, {
          images: pictures,
          sections: ["left", "right"],
        });
        leftPage = pages[0];
        rightPage = pages[1];
      }

      // Place the OCR words into the printed grids and read the mapped fields.
      const leftPixels = panelPicture(panels.left);
      const rightPixels = panelPicture(panels.right);
      const leftGrid = analyzeLeftPanel(leftPixels);
      const rightGrid = analyzeRightPanel(rightPixels);
      const leftRead = readLeftPanel(leftGrid, pageWords(leftPage), panelWordScale(leftPixels), null);
      const rightRead = readRightPanel(
        rightGrid,
        pageWords(rightPage),
        panelWordScale(rightPixels),
        rightPixels.width
      );
      const panelRead = { left: leftRead, right: rightRead };
      log.log(
        `[Scans] "${base}" panels: left grid ${leftGrid.rulesOnGrid}/13, dividers ${leftGrid.dividersFound}/11` +
          `${leftRead.ok ? "" : " (no grid)"}; right grid ${rightGrid.rulesOnGrid}/4` +
          `${rightRead.ok ? "" : " (no grid)"}.`
      );

      // The pages carry their section so a side whose grid was not found can
      // still fall back to the label mapping in scanRecord.
      const pages = [
        { ...leftPage, section: "left" },
        { ...rightPage, section: "right" },
      ];

      return {
        image: bytes,
        base64: preview(),
        previewPlan: previewPlan(),
        width: fixed.width,
        height: fixed.height,
        images: [],
        sections: [],
        pages: pages,
        panelRead: panelRead,
        plan: {
          angle: chosenPlan.angle,
          turn: chosenPlan.turn,
          tilt: chosenPlan.tilt,
          width: fixed.width,
          height: fixed.height,
          orientation,
          qrText: chosenPlan.qr.text || "",
          aspect: chosenPlan.checks.aspect,
          split: { ok: true, cut: panels.cut, spineWidth: panels.spine.width },
          grid: {
            left: { ok: leftGrid.ok, rules: leftGrid.rulesOnGrid, dividers: leftGrid.dividersFound },
            right: { ok: rightGrid.ok, rules: rightGrid.rulesOnGrid },
          },
        },
      };
    } catch (err) {
      log.error(
        `[Scans] "${name(file)}" could not be straightened: ${String(
          (err && err.message) || err
        )}`
      );
      return fallback ? fallback() : null;
    }
  }

  return prepare;
}
