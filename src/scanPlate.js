"use strict";

// The registration (car) number out of the text of a scanned certificate.
//
// Ported from the office client's pdfFields.js, where the same reader serves
// the policy PDFs: a scan's plate is read by the rule the office already trusts
// (src/scans.js calls it on the plate's own row and on the page's text).
//
// The car number is an 8-character token mixing letters and digits, e.g.
// "34CGR718" (Turkish plate "34 CGR 718") or "59ADJ391". An all-digit run (a
// serial number, a date) and an all-letter word (a country, the make) are never
// a plate. The token that repeats wins; a value that appears only once is used
// only when it is the sole candidate (a document that prints the field once).

// A VIN printed somewhere in the text, as one token or in groups ("WVW ZZZ 1JZ
// 3W386752"). It is letters and digits too, and printed in groups one of its
// parts would look like a plate.
const VIN_RUN =
  /(?<![A-Z0-9])(?:[A-HJ-NPR-Z0-9][\s-]?){16}[A-HJ-NPR-Z0-9](?![A-Z0-9])/gi;

function stripVins(text) {
  return String(text || "").replace(VIN_RUN, " ");
}

// Plates are written with letters that look like Cyrillic ones (С В Е К М Н О
// Р Т Х А). When OCR (or a font map) delivers Cyrillic this puts them back to
// the Latin letters the form and the database use.
const PLATE_LOOKALIKES = {
  А: "A", В: "B", С: "C", Е: "E", К: "K", М: "M", Н: "H",
  О: "O", Р: "P", Т: "T", У: "Y", Х: "X",
};

function latinPlate(token) {
  let out = "";
  for (const ch of token) {
    const upper = ch.toUpperCase();
    out += PLATE_LOOKALIKES[upper] || ch;
  }
  return out;
}

// A plate joined from groups ("34 HEP 488", "CA 1234 AB") must have a plate
// shape, so an IBAN fragment joined the same way ("BG93 UBBS") cannot pass for
// a registration number.
const PLATE_GROUP_SHAPES = [
  /^\d{2}[A-Z]{2,3}\d{3,4}$/, // 34HEP488 / 34 HEP 488 (Turkish)
  /^[A-Z]{1,2}\d{4}[A-Z]{2}$/, // CA1234AB / CA 1234 AB (Bulgarian)
];

//   carNumberFromText("Türkiye 34CGR718 ... 34CGR718 ... 34CGR718") -> "34CGR718"
//   carNumberFromText("serial 26192158")                            -> null
export function carNumberFromText(text, options) {
  const requireRepeat = Boolean(options && options.requireRepeat);
  // The VIN is removed first: it is letters and digits too, and printed in
  // groups one of its parts would look like a plate.
  const source = stripVins(text);
  const candidates = new Map();

  const record = (raw, joined) => {
    const plate = latinPlate(raw).toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(plate)) return;
    if (!/[0-9]/.test(plate) || !/[A-Z]/.test(plate)) return;
    // A value joined from groups must look like a real plate; anything else
    // ("BG93 UBBS" from an IBAN) is dropped no matter how often it repeats.
    if (joined && !PLATE_GROUP_SHAPES.some((shape) => shape.test(plate))) return;
    const seen = candidates.get(plate);
    if (seen) seen.count += 1;
    else candidates.set(plate, { value: plate, count: 1 });
  };

  // The plate as one token: "34HEP488".
  const tokenPattern = /(?<![\p{L}\p{N}])[\p{L}\p{N}]{8}(?![\p{L}\p{N}])/gu;
  for (const match of source.matchAll(tokenPattern)) record(match[0], false);

  // The plate in up to three groups: "34 HEP 488", "34-HEP-488". The text is
  // split on whitespace and hyphens first, then every two or three neighbouring
  // groups are tried, so a group that starts one word earlier ("Türkiye 34 HEP")
  // cannot swallow the real one.
  const groups = source.split(/[\s\u00a0-]+/).filter(Boolean);
  for (let i = 0; i < groups.length; i += 1) {
    for (let take = 2; take <= 3 && i + take <= groups.length; take += 1) {
      const parts = groups.slice(i, i + take);
      if (parts.some((part) => !/^[\p{L}\p{N}]+$/u.test(part))) continue;
      const value = parts.join("");
      if (value.length !== 8) continue;
      record(value, true);
    }
  }

  let best = null;
  for (const candidate of candidates.values()) {
    // ">" keeps the first of two equally frequent tokens.
    if (!best || candidate.count > best.count) best = candidate;
  }
  if (!best) return null;
  if (best.count >= 2) return best.value;
  if (requireRepeat) return null;
  return candidates.size === 1 ? best.value : null;
}
