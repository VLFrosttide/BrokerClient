"use strict";

// Node test for the request CARD on the board (renderer/RequestsPage): what it
// carries, what it deliberately does not, and how much room it takes.
//
// The board is a list of work, so a card shows the status, the title, the few
// facts the broker sent and the office's newest words - and nothing that repeats
// them. The "new message from the office" pill that sits next to the status on
// the request's own page is left off the card for exactly that reason.
//
// Run with:  node test/client/requestBoardCard.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const BOARD = read("renderer/RequestsPage/RequestsPage.js");
const CSS = read("renderer/RequestsPage/RequestsPage.css");
const VIEW = read("renderer/requestView.js");
const PAGE = read("renderer/RequestPage/RequestPage.js");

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
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m").exec(css);
  return match ? match[1] : "";
}

check("the card badges the status only", () => {
  const card = functionBody(BOARD, "requestCard");
  ok(
    card.includes("requestStatusBadges(request, { office: false })"),
    "the office's pill is asked for explicitly OFF"
  );
  const badges = functionBody(VIEW, "requestStatusBadges");
  ok(
    badges.includes("opts.office !== false"),
    "and the builder supports it"
  );
  ok(
    /if \(withOffice && officeMessageText\(request\)\)/.test(badges),
    "skipping the office badge, not the status itself"
  );
  const page = functionBody(PAGE, "render");
  ok(
    page.includes("requestStatusBadges(request)"),
    "the request's own page keeps both badges"
  );
});

check("the card says the office is working on it", () => {
  const card = functionBody(BOARD, "requestCard");
  ok(card.includes("requestClaimedByOffice(request)"), "the lease is asked");
  ok(card.includes("requests.officeWorking"), "the card carries the line");
  ok(card.includes('card.classList.add("is-office-working")'), "and is marked");
  ok(
    card.indexOf('class: "request-card-claim"') <
      card.indexOf("open.appendChild(top)"),
    "the claim pill sits in the card's header"
  );
  ok(
    /\.request-card\.is-office-working \{/.test(CSS),
    "the stylesheet keeps it from inviting a click"
  );
  ok(
    /\.request-card-claim \{/.test(CSS),
    "and the line has its own quiet style"
  );
});

check("deleting a request the office is on is explained", () => {
  const board = functionBody(BOARD, "deleteRequest");
  ok(board.includes('err.code === "office_busy"'), "the refusal is recognised");
  ok(board.includes('"requests.deleteOfficeBusy"'), "and explained on the board");
  const page = functionBody(PAGE, "deleteRequest");
  ok(page.includes('err.code === "office_busy"'), "the page says the same");
});

check("a deletion the server did not make is reported as a failure", () => {
  const board = functionBody(BOARD, "deleteRequest");
  ok(
    board.includes('err.code === "not_removed"'),
    "a plain refusal is recognised on the board"
  );
  ok(board.includes('"requests.deleteFailed"'), "and named as a failure");
  const page = functionBody(PAGE, "deleteRequest");
  ok(
    page.includes('err.code === "not_removed"'),
    "the request's own page says the same"
  );
  ok(
    page.includes("if (busy || refused)"),
    "and stays on the request instead of pretending it went back"
  );
});

check("a card takes as little room as it can", () => {
  const grid = ruleBody(CSS, ".request-cards");
  ok(/minmax\(240px, 1fr\)/.test(grid), "more cards per row than before");
  const open = ruleBody(CSS, ".request-card-open");
  ok(/padding: 10px 12px 10px 14px/.test(open), "a tight padding");
  const title = ruleBody(CSS, ".request-card-title");
  ok(/font-size: 14px/.test(title), "a smaller title");
  const top = ruleBody(CSS, ".request-card-top");
  ok(/margin-bottom: 6px/.test(top), "a shorter header");
  const facts = ruleBody(CSS, ".request-fact");
  ok(/font-size: 10.5px/.test(facts), "smaller facts");
  const note = ruleBody(CSS, ".request-card-note");
  ok(/font-size: 11.5px/.test(note), "a smaller note");
  ok(/padding: 6px 9px/.test(note), "with less air around it");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
