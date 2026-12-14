"use strict";

// Node test for logging out of the broker client (clearSession in
// renderer/common.js): the session and the per-broker leftovers of that login go,
// the preferences stay, and a storage that refuses removals never makes logging
// out throw.
//
// Why the leftovers matter: two brokers may use the same PC. The rows themselves
// always come from the server with the session's broker, but the History tab's
// saved search (historySearch) carries the previous account's name and numbers,
// and printedDocuments/notificationsUnread belong to that account too.
//
// common.js is loaded in a vm with a localStorage stand-in, the way
// i18n.test.cjs and updateBanner.test.cjs do, so the file under test is the one
// that ships.
//
// Run with:  node test/client/sessionClear.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "renderer", "common.js"), "utf8");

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

/** A localStorage stand-in; `blockRemovals` makes removal fail like a blocked one. */
function fakeStorage(entries, options) {
  const opts = options || {};
  const data = new Map(Object.entries(entries || {}));
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      if (opts.blockRemovals) throw new Error("storage blocked");
      data.delete(key);
    },
  };
}

/** The real common.js in a sandbox with this storage. */
function loadCommon(storage) {
  const CTX = {
    console: { log() {}, warn() {}, error() {} },
    localStorage: storage,
  };
  vm.createContext(CTX);
  vm.runInContext(SOURCE, CTX, { filename: "renderer/common.js" });
  return CTX;
}

/** The real clearSession(), bound to this storage. */
function loadClearSession(storage) {
  const CTX = loadCommon(storage);
  if (typeof CTX.clearSession !== "function") {
    throw new Error("clearSession is not defined by renderer/common.js");
  }
  return CTX.clearSession;
}

/** What a broker's login leaves behind on the computer. */
function signedInStorage(options) {
  return fakeStorage(
    {
      token: "tok-broker7",
      username: "broker7",
      role: "3",
      brokerId: "7",
      lang: "bg",
      autoPrintApproved: "1",
      requestMode: "standard",
      loginNotice: "sessionExpired",
      "hidePrices:broker7": "0",
      "hidePrices:broker9": "1",
      historySearch: JSON.stringify({
        filters: { author: "broker7", policyNumber: "123456" },
        sort: { key: "CreationDate", dir: "desc" },
      }),
      printedDocuments: JSON.stringify(["12:34", "12:35"]),
      notificationsUnread: "3",
      requestsView: "finished",
    },
    options
  );
}

check("logging out drops the session and this account's price cache", () => {
  const storage = signedInStorage();
  loadClearSession(storage)();

  eq(storage.getItem("token"), null, "token");
  eq(storage.getItem("username"), null, "username");
  eq(storage.getItem("role"), null, "role");
  eq(storage.getItem("brokerId"), null, "brokerId");
  eq(storage.getItem("hidePrices:broker7"), null, "this account's price visibility");
  // Another account's entry is not this login's to delete.
  eq(storage.getItem("hidePrices:broker9"), "1", "another account's price visibility");
});

check("logging out drops what this broker left on the computer", () => {
  const storage = signedInStorage();
  loadClearSession(storage)();

  eq(storage.getItem("historySearch"), null, "the History tab's saved search");
  eq(storage.getItem("printedDocuments"), null, "the documents already printed");
  eq(storage.getItem("notificationsUnread"), null, "the unread notification badge");
  eq(storage.getItem("requestsView"), null, "the board's selected tab");
});

check("preferences that are not about a broker survive the logout", () => {
  const storage = signedInStorage();
  loadClearSession(storage)();

  eq(storage.getItem("lang"), "bg", "language");
  eq(storage.getItem("autoPrintApproved"), "1", "auto-print choice");
  eq(storage.getItem("requestMode"), "standard", "request mode");
  eq(storage.getItem("loginNotice"), "sessionExpired", "the one-shot login notice");
});

check("the mode helpers read and write the one preference", () => {
  const storage = fakeStorage({});
  const ctx = loadCommon(storage);
  eq(ctx.readRequestMode(), "express", "the default");
  ctx.storeRequestMode("standard");
  eq(storage.getItem("requestMode"), "standard", "stored");
  eq(ctx.readRequestMode(), "standard", "read back");
  storage.setItem("requestMode", "nonsense");
  eq(ctx.readRequestMode(), "express", "an unknown value falls back to express");
});

check("a storage that refuses removals never makes logging out throw", () => {
  const storage = signedInStorage({ blockRemovals: true });
  const clearSession = loadClearSession(storage);
  clearSession(); // must not throw: clearing is best effort, the redirect is not
  eq(
    storage.getItem("token"),
    "tok-broker7",
    "the entry stayed, as it could not be removed"
  );
});

check("a fresh login drops the previous login's leftovers first", () => {
  // The app can be closed without logging out, so the login page - not only the
  // logout button - has to clear what the previous broker left behind. The call
  // must come BEFORE the new session keys are written, otherwise it would wipe
  // the login it is part of.
  const LOGIN = fs
    .readFileSync(path.join(ROOT, "renderer", "LoginPage", "logic.js"), "utf8")
    .replace(/\r\n/g, "\n");
  const clearAt = LOGIN.indexOf("clearSession();");
  const tokenAt = LOGIN.indexOf('localStorage.setItem("token"');
  if (clearAt < 0) throw new Error("the login page never calls clearSession()");
  if (tokenAt < 0) throw new Error('the login page never writes "token"');
  if (clearAt > tokenAt) {
    throw new Error("clearSession() runs after the new session is written");
  }
  // and common.js must be loaded on that page for the call to resolve
  const PAGE = fs
    .readFileSync(path.join(ROOT, "renderer", "LoginPage", "index.html"), "utf8")
    .replace(/\r\n/g, "\n");
  if (PAGE.indexOf("common.js") > PAGE.indexOf("logic.js")) {
    throw new Error("LoginPage loads logic.js before common.js");
  }
});

if (failed > 0) {
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`\n${passed} passed, ${failed} failed`);
