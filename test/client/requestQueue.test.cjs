"use strict";

// Node test for the offline queue (renderer/requestQueue.js): the requests the
// new-request page keeps when the connection is down, and what the board
// delivers later.
//
// Runs the REAL renderer file in a vm with a storage it can be given.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "requestQueue.js"),
    "utf8"
  ),
  CTX,
  { filename: "requestQueue.js" }
);
const {
  readRequestQueue,
  writeRequestQueue,
  queueRequest,
  isNetworkError,
} = CTX;

// The constants are `const`s inside the page script, which a vm does not expose
// on the global object: the literals are what they are.
const REQUEST_QUEUE_KEY = "queuedRequests";
const REQUEST_QUEUE_LIMIT = 20;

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

function fakeStorage(options) {
  const opts = options || {};
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem(key, value) {
      if (opts.full) throw new Error("QuotaExceededError");
      data.set(key, String(value));
    },
    removeItem: (key) => data.delete(key),
  };
}

check("an empty queue is an empty list", () => {
  eq(readRequestQueue(fakeStorage()), []);
  eq(readRequestQueue(null), []);
});

check("a queued request keeps its payload and an attempt count", () => {
  const storage = fakeStorage();
  const payload = { subject: "Duration: 1 месец", documents: [] };
  eq(queueRequest(payload, storage), true);
  const queue = readRequestQueue(storage);
  eq(queue.length, 1);
  eq(queue[0].payload, payload);
  eq(queue[0].attempts, 0);
  if (!Number.isFinite(queue[0].queuedAt)) throw new Error("queuedAt missing");
});

check("the queue is a list, oldest first", () => {
  const storage = fakeStorage();
  queueRequest({ n: 1 }, storage);
  queueRequest({ n: 2 }, storage);
  eq(readRequestQueue(storage).map((entry) => entry.payload.n), [1, 2]);
});

check("a full storage is reported, never silently swallowed", () => {
  const storage = fakeStorage({ full: true });
  eq(queueRequest({ n: 1 }, storage), false);
  eq(writeRequestQueue([{ payload: {} }], storage), false);
});

check("the queue is capped, newest kept", () => {
  const storage = fakeStorage();
  const entries = [];
  for (let i = 0; i < REQUEST_QUEUE_LIMIT + 5; i++) entries.push({ payload: { n: i } });
  writeRequestQueue(entries, storage);
  const kept = readRequestQueue(storage);
  eq(kept.length, REQUEST_QUEUE_LIMIT);
  eq(kept[kept.length - 1].payload.n, REQUEST_QUEUE_LIMIT + 4);
});

check("an unreadable store is an empty queue, not a crash", () => {
  const storage = fakeStorage();
  storage.setItem(REQUEST_QUEUE_KEY, "{broken");
  eq(readRequestQueue(storage), []);
  storage.setItem(REQUEST_QUEUE_KEY, JSON.stringify({ not: "a list" }));
  eq(readRequestQueue(storage), []);
});

check("a request that never reached the server is worth keeping", () => {
  // Built inside the vm: `instanceof TypeError` compares realms, so a TypeError
  // from this test's realm would not be one to the page's code.
  eq(
    vm.runInContext('isNetworkError(new TypeError("Failed to fetch"))', CTX),
    true,
    "a TypeError is a dead connection"
  );
  eq(
    vm.runInContext(
      'isNetworkError(Object.assign(new Error("x"), { name: "AbortError" }))',
      CTX
    ),
    true,
    "so is a timeout"
  );
});

check("a refusal from the server is not a network error", () => {
  const refused = new Error("Subject is required");
  refused.status = 400;
  eq(isNetworkError(refused), false);
  eq(isNetworkError(null), false);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
