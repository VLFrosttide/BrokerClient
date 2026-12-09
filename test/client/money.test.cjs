"use strict";

// Node test for the euro formatter (renderer/money.js).
//
// The broker client is EUR-only: no screen asks for a currency, so this is the
// one place an amount is turned into text.
//
// Run with:  node test/client/money.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console, Intl };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "..", "..", "renderer", "money.js"), "utf8"),
  CTX,
  { filename: "money.js" }
);
const { formatEuro, formatAmount } = CTX;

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
    console.log("        " + (err && err.message ? err.message : err));
  }
}
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

check("an amount is printed in euros with two decimals", () => {
  const text = formatEuro(1234.5, "bg");
  if (!text.includes("€")) throw new Error(`no euro sign: ${text}`);
  // The grouping/decimal separators follow the language; the digits do not.
  if (!/1[.\s ]?234/.test(text)) throw new Error(`bad grouping: ${text}`);
  if (!text.includes("50")) throw new Error(`bad decimals: ${text}`);
});

check("no amount prints nothing, never 0,00", () => {
  eq(formatEuro(null), "");
  eq(formatEuro(undefined), "");
  eq(formatEuro(""), "");
  eq(formatEuro("not a number"), "");
});

check("a string amount is accepted (the server sends prices as text)", () => {
  const text = formatEuro("12.5", "en");
  if (!text.includes("12.50")) throw new Error(`bad amount: ${text}`);
});

check("more than two decimals are rounded", () => {
  const text = formatEuro("12.345", "en");
  if (!text.includes("12.35") && !text.includes("12.34")) {
    throw new Error(`not rounded: ${text}`);
  }
});

check("zero is a real figure and is printed", () => {
  const text = formatEuro(0, "en");
  if (!text.includes("0.00")) throw new Error(`zero lost: ${text}`);
});

check("the plain amount has no symbol", () => {
  eq(formatAmount(2), "2.00");
  eq(formatAmount("9.5"), "9.50");
  eq(formatAmount(null), "");
  eq(formatAmount(""), "");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
