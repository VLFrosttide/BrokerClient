"use strict";

// Node test for the FINISHED tab and the History -> request path:
// which requests each tab shows, the 24-hour window, finishing an approval from
// its card or its page, and the permanent-storage error a too-old request gets.
//
// The pure helpers run in a vm; the pages are source-checked, the way the other
// page tests work (the scripts are real files, just not a browser).

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  read("renderer/requestsStatus.js") +
    "\nthis.__finishedWindow = REQUEST_FINISHED_VISIBLE_MS;",
  CTX,
  { filename: "requestsStatus.js" }
);
const {
  requestIsFinished,
  visibleRequests,
  sortFinishedRequests,
} = CTX;
const REQUEST_FINISHED_VISIBLE_MS = CTX.__finishedWindow;

const BOARD = read("renderer/RequestsPage/RequestsPage.js");
const BOARD_CSS = read("renderer/RequestsPage/RequestsPage.css");
const REQUEST_PAGE = read("renderer/RequestPage/RequestPage.js");
const REQUEST_PAGE_CSS = read("renderer/RequestPage/RequestPage.css");
const HISTORY = read("renderer/HistoryPage/HistoryPage.js");
const HISTORY_HTML = read("renderer/HistoryPage/HistoryPage.html");
const HISTORY_CSS = read("renderer/HistoryPage/HistoryPage.css");
const PRINT = read("renderer/requestPrint.js");
const VIEW = read("renderer/requestView.js");
const APP_CSS = read("renderer/app.css");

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
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}\n", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

const NOW = Date.parse("2026-12-06T12:00:00Z");
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60000).toISOString();

// ---------------------------------------------------------------------------
// The tabs
// ---------------------------------------------------------------------------

check("a finished request stays visible for 24 hours", () => {
  eq(REQUEST_FINISHED_VISIBLE_MS, 24 * 60 * 60 * 1000);
});

check("finished is a stamp, not a status", () => {
  eq(requestIsFinished({ status: "approved", finishedAt: iso(10) }), true);
  eq(requestIsFinished({ status: "approved" }), false);
  eq(requestIsFinished({ status: "pending", finishedAt: iso(10) }), true);
});

check("the Ongoing tab leaves finished requests out", () => {
  const requests = [
    { id: 1, status: "approved" },
    { id: 2, status: "approved", finishedAt: iso(10) },
    { id: 3, status: "pending" },
  ];
  eq(visibleRequests(requests, "ongoing", { now: NOW }).map((r) => r.id), [1, 3]);
});

check("the Finished tab is the 24-hour window only", () => {
  const requests = [
    { id: 1, status: "approved", finishedAt: iso(10) },
    { id: 2, status: "approved", finishedAt: iso(23 * 60) },
    { id: 3, status: "approved", finishedAt: iso(24 * 60 + 1) },
    { id: 4, status: "approved" },
  ];
  eq(visibleRequests(requests, "finished", { now: NOW }).map((r) => r.id), [1, 2]);
});

check("a finished list is newest finish first", () => {
  const requests = [
    { id: 1, finishedAt: iso(100) },
    { id: 2, finishedAt: iso(10) },
    { id: 3, finishedAt: iso(50) },
  ];
  eq(sortFinishedRequests(requests).map((r) => r.id), [2, 3, 1]);
});

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

check("the board has the two tabs and reads the selected one", () => {
  ok(BOARD.includes("function viewTabs("), "the tabs are built");
  ok(BOARD.includes('"requests.tabs.ongoing"'), "Ongoing label");
  ok(BOARD.includes('"requests.tabs.finished"'), "Finished label");
  ok(BOARD.includes("function switchView("), "switching remembers the tab");
  ok(BOARD.includes("/client/requests?view="), "the list asks for the tab");
  ok(BOARD.includes("visibleRequests(state.requests, state.view"), "the tab filters");
});

check("the X on an approved card finishes it, never deletes it", () => {
  const body = functionBody(BOARD, "deleteRequest");
  ok(
    body.includes('normalizeRequestStatus(request.status) === "approved"'),
    "approved is recognised"
  );
  ok(body.includes("return finishRequest("), "and handed to the finish flow");
  const finish = functionBody(BOARD, "finishRequest");
  ok(finish.includes("/finish`"), "POST /client/requests/:id/finish");
  ok(!finish.includes('method: "DELETE"'), "nothing is deleted");
  ok(finish.includes('"requests.finishedToast"'), "the broker is told");
});

check("a finished card has no X", () => {
  const card = functionBody(BOARD, "requestCard");
  ok(card.includes("requestIsFinished(request)"), "the card knows it is finished");
  ok(
    card.includes(
      "if (!finished && !paidAwaitingRefund) card.appendChild(requestDeleteButton(request))"
    ),
    "the X is left off"
  );
  ok(
    card.includes('String(request.payment.status || "").toLowerCase() === "paid"'),
    "a card-paid request would still be deletable before its refund"
  );
});

check("the Finished tab is one grid, newest first", () => {
  const cards = functionBody(BOARD, "cardsContainer");
  ok(cards.includes('state.view === "finished"'), "the tab is branched on");
  ok(cards.includes("sortFinishedRequests(matches)"), "newest finish first");
  ok(cards.includes("requests-finished"), "its own grid");
  ok(cards.includes('"requests.finishedHint"'), "and the 24-hour explanation");
});

