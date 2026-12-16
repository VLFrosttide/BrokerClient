"use strict";

// Node test for the hand-off between the board and a request's page
// (renderer/pageHandoff.js): which request the page opens, and the toast the
// board shows when the page comes back.
//
// Runs the REAL renderer file in a vm, with a storage it can be given, so
// nothing here depends on a browser.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "pageHandoff.js"),
    "utf8"
  ),
  CTX,
  { filename: "pageHandoff.js" }
);
const {
  storeRequestPageTarget,
  storePolicyPageTarget,
  takeRequestPageTarget,
  clearRequestPageTarget,
  storeFlashToast,
  takeFlashToast,
} = CTX;

// The keys themselves live as `const`s in the page script, which a vm does not
// put on the global object; the literals are what they are.
const REQUEST_TARGET_KEY = "requestPageTarget";
const FLASH_TOAST_KEY = "flashToast";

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
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/** A localStorage stand-in that can also be full or missing. */
function fakeStorage(options) {
  const opts = options || {};
  const data = new Map();
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      if (opts.full) throw new Error("QuotaExceededError");
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

check("the request id is what travels, nothing else", () => {
  const storage = fakeStorage();
  eq(storeRequestPageTarget(42, storage), true);
  eq(storage.getItem(REQUEST_TARGET_KEY), JSON.stringify({ id: 42 }));
});

check("the page it was opened from travels with the id", () => {
  const storage = fakeStorage();
  eq(storeRequestPageTarget(42, { origin: "history" }, storage), true);
  eq(takeRequestPageTarget(storage), { id: 42, origin: "history" });
});

check("taking the target clears it, so a reload cannot reopen it", () => {
  const storage = fakeStorage();
  storeRequestPageTarget(7, storage);
  eq(takeRequestPageTarget(storage), { id: 7 });
  eq(storage.getItem(REQUEST_TARGET_KEY), null, "cleared");
  eq(takeRequestPageTarget(storage), null, "the second read finds nothing");
});

check("a garbage target is ignored instead of half-read", () => {
  const storage = fakeStorage();
  storage.setItem(REQUEST_TARGET_KEY, "{not json");
  eq(takeRequestPageTarget(storage), null);
  storage.setItem(REQUEST_TARGET_KEY, JSON.stringify({ id: "x" }));
  eq(takeRequestPageTarget(storage), null);
  storage.setItem(REQUEST_TARGET_KEY, JSON.stringify({ id: -3 }));
  eq(takeRequestPageTarget(storage), null);
});

check("an impossible id is never stored", () => {
  const storage = fakeStorage();
  eq(storeRequestPageTarget(0, storage), false);
  eq(storeRequestPageTarget("nonsense", storage), false);
  eq(storage.data.size, 0);
});

check("a new request clears an old target", () => {
  const storage = fakeStorage();
  storeRequestPageTarget(9, storage);
  clearRequestPageTarget(storage);
  eq(takeRequestPageTarget(storage), null);
});

check("an email policy travels by its blanc number, with its origin", () => {
  const storage = fakeStorage();
  eq(storePolicyPageTarget("174505", { origin: "history" }, storage), true);
  eq(storage.getItem(REQUEST_TARGET_KEY), JSON.stringify({ policy: "174505", origin: "history" }));
  eq(takeRequestPageTarget(storage), { policy: "174505", origin: "history" });
  eq(takeRequestPageTarget(storage), null, "shown once");
});

check("a blank policy blanc is never stored", () => {
  const storage = fakeStorage();
  eq(storePolicyPageTarget("", storage), false);
  eq(storePolicyPageTarget("   ", storage), false);
  eq(storage.data.size, 0);
});

check("the toast travels as a key, so the next page translates it", () => {
  const storage = fakeStorage();
  eq(storeFlashToast("requests.form.sent", "success", storage), true);
  eq(takeFlashToast(storage), { key: "requests.form.sent", type: "success" });
  eq(takeFlashToast(storage), null, "shown once");
});

check("a toast without a type is still a toast", () => {
  const storage = fakeStorage();
  storeFlashToast("requests.form.queued", "", storage);
  eq(takeFlashToast(storage), { key: "requests.form.queued", type: "" });
});

check("storage that refuses to write loses nothing in the flow", () => {
  const full = fakeStorage({ full: true });
  eq(storeRequestPageTarget(1, full), false, "the caller is told");
  eq(storeFlashToast("requests.form.sent", "success", full), false);
  eq(takeRequestPageTarget(full), null);
});

check("no storage at all is not a crash", () => {
  eq(storeRequestPageTarget(1, null), false, "nothing is claimed to be stored");
  eq(takeRequestPageTarget(null), null, "and nothing comes back");
  ok(FLASH_TOAST_KEY, "the keys exist for the pages");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
