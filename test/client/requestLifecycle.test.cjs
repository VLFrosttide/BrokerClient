"use strict";

// Node test for the Requests board after the form moved to its own page: the
// board only lists, every card opens that page, and the X deletes the request.
//
// RequestsPage.js is a whole page (DOM, socket, printing), so the paths are
// checked on the REAL source, the way the other UI tests in this suite do for
// code that cannot run without a browser.
//
// Run with:  node test/client/requestLifecycle.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs
  .readFileSync(path.join(ROOT, "renderer", "RequestsPage", "RequestsPage.js"), "utf8")
  .replace(/\r\n/g, "\n");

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

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = SOURCE.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return SOURCE.slice(start, end + 2);
}

// ---------------------------------------------------------------------------
// The board lists; it does not edit
// ---------------------------------------------------------------------------

check("the board has no form and no modal left", () => {
  ok(!SOURCE.includes(".request-form"), "the form is not built here");
  ok(!SOURCE.includes("openModal("), "there is no modal to open");
  ok(!SOURCE.includes("ModalBody"), "and no modal body to fill");
  ok(!SOURCE.includes("reply-row"), "replying belongs to the request page");
});

check("a card opens the request's page", () => {
  const body = functionBody("requestCard");
  ok(body.includes("openRequestPage(request)"), "a click goes to the page");
  const open = functionBody("openRequestPage");
  ok(open.includes("storeRequestPageTarget(request.id)"), "the id is handed over");
  ok(open.includes("loadPage(REQUEST_PAGE)"), "and the page is loaded");
});

check("a new request is the same page, with nothing to prefill", () => {
  const body = functionBody("openNewRequest");
  ok(body.includes("clearRequestPageTarget()"), "no old request is left behind");
  ok(body.includes("loadPage(REQUEST_PAGE)"), "the page is loaded");
  const render = functionBody("render");
  ok(render.includes("openNewRequest"), "the button is wired to it");
});

check("the page is opened through the bridge, never hard-wired", () => {
  const body = functionBody("loadPage");
  ok(body.includes("bridge.LoadNewPage"), "the allow-listed bridge is used");
  ok(body.includes("window.location.href"), "with a fallback for a plain browser");
});

// ---------------------------------------------------------------------------
// Deleting from a card
// ---------------------------------------------------------------------------

check("every card carries the X", () => {
  const body = functionBody("requestCard");
  ok(body.includes("requestDeleteButton(request)"), "the card builds the X");
});

check("the X is not inside the card's own button", () => {
  const body = functionBody("requestCard");
  const open = body.indexOf("card.appendChild(open)");
  const remove = body.indexOf("requestDeleteButton(request)");
  ok(open >= 0 && remove > open, "it is appended after the open button");
  const own = functionBody("requestDeleteButton");
  ok(own.includes("stopPropagation()"), "and it stops the click from opening the card");
});

check("deleting asks first, in the app's own dialog", () => {
  const body = functionBody("deleteRequest");
  ok(body.includes("await appConfirm("), "the confirmation dialog is awaited");
  ok(body.includes("danger: true"), "and marked as destructive");
  const ask = body.indexOf("appConfirm(");
  const send = body.indexOf('method: "DELETE"');
  ok(send > ask, "nothing is deleted before the answer");
  ok(body.includes("if (!confirmed) return;"), "a refusal ends the flow");
});

check("the request is deleted through the client endpoint", () => {
  const body = functionBody("deleteRequest");
  ok(
    body.includes("api(`/client/requests/${request.id}`, { method: \"DELETE\" })"),
    "DELETE /client/requests/:id"
  );
  ok(body.includes("removeRequest(request.id)"), "the card leaves immediately");
  ok(body.includes("loadRequests({ silent: true })"), "the counts are read again");
});

check("an approved request is finished, not deleted", () => {
  const body = functionBody("deleteRequest");
  ok(
    body.includes('normalizeRequestStatus(request.status) === "approved"'),
    "approved is recognised first"
  );
  ok(body.includes("return finishRequest("), "and handed to the finish flow");
  const finish = functionBody("finishRequest");
  ok(
    finish.includes("api(`/client/requests/${request.id}/finish`"),
    "POST /client/requests/:id/finish"
  );
  ok(!finish.includes('method: "DELETE"'), "nothing is deleted");
  ok(finish.includes("upsertRequest(data.request)"), "the card is updated at once");
});

check("a delete the server did not make is not announced as one", () => {
  const body = functionBody("deleteRequest");
  const sent = body.indexOf('method: "DELETE"');
  const reload = body.indexOf("await loadRequests({ silent: true })");
  const verify = body.indexOf("requestIsListed(request.id)");
  ok(sent >= 0, "the delete is sent");
  ok(reload > sent, "the list is read again right after it");
  ok(verify > reload, "and the list decides what the broker is told");
  ok(
    body.indexOf('toast(t("requests.deleted"), "success")') > verify,
    "the success toast only comes once the list agrees"
  );
  const helper = functionBody("requestIsListed");
  ok(
    helper.includes("state.requests.some"),
    "the board's own list is the source of truth"
  );
});

check("a deletion we hear about removes the card too", () => {
  const body = functionBody("setupRealtime");
  ok(body.includes('message.type === "request_deleted"'), "the socket type is handled");
  ok(
    body.includes("removeRequest(message.data && message.data.id)"),
    "the card of that request is dropped"
  );
});

// ---------------------------------------------------------------------------
// The blocks
// ---------------------------------------------------------------------------

check("expired rejections are parked, never silently dropped", () => {
  const body = functionBody("cardsContainer");
  ok(body.includes("splitStaleRequests("), "the list is split");
  ok(body.includes("requests-stale"), "under their own block");
  ok(body.includes("groupRequestCards(live)"), "only live cards reach the grid");
});

check("a message from the page that just closed is shown", () => {
  const body = functionBody("init");
  ok(body.includes("takeFlashToast()"), "the board reads the hand-off");
  ok(body.includes("toast(t(flash.key)"), "and shows it");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