check("the board's tabs and finished cards are styled", () => {
  ok(/\.requests-view-tabs\s*\{/.test(BOARD_CSS), "the tab row");
  ok(/\.requests-view-tab\.is-active\s*\{/.test(BOARD_CSS), "the active tab");
  ok(/\.request-card\.is-finished\s*\{/.test(BOARD_CSS), "a finished card");
  ok(/\.request-badge\.is-finished\s*\{/.test(APP_CSS), "the finished badge");
});

// ---------------------------------------------------------------------------
// Printing completes an approval
// ---------------------------------------------------------------------------

check("a completed print asks the server to finish the request", () => {
  const body = functionBody(PRINT, "maybeFinishApprovedRequest");
  ok(body.includes("requestPrintComplete("), "only when every office file is printed");
  ok(body.includes("/finish`"), "POST /client/requests/:id/finish");
  ok(body.includes('method: "POST"'), "a POST");
  ok(body.includes("silent"), "auto-print can stay quiet");
  const list = functionBody(VIEW, "documentList");
  ok(list.includes("maybeFinishApprovedRequest(request)"), "a manual print checks too");
  ok(list.includes("onPrinted"), "and lets the page repaint");
});

check("the finished badge is on the request itself", () => {
  const badges = functionBody(VIEW, "requestStatusBadges");
  ok(badges.includes("requestIsFinished(request)"), "the stamp is read");
  ok(badges.includes('"requests.finished"'), "the badge has its own words");
});

// ---------------------------------------------------------------------------
// The request page: finish + archived
// ---------------------------------------------------------------------------

check("the request page finishes instead of deleting an approval", () => {
  const actions = functionBody(REQUEST_PAGE, "pageActions");
  ok(actions.includes('normalizeRequestStatus(request.status) === "approved"'), "approved");
  ok(actions.includes("if (!requestIsFinished(request))"), "only while it is not finished");
  ok(actions.includes("finishRequest("), "the finish button");
  ok(
    actions.indexOf("finishRequest(") < actions.indexOf('t("requests.delete")'),
    "the approved branch finishes before the delete button is reached"
  );
  const finish = functionBody(REQUEST_PAGE, "finishRequest");
  ok(finish.includes("/finish`"), "POST /client/requests/:id/finish");
  ok(finish.includes("reloadRequest()"), "the page reloads");
});

check("an archived request gets a clear, permanent error", () => {
  const load = functionBody(REQUEST_PAGE, "loadRequest");
  ok(load.includes("err.status === 410"), "410 is recognised");
  ok(load.includes('err.code === "archived"'), "and its code");
  const render = functionBody(REQUEST_PAGE, "render");
  ok(render.includes("state.archived"), "the page branches on it");
  ok(render.includes("archivedNotice(state.archived)"), "and renders the notice");
  const notice = functionBody(REQUEST_PAGE, "archivedNotice");
  ok(notice.includes('"requests.archivedTitle"'), "a title");
  ok(notice.includes('"requests.archivedBody"'), "an explanation");
  ok(/\.request-archived\s*\{/.test(REQUEST_PAGE_CSS), "it is styled");
});

check("the request page returns to the page it was opened from", () => {
  ok(
    REQUEST_PAGE.includes(
      'const HISTORY_PAGE = "renderer/HistoryPage/HistoryPage.html"'
    )
  );
  const back = functionBody(REQUEST_PAGE, "goBack");
  ok(
    back.includes('state.origin === "history" ? HISTORY_PAGE : REQUESTS_PAGE'),
    "History or the board"
  );
  const init = functionBody(REQUEST_PAGE, "init");
  ok(init.includes("target.origin"), "the origin comes from the hand-off");
});

// ---------------------------------------------------------------------------
// History -> the stored request
// ---------------------------------------------------------------------------

check("a policy row opens its stored request", () => {
  const table = functionBody(HISTORY, "historyTable");
  ok(table.includes("entry.RequestId"), "the server's request id is used");
  ok(table.includes("entry.RequestArchived"), "the archive flag is used");
  ok(table.includes("openHistoryRequest(entry)"), "a click opens it");
  const open = functionBody(HISTORY, "openHistoryRequest");
  ok(open.includes('storeRequestPageTarget(id, { origin: "history" })'), "origin");
  ok(open.includes("loadBrokerPage(REQUEST_PAGE)"), "the request page is loaded");
  ok(open.includes('"history.noStoredRequest"'), "a policy without one says so");
});

check("an archived policy explains itself instead of opening", () => {
  const open = functionBody(HISTORY, "openHistoryRequest");
  ok(open.includes('Number(row.RequestArchived) === 1'), "the archive flag is read");
  ok(open.includes("state.notice"), "a notice is raised");
  const notice = functionBody(HISTORY, "historyNotice");
  ok(notice.includes('"history.archivedTitle"'), "with a title");
  ok(notice.includes('"history.archivedBody"'), "and an explanation");
  const results = functionBody(HISTORY, "refreshResults");
  ok(results.includes("historyNotice()"), "the notice is painted");
  ok(/\.history-notice\s*\{/.test(HISTORY_CSS), "and styled");
  ok(/tr\.is-openable\s*\{/.test(HISTORY_CSS), "the clickable row is styled");
});

check("the History page loads the hand-off helper", () => {
  ok(
    /<script src="\.\.\/pageHandoff\.js" defer><\/script>/.test(HISTORY_HTML),
    "pageHandoff.js is loaded"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
