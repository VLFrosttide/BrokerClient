"use strict";

// Node test for src/scanPrepare.js - the straightening and panel reading done
// before the OCR engine sees a scan.
//
// In the client the pixels go through Electron's nativeImage; here a stand-in
// keeps the pixels it is handed (a bitmap encodes to a marker buffer that
// decodes back to the same pixels) and the OCR reader is a fake, so what is
// checked is the glue the office client's kiosk kept in its main.js: which
// picture is read, what the straightener hands back and what reaches the form.
//
// Run with:  node test/client/scanPrepare.test.cjs   (or: npm test)

const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");

const OUTLINE = [180, 150, 120]; // BGRA of the printed blue
const DARK = [25, 25, 25];
const PAPER = [238, 238, 238];

function makeCanvas(width, height) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = PAPER[0];
    data[i + 1] = PAPER[1];
    data[i + 2] = PAPER[2];
    data[i + 3] = 255;
  }
  return { width, height, data };
}
function fillRect(image, x0, y0, x1, y1, color) {
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(image.height, Math.round(y1)); y += 1) {
    for (let x = Math.max(0, Math.round(x0)); x < Math.min(image.width, Math.round(x1)); x += 1) {
      const i = (y * image.width + x) * 4;
      image.data[i] = color[0];
      image.data[i + 1] = color[1];
      image.data[i + 2] = color[2];
      image.data[i + 3] = 255;
    }
  }
}

// The certificate the office's tenants scan: a landscape page with a thick blue
// outline and the thicker spine bar between its two panels.
function certificatePage(width = 480, height = 320) {
  const page = makeCanvas(width, height);
  const border = 12;
  fillRect(page, 0, 0, border, height, OUTLINE);
  fillRect(page, width - border, 0, width, height, OUTLINE);
  fillRect(page, 0, 0, width, border, OUTLINE);
  fillRect(page, 0, height - border, width, height, OUTLINE);
  fillRect(page, width / 2 - 8, 0, width / 2 + 8, height, OUTLINE);
  for (let y = 40; y < height - 30; y += 26) {
    fillRect(page, 30, y, width * 0.42, y + 2, DARK);
    fillRect(page, width * 0.55, y, width * 0.88, y + 2, DARK);
  }
  return page;
}

// Puts the page into a bigger canvas: a photograph of the paper on a desk.
function photograph(page, canvasWidth = 640, canvasHeight = 760) {
  const canvas = makeCanvas(canvasWidth, canvasHeight);
  const left = Math.round((canvasWidth - page.width) / 2);
  const top = Math.round((canvasHeight - page.height) / 2);
  for (let y = 0; y < page.height; y += 1) {
    for (let x = 0; x < page.width; x += 1) {
      const si = (y * page.width + x) * 4;
      const di = ((y + top) * canvasWidth + (x + left)) * 4;
      canvas.data[di] = page.data[si];
      canvas.data[di + 1] = page.data[si + 1];
      canvas.data[di + 2] = page.data[si + 2];
      canvas.data[di + 3] = 255;
    }
  }
  return canvas;
}

/**
 * A nativeImage stand-in over plain BGRA pixels. A bitmap "encodes" to a marker
 * buffer (the pixels, base64) that decodes back to the same bitmap - the reader
 * round-trips its crops through JPEG, and the pixels have to survive that.
 */
function fakeNativeImage(files) {
  const EMPTY = { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), toBitmap: () => Buffer.alloc(0) };
  const bitmap = (width, height, data) => ({
    isEmpty: () => !width || !height || !data || data.length === 0,
    getSize: () => ({ width, height }),
    toBitmap: () => Buffer.from(data),
    toJPEG: () => Buffer.from(JSON.stringify({ w: width, h: height, d: Buffer.from(data).toString("base64") })),
    resize({ width: w, height: h }) {
      const out = Buffer.alloc(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const sx = Math.min(width - 1, Math.floor((x * width) / w));
          const sy = Math.min(height - 1, Math.floor((y * height) / h));
          const si = (sy * width + sx) * 4;
          const di = (y * w + x) * 4;
          out[di] = data[si];
          out[di + 1] = data[si + 1];
          out[di + 2] = data[si + 2];
          out[di + 3] = 255;
        }
      }
      return bitmap(w, h, out);
    },
  });
  return {
    createFromPath(file) {
      const image = files[file];
      return image ? bitmap(image.width, image.height, image.data) : EMPTY;
    },
    createFromBitmap(data, size) {
      return bitmap(size.width, size.height, data);
    },
    createFromBuffer(bytes) {
      try {
        const parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
        return bitmap(parsed.w, parsed.h, Buffer.from(parsed.d, "base64"));
      } catch (err) {
        return EMPTY;
      }
    },
  };
}

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.stack) || err));
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}

