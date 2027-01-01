"use strict";

// The broker's lifecycle labels on a request: Awaiting payment -> Paid -
// pending creation -> Created. The office only receives a "Send & take
// payment" request after payment, so the broker's own board must not call it
// "Awaiting approval" while it is still awaiting the card.
//
// Run with:  node test/client/requestProgress.test.cjs

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const VIEW = fs.readFileSync(path.join(ROOT, "renderer", "requestView.js"), "utf8");
const COMMON = fs.readFileSync(path.join(ROOT, "renderer", "common.js"), "utf8");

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

const ctx = {};
vm.createContext(ctx);
vm.runInContext(VIEW, ctx, { filename: "requestView.js" });
const key = ctx.requestProgressKey;

check("the broker sees awaiting payment before the card is paid", () => {
  eq(key({ progress: "awaiting_payment", payment: { status: "open" } }), "requests.progress.awaitingPayment");
  eq(key({ progress: "awaiting_payment", payment: { status: "failed" } }), "requests.progress.awaitingPayment");
  eq(key({ progress: "awaiting_payment", payment: null }), "requests.progress.awaitingPayment");
});

check("a paid request in the office queue is Paid - pending creation", () => {
  eq(
    key({ progress: "pending_creation", payment: { status: "paid" } }),
    "requests.progress.paidPendingCreation"
  );
  eq(
    key({ progress: "pending_creation", payment: { status: "open" } }),
    "requests.progress.pendingCreation",
    "an ordinary request with an optional payment is still pending creation"
  );
  eq(key({ progress: "pending_creation", payment: null }), "requests.progress.pendingCreation");
});

check("the office's answer becomes Created / Rejected / Expired", () => {
  eq(key({ progress: "created", payment: { status: "paid" } }), "requests.progress.created");
  eq(key({ progress: "expired", payment: null }), "requests.progress.expired");
  eq(key({ progress: "rejected", payment: { status: "paid" } }), "", "rejected falls back to the status label");
  eq(key({ progress: "cancelled", payment: null }), "", "cancelled falls back to the status label");
  eq(key({}), "", "old payloads without progress keep the raw status label");
});

check("the request badge uses the progress label before the raw status", () => {
  ok(
    /requestProgressKey\(request\) \|\| requestStatusKey\(request\.status\)/.test(VIEW),
    "the badge does not use the lifecycle label"
  );
});

check("every progress label exists in en, bg and tr", () => {
  for (const name of [
    "awaitingPayment",
    "paidPendingCreation",
    "pendingCreation",
    "created",
    "expired",
  ]) {
    eq(
      COMMON.split(`"requests.progress.${name}":`).length - 1,
      3,
      `${name} is not translated in all three languages`
    );
  }
  eq(
    COMMON.split('"requests.payment.createdHint":').length - 1,
    3,
    "the created-request payment hint is not translated in all three languages"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
