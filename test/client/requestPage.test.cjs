"use strict";

// Node test for a request's own page (renderer/RequestPage/RequestPage.js): the
// form it builds, the attachments that can be removed as well as added, and the
// two ways it sends.
//
// The page is a whole page (DOM, API, sockets), so the paths are checked on the
// REAL source, the way the other UI tests in this suite do for code that cannot
// run without a browser.
//
// Run with:  node test/client/requestPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs
  .readFileSync(
    path.join(ROOT, "renderer", "RequestPage", "RequestPage.js"),
    "utf8"
  )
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
function functionBody(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = SOURCE.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return SOURCE.slice(start, end + 2);
}

// ---------------------------------------------------------------------------
// Which request, and what may be done with it
// ---------------------------------------------------------------------------

check("the page opens what the board handed over, or nothing", () => {
  const body = functionBody("init");
  ok(body.includes("takeRequestPageTarget()"), "the hand-off is read");
  ok(body.includes("loadRequest(target.id)"), "that request is opened");
  ok(body.includes('state.mode = "new"'), "without one, a new request");
});

check("the form appears only while the rejection can still be fixed", () => {
  const render = functionBody("render");
  ok(render.includes("buildRequestForm("), "the form is built");
  ok(
    /state\.mode === "new" \|\| state\.mode === "edit"/.test(render),
    "for a new request or a live rejection"
  );
  const load = functionBody("loadRequest");
  ok(load.includes("canResubmitRequest(state.request)"), "the two hours decide");
});

check("an expired request is read-only, with the reply box as the way back", () => {
  const render = functionBody("render");
  ok(render.includes("readOnlyDetails(request)"), "the details are shown");
  ok(render.includes("replyRow(request)"), "and the broker can write");
  ok(render.includes('request.status !== "cancelled"'), "except on a withdrawn one");
});

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

check("the correction form is filled in from the request", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("editingFields"), "the stored policy values are used");
  ok(body.includes("parseBrokerInfo(editing.body)"), "so are the client facts");
  ok(body.includes("controlValue(definition)"), "each field takes its value");
  ok(
    body.includes("requestMessageText(editing.body"),
    "the words the request was sent with come back"
  );
});

check("the form has no message box of its own", () => {
  const body = functionBody("buildRequestForm");
  ok(!body.includes('el("textarea"'), "there is no textarea in the form");
  ok(!body.includes("requests.form.message"), "and no message label or placeholder");
  ok(
    body.includes("values.message = editingMessage"),
    "the resent body still carries the broker's words"
  );
});

check("the attachments: kept, removable, and new ones added", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("keptFiles"), "the request's own files are listed");
  ok(body.includes("removedIds"), "and the removed ones are remembered");
  ok(body.includes("fileRow("), "every file is one row");
  const row = functionBody("fileRow");
  ok(row.includes("file-remove"), "the row has its own X");
  ok(row.includes("stopPropagation()"), "which cannot open the file picker");
  ok(row.includes("requests.form.removeAttachment"), "and says what it does");
});

check("removing a kept file only records it", () => {
  const body = functionBody("buildRequestForm");
  ok(
    /removedIds\.add\(Number\(document\.id\)\)/.test(body),
    "the id is put aside, not sent yet"
  );
});

check("the corrected request carries the removed files with it", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes("payload.removeDocumentIds = Array.from(removedIds)"),
    "in the payload"
  );
  ok(!body.includes("clientMessageId"), "a correction is not a new request");
});

check("the office's own attachments are never part of the form", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes('document.direction !== "employee"'),
    "only the broker's files are listed"
  );
});

check("the file count covers the kept files too", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes("keptFiles.length + pickedFiles.length"),
    "the limit and the rule count both lists"
  );
  ok(
    body.includes("validateRequestValues(values, pickedFiles.concat(keptFiles))"),
    "and a request with no file left is refused"
  );
});


// ---------------------------------------------------------------------------
// Sending, replying, deleting
// ---------------------------------------------------------------------------

check("a new request keeps its idempotency key and its offline queue", () => {
  const body = functionBody("createRequest");
  ok(body.includes("clientMessageId"), "a repeated send is the same request");
  ok(body.includes("queueRequest(body)"), "a dead connection keeps it");
  ok(body.includes("isNetworkError(err)"), "only a connection failure does");
});

check("a correction is never queued", () => {
  const body = functionBody("resubmitRequest");
  ok(body.includes("/resubmit`"), "POST /client/requests/:id/resubmit");
  ok(!body.includes("queueRequest"), "it would arrive after its deadline");
  ok(body.includes("err.status === 409"), "a refusal means it can no longer be sent");
});

check("each ending says so on the board", () => {
  const body = functionBody("handleFormDone");
  ok(body.includes('"requests.form.sentAgain"'), "a correction");
  ok(body.includes('"requests.form.sent"'), "a new request");
  ok(body.includes('"requests.form.queued"'), "or a queued one");
  ok(body.includes("goBack("), "by leaving the page with a toast");
});

check("the page can reply, withdraw and delete", () => {
  ok(functionBody("replyRow").includes("/messages"), "the reply endpoint");
  ok(functionBody("pageActions").includes("/cancel"), "the withdraw endpoint");
  const del = functionBody("deleteRequest");
  ok(del.includes("await appConfirm("), "deleting asks first");
  ok(del.includes('method: "DELETE"'), "then deletes");
});

check("leaving with unsaved work asks first", () => {
  const body = functionBody("handleBack");
  ok(body.includes("isDirty()"), "only when something was changed");
  ok(body.includes("await appConfirm("), "a dialog asks");
  ok(body.includes("requests.form.leaveConfirm"), "in the broker's language");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;

