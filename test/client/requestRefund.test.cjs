"use strict";

// Broker UI for a FULL refund of a card-paid request that has no policy yet:
// a "Request refund" button with a required reason, refund status text, and
// no ability to delete a card-paid request before the refund workflow.

const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const PAY = read("renderer/requestPayment.js");
const VIEW = read("renderer/requestView.js");
const BOARD = read("renderer/RequestsPage/RequestsPage.js");
const CSS = read("renderer/RequestPage/RequestPage.css");
const COMMON = read("renderer/common.js");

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
function ok(v, m) {
  if (!v) throw new Error(m || "expected truthy");
}

check("only a paid request without an insurance offers Request refund", () => {
  ok(PAY.includes('t("requests.refund.button")'));
  ok(PAY.includes('requestStatus !== "approved"'));
  ok(PAY.includes("!request.insuranceBlancNumber"));
  ok(PAY.includes('!["pending", "processing", "refunded"].includes(refundStatus)'));
  ok(PAY.includes("promptRequestRefund(request)"));
});

check("the refund dialog requires a reason and sends it to the server", () => {
  ok(PAY.includes("function promptRequestRefund"));
  ok(PAY.includes("String(input.value || \"\").trim()"));
  ok(PAY.includes("requests.refund.required"));
  ok(PAY.includes("/refund-request"));
  ok(PAY.includes("JSON.stringify({ reason, fault: faultSelect.value || \"none\" })"));
  ok(PAY.includes('toast(t("requests.refund.sent"), "success")'));
  ok(PAY.includes("requests.refund.statusPending"));
});

check("refund statuses are visible and a rejected/failed request can be retried", () => {
  for (const key of [
    "requests.refund.statusPending",
    "requests.refund.statusProcessing",
    "requests.refund.statusRejected",
    "requests.refund.statusFailed",
    "requests.refund.statusRefunded",
    "requests.refund.retryHint",
    "requests.progress.refunded",
  ]) {
    ok(COMMON.includes(`"${key}"`), `${key} missing from translations`);
  }
  ok((COMMON.match(/"requests\.refund\.button":/g) || []).length === 3);
  ok(VIEW.includes('progress === "refunded"'), "board does not show Refunded");
  ok(PAY.includes('status === "refunded"'), "paid section does not handle refunded");
});

check("a card-paid request cannot be removed from the board before refund", () => {
  ok(BOARD.includes("paidAwaitingRefund"));
  ok(BOARD.includes("if (!finished && !paidAwaitingRefund) card.appendChild(requestDeleteButton(request))"));
});

check("refund dialog styles exist", () => {
  for (const cls of [
    ".request-payment-refund",
    ".request-refund-button",
    ".request-refund-textarea",
    ".request-refund-error",
  ]) {
    ok(CSS.includes(cls), `${cls} style missing`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
