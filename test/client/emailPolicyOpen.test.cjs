"use strict";

// Node test for opening an EMAIL policy from the History tab.
//
// A policy the office wrote for an emailed enquiry has no stored client request
// (no RequestId). History opens it by its blanc number instead, through the
// session-scoped GET /client/insurances/:blancNumber, and the request page
// shows its details and files read-only.
//
// Run with:  node test/client/emailPolicyOpen.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const HISTORY = read("renderer/HistoryPage/HistoryPage.js");
const REQUEST_PAGE = read("renderer/RequestPage/RequestPage.js");
const REQUEST_HTML = read("renderer/RequestPage/RequestPage.html");
const PRINT = read("renderer/requestPrint.js");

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
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}\n", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

check("History makes an email policy row clickable", () => {
  const table = functionBody(HISTORY, "historyTable");
  ok(table.includes('historyRowSource(entry) === "email"'), "the email source is checked");
  ok(table.includes("entry.BlancNumber"), "the blanc number is the target");
  ok(table.includes("history.openEmailHint"), "the row says what a click does");
  ok(table.includes("openHistoryRequest(entry)"), "the click opens it");
});

check("History hands the policy's blanc number to the request page", () => {
  const open = functionBody(HISTORY, "openHistoryRequest");
  ok(open.includes('storePolicyPageTarget(blancNumber, { origin: "history" })'), "policy hand-off");
  ok(open.includes("loadBrokerPage(REQUEST_PAGE)"), "the page is loaded");
  ok(open.includes('history.noStoredRequest'), "a policy with nothing to open still says so");
});

check("the request page opens a policy by its blanc number", () => {
  const init = functionBody(REQUEST_PAGE, "init");
  ok(init.includes("target.policy"), "the policy target is read");
  ok(init.includes("loadPolicy(target.policy)"), "and loaded");
  const load = functionBody(REQUEST_PAGE, "loadPolicy");
  ok(load.includes("/client/insurances/"), "the session-scoped policy endpoint");
  ok(load.includes("data.policy"), "the policy is kept");
  ok(load.includes("data.documents"), "the files are kept");
  const render = functionBody(REQUEST_PAGE, "render");
  ok(render.includes("emailPolicyView(policy)"), "the read-only view is drawn");
  ok(render.includes("policyTitle(policy)"), "with a policy heading");
});

check("an email policy shows its details and printable files", () => {
  const view = functionBody(REQUEST_PAGE, "emailPolicyView");
  for (const needle of [
    "requests.emailPolicyNote",
    "history.columns.policy",
    "history.columns.blanc",
    "history.columns.car",
    "policy.BlancNumber",
    "documentList(",
  ]) {
    ok(view.includes(needle), `missing ${needle}`);
  }
  ok(REQUEST_HTML.includes('src="../money.js"'), "money.js is loaded for the price");
});

check("a policy's document bytes are fetched from the policy endpoint", () => {
  const fetchDoc = functionBody(PRINT, "fetchRequestDocument");
  ok(fetchDoc.includes("policyBlancNumber"), "the policy is recognised");
  ok(fetchDoc.includes("/client/insurances/"), "the policy document endpoint");
  ok(fetchDoc.includes("/client/requests/"), "a normal request keeps its endpoint");
});

check("the server offers the session-scoped policy and document endpoints", () => {
  const serverFile = path.join(
    ROOT,
    "..",
    "InsuranceServer",
    "Requests",
    "TierEndpoints.js"
  );
  if (!fs.existsSync(serverFile)) {
    console.log("        (server repository not found - skipped)");
    return;
  }
  const server = fs.readFileSync(serverFile, "utf8").replace(/\r\n/g, "\n");
  const policyStart = server.indexOf('"/client/insurances/:blancNumber"');
  ok(policyStart > 0, "no GET /client/insurances/:blancNumber route");
  const policyBlock = server.slice(policyStart, policyStart + 3500);
  ok(/requireRole\(3\)/.test(policyBlock), "the route is broker-only");
  ok(/req\.user\.brokerId/.test(policyBlock), "scoped by the session's broker");
  ok(/insurance\.BrokerId = \?/.test(policyBlock), "the policy must be the broker's own");
  const docStart = server.indexOf('"/client/insurances/:blancNumber/documents/:docId"');
  ok(docStart > 0, "no policy document bytes route");
  const docBlock = server.slice(docStart, docStart + 2500);
  ok(/requireRole\(3\)/.test(docBlock), "the document route is broker-only");
  ok(/prepareStoredDocumentForDownload/.test(docBlock), "the bytes are prepared for download");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