(async () => {
  const { createScanPreparer, SCAN_PICTURE_EXTENSIONS } = await import(
    pathToFileURL(path.join(ROOT, "src", "scanPrepare.js")).href
  );
  const { scanRecord } = await import(pathToFileURL(path.join(ROOT, "src", "scans.js")).href);

  const lines = [];
  const log = {
    log: (message) => lines.push(String(message)),
    error: (message) => lines.push(String(message)),
  };

  // A reader that records what it was handed and answers like the engine does.
  function fakeReader(pages = null) {
    const calls = [];
    const read = async (file, options = {}) => {
      calls.push({ file, options });
      const sections = Array.isArray(options.sections) ? options.sections : [];
      return sections.map((section) => ({
        section,
        texts: [
          {
            language: "tr-TR",
            text: "PLAKA\n34 CGR 718",
            lines: [
              {
                text: "PLAKA",
                words: [{ text: "PLAKA", x: 10, y: 10, width: 40, height: 12 }],
              },
              {
                text: "34 CGR 718",
                words: [{ text: "34 CGR 718", x: 10, y: 30, width: 80, height: 12 }],
              },
            ],
          },
        ],
      })).map((page, index) => (pages && pages[index] ? { ...page, ...pages[index] } : page));
    };
    return { read, calls };
  }

  await check("only pictures are straightened: a PDF is read as it is", async () => {
    const files = {};
    const reader = fakeReader();
    const prepare = createScanPreparer({ nativeImage: fakeNativeImage(files), log, recognize: reader.read });
    eq(await prepare("C:\\scans\\policy.pdf"), null, "a PDF comes back as it is");
    eq(reader.calls.length, 0, "nothing was read by the straightener");
    ok(SCAN_PICTURE_EXTENSIONS.has(".jpg"), "pictures are the straightener's own");
    ok(!SCAN_PICTURE_EXTENSIONS.has(".pdf"), "a PDF is not");
  });

  await check("a picture with no certificate outline is left alone", async () => {
    const files = { "blank.jpg": makeCanvas(600, 400) };
    const reader = fakeReader();
    const prepare = createScanPreparer({ nativeImage: fakeNativeImage(files), log, recognize: reader.read });
    eq(await prepare("blank.jpg"), null, "no outline, nothing done");
    eq(reader.calls.length, 0, "the engine never saw it");
  });

  await check("a picture the client cannot open is left alone", async () => {
    const prepare = createScanPreparer({ nativeImage: fakeNativeImage({}), log, recognize: fakeReader().read });
    eq(await prepare("gone.jpg"), null, "an unreadable file");
  });

  await check("a photograph of the certificate is straightened, split and read", async () => {
    const photo = photograph(certificatePage());
    const files = { "C:\\scans\\photo.jpg": photo };
    const reader = fakeReader();
    const before = lines.length;
    const prepare = createScanPreparer({ nativeImage: fakeNativeImage(files), log, recognize: reader.read });
    const prepared = await prepare("C:\\scans\\photo.jpg");
    ok(prepared, "the straightener answered");
    ok(prepared.plan.split.ok, "the two panels were found");
    ok(prepared.plan.split.spineWidth > 0, "the spine was measured");
    ok(prepared.plan.width > 0 && prepared.plan.height > 0, "an upright page size");
    ok(prepared.width === prepared.plan.width, "the picture matches the plan");
    ok(typeof prepared.base64 === "string" && prepared.base64.length > 0, "a paper copy to print");
    ok(prepared.previewPlan && prepared.previewPlan.ok, "the preview can be rebuilt later");
    eq(prepared.pages.map((page) => page.section), ["left", "right"], "one OCR page per panel");
    ok(prepared.panelRead && prepared.panelRead.left && prepared.panelRead.right, "both sides read");
    ok(reader.calls.length > 0, "the OCR reader was used");
    ok(
      reader.calls.every((call) => (call.options.images || []).length > 0),
      "the engine read panel pictures, not the photograph"
    );
    ok(lines.slice(before).some((line) => line.includes("panels:")), "what was read is logged");
  });

  await check("the straightener answers with a record the form can use", async () => {
    const photo = photograph(certificatePage());
    const files = { "photo.jpg": photo };
    const prepare = createScanPreparer({
      nativeImage: fakeNativeImage(files),
      log,
      recognize: fakeReader().read,
    });
    const prepared = await prepare("photo.jpg");
    const record = scanRecord(prepared.pages, { panel: prepared.panelRead });
    ok(record && typeof record.fields === "object", "a record");
    ok(Array.isArray(record.rows), "the rows the broker can copy");
    eq(record.fields.Otomobil, undefined, "no type without a certificate panel");
  });

  await check("a straightener that fails answers null and the scan is read as it is", async () => {
    const broken = {
      createFromPath: () => {
        throw new Error("decoder fell over");
      },
    };
    const prepare = createScanPreparer({ nativeImage: broken, log, recognize: fakeReader().read });
    eq(await prepare("whatever.jpg"), null, "no picture, no straightening");
    ok(
      lines.some((line) => line.includes("could not be straightened")),
      "the failure is logged"
    );
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
