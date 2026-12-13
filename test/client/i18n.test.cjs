"use strict";

// Node test: every string the client shows exists in Bulgarian, English and
// Turkish.
//
// common.js holds the three dictionaries; this test loads the REAL file in a vm,
// collects every key the renderer files ask for (literal t("...") calls, the
// data-i18n attributes of the pages, and the keys the form model produces) and
// fails when one of them is missing from a language - a missing string shows up
// in the UI as the key itself ("requests.form.filesRequired"), which is worse
// than a wrong translation.
//
// Run with:  node test/client/i18n.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");

const CTX = {
  console,
  localStorage: { getItem: () => null, setItem: () => {} },
};
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(path.join(ROOT, "renderer", "common.js"), "utf8") +
    "\nthis.__I18N = I18N; this.__LANGS = LANGS;",
  CTX,
  { filename: "common.js" }
);
const I18N = CTX.__I18N;
const LANGS = CTX.__LANGS;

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

function jsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsFiles(full));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

// Every page, found rather than listed: a page added later is covered without
// anybody remembering to add it here.
function htmlFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(full));
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

// Every key the code can ask for.
const keys = new Set();
for (const file of jsFiles(path.join(ROOT, "renderer"))) {
  const source = fs.readFileSync(file, "utf8");
  for (const match of source.matchAll(/\bt\(\s*"([^"]+)"/g)) keys.add(match[1]);
  // Error and form definitions carry their key as data.
  for (const match of source.matchAll(/\b(?:messageKey|labelKey):\s*"([^"]+)"/g)) {
    keys.add(match[1]);
  }
}
for (const page of htmlFiles(path.join(ROOT, "renderer"))) {
  const html = fs.readFileSync(page, "utf8");
  for (const match of html.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g)) {
    keys.add(match[1]);
  }
}
// Keys built from data: the status badge, and one label per form field.
for (const status of ["pending", "approved", "rejected", "cancelled"]) {
  keys.add(`requests.status.${status}`);
}
for (const key of [
  "country",
  "clientName",
  "address",
  "chassisNumber",
  "carBrand",
  "carModel",
  "color",
  "carNumber",
  "blancNumber",
  "duration",
  "vehicleType",
  "startDate",
  "message",
]) {
  keys.add(`requests.fields.${key}`);
}
// Carried as data by the form model: the message box's placeholder. Its label
// comes in as labelKey and its hint as a literal t("...") above.
keys.add("requests.form.messagePlaceholder");

check("the dictionaries cover the same languages", () => {
  const expected = ["bg", "en", "tr"];
  if (JSON.stringify(LANGS) !== JSON.stringify(expected)) {
    throw new Error(`LANGS is ${LANGS.join(", ")}`);
  }
  for (const lang of LANGS) {
    if (!I18N[lang]) throw new Error(`${lang} has no dictionary`);
  }
});

for (const lang of LANGS) {
  check(`${lang}: every key the client asks for exists`, () => {
    const missing = [...keys].filter((key) => I18N[lang][key] === undefined).sort();
    if (missing.length) throw new Error("missing: " + missing.join(", "));
  });
}

check("no dictionary has the same key twice", () => {
  const source = fs.readFileSync(path.join(ROOT, "renderer", "common.js"), "utf8");
  // A duplicate silently wins/loses depending on position, so it must not exist.
  for (const lang of LANGS) {
    const block = new RegExp(`\\n  ${lang}: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
    if (!block) throw new Error(`could not read the ${lang} block`);
    const seen = new Map();
    for (const match of block[1].matchAll(/^\s*"([^"]+)":/gm)) {
      seen.set(match[1], (seen.get(match[1]) || 0) + 1);
    }
    const twice = [...seen].filter(([, count]) => count > 1).map(([key]) => key);
    if (twice.length) throw new Error(`${lang}: duplicated ${twice.join(", ")}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
