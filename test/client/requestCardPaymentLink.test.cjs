"use strict";

// The manual "Copy payment link" button on a broker request card: it exists
// only while that request has an open card-payment link, fetches the current
// URL through the broker-only endpoint and puts it on the clipboard - without
// opening the request.
//
// Run with:  node test/client/requestCardPaymentLink.test.cjs

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");
const BOARD = read("renderer/RequestsPage/RequestsPage.js");
const CSS = read("renderer/RequestsPage/RequestsPage.css");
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
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function bodyOf(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

check("the card puts the manual copy button next to its open request button", () => {
  const card = bodyOf(BOARD, "requestCard");
  ok(card.includes("requestPaymentLinkButton(request)"), "the card never asks for the copy button");
  ok(
    /card\.appendChild\(open\);[\s\S]{0,400}card\.appendChild\(copyPaymentLink\)/.test(card),
    "the copy button is not outside the big request button"
  );
});

check("the copy button exists only for an open card payment", () => {
  const helper = bodyOf(BOARD, "requestPaymentLinkButton");
  ok(helper.includes('String(payment.status || "").toLowerCase() !== "open"'), "it does not check the payment status");
  ok(helper.includes("requestIsFinished(request)"), "it would also show on a finished card");
  ok(helper.includes("/client/requests/${Number(request.id)}/payment-link"), "it does not fetch the open link");
  ok(helper.includes("window.bridge.CopyText(url)"), "it does not put the link on the clipboard");
  ok(helper.includes('toast(t("history.payLinkCopied"), "success")'), "there is no copied note");
  ok(helper.includes("event.stopPropagation()"), "clicking it could bubble into opening the card");
  ok(helper.includes("button.disabled = true") && helper.includes("finally"), "a double click could race two copies");
  ok(helper.includes("void loadRequests({ silent: true })"), "an expired link would leave the stale button on the card");
});

check("the card copy button has its own style and all three translations", () => {
  ok(CSS.includes("button.request-card-copy-link"), "no card copy button style");
  ok(CSS.includes("button.request-card-copy-link:hover:not(:disabled)"), "no hover cue");
  for (const key of ["requests.copyPaymentLink", "requests.copyPaymentLinkHint"]) {
    const found = COMMON.split(`"${key}":`).length - 1;
    ok(found === 3, `${key} should exist in en, bg and tr (found ${found})`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
