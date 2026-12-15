"use strict";

// The pixel size of an image document, read from its own bytes.
//
// A document delivered as a picture (the server renders every PDF to JPEG page
// pictures) has no page box the way a PDF has: its natural size on paper is
// its pixels at the DPI it was rendered at (200 by default, reported by the
// server). src/print.js and src/printPreview.js need that size to place the
// picture on the printer's paper at the zoom the broker calibrated, exactly as
// they do for a PDF page. This file only reads the dimensions - no Electron, no
// canvas: plain bytes in, numbers out (test/client/imageSize.test.cjs).
//
// JPEG and PNG are what the server sends; GIF, BMP and WebP are recognised too
// so a picture attached directly is not refused for lack of a size.

/**
 * @param {Buffer|Uint8Array} bytes
 * @returns {{width:number, height:number, format:"jpeg"|"png"|"gif"|"bmp"|"webp"}|null}
 */
export function imageSize(bytes) {
  if (!bytes || typeof bytes.length !== "number" || bytes.length < 12) return null;
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

  // PNG: IHDR is the first chunk, after the 8-byte signature.
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    if (b.length < 24) return null;
    const width = b.readUInt32BE(16);
    const height = b.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height, format: "png" } : null;
  }

  // GIF: logical screen descriptor, little-endian at bytes 6..9.
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    const width = b.readUInt16LE(6);
    const height = b.readUInt16LE(8);
    return width > 0 && height > 0 ? { width, height, format: "gif" } : null;
  }

  // BMP: BITMAPINFOHEADER at offset 14; the height may be negative (top-down).
  if (b[0] === 0x42 && b[1] === 0x4d) {
    if (b.length < 26) return null;
    const width = Math.abs(b.readInt32LE(18));
    const height = Math.abs(b.readInt32LE(22));
    return width > 0 && height > 0 ? { width, height, format: "bmp" } : null;
  }

  // WebP: RIFF....WEBP, then a VP8X / VP8 / VP8L chunk.
  if (
    b.length >= 30 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X" && b.length >= 30) {
      const width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      const height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
      return { width, height, format: "webp" };
    }
    if (chunk === "VP8 " && b.length >= 30) {
      const width = b.readUInt16LE(26) & 0x3fff;
      const height = b.readUInt16LE(28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height, format: "webp" } : null;
    }
    if (chunk === "VP8L" && b.length >= 25) {
      const bits = b.readUInt32LE(21);
      const width = 1 + (bits & 0x3fff);
      const height = 1 + ((bits >> 14) & 0x3fff);
      return width > 0 && height > 0 ? { width, height, format: "webp" } : null;
    }
  }

  // JPEG: walk the segments to the Start Of Frame (SOF0..SOF15, except the
  // DHT/JPG/DAC markers that share the range).
  if (b[0] === 0xff && b[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < b.length) {
      if (b[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = b[offset + 1];
      if (marker === 0xff) {
        offset += 1; // fill byte
        continue;
      }
      // Markers without a payload.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2;
        continue;
      }
      const length = b.readUInt16BE(offset + 2);
      if (
        marker >= 0xc0 && marker <= 0xcf &&
        marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      ) {
        const height = b.readUInt16BE(offset + 5);
        const width = b.readUInt16BE(offset + 7);
        return width > 0 && height > 0 ? { width, height, format: "jpeg" } : null;
      }
      if (length < 2) return null;
      offset += 2 + length;
    }
    return null;
  }

  return null;
}

/**
 * The physical size of a picture on paper, in points: its pixels at `dpi`.
 *
 * @param {Buffer|Uint8Array} bytes
 * @param {number} [dpi]
 * @returns {{width:number, height:number}|null} null when the picture is not readable.
 */
export function imagePageSize(bytes, dpi = 200) {
  const size = imageSize(bytes);
  if (!size) return null;
  const d = Number(dpi) > 0 ? Number(dpi) : 200;
  return {
    width: (size.width * 72) / d,
    height: (size.height * 72) / d,
  };
}
