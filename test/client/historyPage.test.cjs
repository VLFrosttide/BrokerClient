"use strict";

// Node test for the History tab's PAGE script (renderer/HistoryPage).
//
// The tab once shipped with its result helpers (the table, its columns, the
// cell text) accidentally nested INSIDE render(): the page painted its filters
// and its skeleton, and then every refresh threw "historyTable is not defined",
// so the table never appeared. That is invisible to a test of the pure helpers
// (historyFilters.js), which is why it is pinned down here.
//
// It also checks that the date filters are the app's own dd/mm/yyyy field with
// its calendar (renderer/dateField.js) - the same field the new-request form
// uses - and not a native date input, which Chromium paints in the operating
// system's order.
//
// Run with:  node test/client/historyPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/HistoryPage/HistoryPage.js");
const PAGE_HTML = read("renderer/HistoryPage/HistoryPage.html");
const PAGE_CSS = read("renderer/HistoryPage/HistoryPage.css");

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

/** Whether `name` is declared at the top level (column 0) of the script. */
function isTopLevel(source, name) {
  return new RegExp(`^function ${name}\\(`, "m").test(source);
}

// ---------------------------------------------------------------------------
// The bug: the results were built by helpers that did not exist where they were
// called
// ---------------------------------------------------------------------------

check("the table helpers are declared at the top level of the page", () => {
  for (const name of [
    "formatHistoryDay",
    "historyCellText",
    "historyStatusCell",
    "historyHeaderCell",
    "historyTable",
  ]) {
    ok(isTopLevel(PAGE_JS, name), `${name}() is not a top-level function`);
  }
});

check("no helper is declared inside another function", () => {
  // A nested declaration is only reachable from the function that holds it, so
  // a top-level caller (refreshResults, init) throws "X is not defined". The
  // file has no legitimate nested declaration.
  const nested = PAGE_JS.match(/^ +function \w+\(/gm) || [];
  ok(
    nested.length === 0,
    `declared inside another function: ${nested.join(", ").trim()}`
  );
});

check("render() only assembles the page", () => {
  const render = functionBody(PAGE_JS, "render");
  ok(
    /Content\.replaceChildren\(toolbar, note, filterBar\(\), results\)/.test(render),
    "it does not paint the filters, the note and the results"
  );
  ok(render.includes("refreshResults()"), "and does not fill the results");
  ok(!/const HISTORY_COLUMNS/.test(render), "the columns are declared in render()");
  ok(!/function historyTable\(/.test(render), "historyTable is declared in render()");
});

check("the results block is filled by the helpers it names", () => {
  const refresh = functionBody(PAGE_JS, "refreshResults");
  for (const name of [
    "historyTable",
    "historyTotals",
    "historyEmpty",
    "historySkeleton",
  ]) {
    ok(refresh.includes(`${name}(`), `refreshResults never builds ${name}`);
  }
  const table = functionBody(PAGE_JS, "historyTable");
  ok(table.includes("sortHistoryRows("), "the rows are sorted by the shared helper");
  ok(table.includes("HISTORY_COLUMNS"), "the columns come from the module constant");
});

// ---------------------------------------------------------------------------
// The date filters: the app's own calendar, not a native date input
// ---------------------------------------------------------------------------

check("the date filters are built with the shared date field", () => {
  ok(
    /createDateField\(\{/.test(PAGE_JS),
    "HistoryPage.js does not build its dates with createDateField()"
  );
  ok(
    !/type: "date"/.test(PAGE_JS),
    "a native date input is still created - it paints MM/DD/YYYY"
  );
  const fields = PAGE_JS.match(/createDateField\(\{[\s\S]*?\}\)/g) || [];
  ok(fields.length >= 1, "no createDateField call found");
  for (const call of fields) {
    ok(/mode: "date"/.test(call), "the field is not in date mode");
  }
});

check("the page loads the date-field script before its own", () => {
  const dateFieldAt = PAGE_HTML.indexOf('<script src="../dateField.js"');
  const pageAt = PAGE_HTML.indexOf('<script src="HistoryPage.js"');
  ok(dateFieldAt > 0, "dateField.js is not loaded");
  ok(pageAt > 0, "HistoryPage.js is not loaded");
  ok(dateFieldAt < pageAt, "dateField.js must come first");
});

check("a picked day is what the search sends", () => {
  // The field fires "change" on its hidden value holder and `.value` is the ISO
  // day: that is what the query builder expects.
  const bar = functionBody(PAGE_JS, "filterBar");
  ok(/addEventListener\("change"/.test(bar), "a picked day never starts the search");
  ok(
    /state\.filters\[key\] = input\.value/.test(bar),
    "the picked day is not stored"
  );
  ok(/void loadHistory\(\)/.test(bar), "the search does not run");
});

check("the filter bar styles the date field it now shows", () => {
  ok(
    /\.history-field \.date-field > input\.date-field-text/.test(PAGE_CSS),
    "the date field's text part is not sized like the other filters"
  );
  ok(
    /\.history-field\.is-invalid input/.test(PAGE_CSS),
    "an invalid date is no longer outlined"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
