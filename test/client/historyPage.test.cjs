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
  return new RegExp(`^(?:async )?function ${name}\\(`, "m").test(source);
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
    "historyExportSheet",
    "exportHistory",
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
    /Content\.replaceChildren\(filterBar\(\), results\)/.test(render),
    "it does not paint the filters and the results"
  );
  ok(render.includes("refreshResults()"), "and does not fill the results");
  ok(!/const HISTORY_COLUMNS/.test(render), "the columns are declared in render()");
  ok(!/function historyTable\(/.test(render), "historyTable is declared in render()");
});

check("the page has no head of its own: no title, no broker line, no refresh", () => {
  // The tab is the filters plus the table, both of which fill the window; a
  // heading, a "who am I" line and a Refresh button took the room the table
  // needs (and Refresh only repeated what the filters already do).
  const render = functionBody(PAGE_JS, "render");
  ok(!/page-head|history-note|HistoryNote/.test(render), "render() still draws a head");
  ok(!/t\("refresh"\)/.test(PAGE_JS), "the Refresh button is still built");
  ok(!/function applyNote\(/.test(PAGE_JS), "the broker line is still built");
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
  // A native input type="date" is what must not be created here - Chromium
  // paints it in the operating system's order. (`type: "date"` on a table
  // COLUMN is the Excel export's cell type and is not an input at all.)
  ok(
    !/el\(\s*"input"[\s\S]{0,120}?type: "date"/.test(PAGE_JS),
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

// ---------------------------------------------------------------------------
// Excel export
// ---------------------------------------------------------------------------

check("the export button sits beside Clear and Search", () => {
  const bar = functionBody(PAGE_JS, "filterBar");
  ok(/t\("history\.export"\)/.test(bar), "the filter bar has no Excel export button");
  ok(
    /actions\.appendChild\(exportButton\)/.test(bar),
    "the export button is not in the bar's actions"
  );
  const order = ["clearButton", "applyButton", "exportButton"].map((name) =>
    bar.indexOf(`actions.appendChild(${name})`)
  );
  ok(order.every((at) => at > 0), "the three buttons are not all added");
  ok(
    order[0] < order[1] && order[1] < order[2],
    "the export is not next to Clear and Search"
  );
});

check("the export saves the table the page is showing", () => {
  const sheet = functionBody(PAGE_JS, "historyExportSheet");
  ok(sheet.includes("visibleHistoryColumns("), "the export ignores the visible columns");
  ok(sheet.includes("sortHistoryRows("), "the export is not in the table's order");
  const run = functionBody(PAGE_JS, "exportHistory");
  ok(run.includes("ExportExcel"), "the export never reaches the main process");
});

check("the columns carry what the workbook needs", () => {
  ok(/type: "date"/.test(PAGE_JS), "the date column is not typed as a date");
  ok(/type: "money"/.test(PAGE_JS), "the price column is not typed as a number");
});

// ---------------------------------------------------------------------------
// The layout: the table and the totals fit the window, the page never scrolls
// ---------------------------------------------------------------------------

check("only the table scrolls, not the page", () => {
  ok(
    /html,\s*\nbody \{[^}]*overflow: hidden/.test(PAGE_CSS),
    "the page itself still scrolls - the table has no room to scroll in"
  );
  ok(
    /#Content \{[^}]*overflow: hidden/.test(PAGE_CSS),
    "#Content still grows past the window"
  );
  const wrap = /\.history-table-wrap \{[^}]*\}/.exec(PAGE_CSS);
  ok(wrap, ".history-table-wrap is gone");
  ok(/flex: 1 1 auto/.test(wrap[0]), "the table does not take the free height");
  ok(
    !/max-height:\s*calc\(100vh/.test(wrap[0]),
    "the table still sizes itself with a window-height guess"
  );
});

check("the totals stay under the table, outside its scroll", () => {
  const results = /#HistoryResults \{[^}]*\}/.exec(PAGE_CSS);
  ok(results, "#HistoryResults is not laid out");
  ok(/flex-direction: column/.test(results[0]), "the results are not a column");
  const totals = /\.history-totals \{[^}]*\}/.exec(PAGE_CSS);
  ok(totals, ".history-totals is gone");
  ok(/flex: 0 0 auto/.test(totals[0]), "the totals can be squeezed out of view");
});

// ---------------------------------------------------------------------------
// The author filter: who REQUESTED the policy, answered by the server
// ---------------------------------------------------------------------------

check("the author field is part of the filter bar", () => {
  const bar = functionBody(PAGE_JS, "filterBar");
  ok(/id: "HistoryAuthorInput"/.test(bar), "there is no author field");
  ok(/addField\("author", "history\.author"/.test(bar), "it is not one of the filters");
  ok(/datalist/.test(bar), "there is no suggestion list");
});

check("the author filter runs on the server, like the number fields", () => {
  const bar = functionBody(PAGE_JS, "filterBar");
  const authorBlock = bar.slice(
    bar.indexOf("HistoryAuthorInput"),
    bar.indexOf('addField("author"')
  );
  // Only the server can join a policy to the request that produced it, so the
  // field must search - not narrow the rows in the page.
  ok(/void loadHistory\(\)/.test(authorBlock), "the author never reaches the server");
  ok(
    !/refreshResults\(\)/.test(authorBlock),
    "the author filters the page itself - it must be a server filter"
  );
});

check("the suggestions are the accounts the server sent", () => {
  const suggestions = functionBody(PAGE_JS, "refreshAuthorSuggestions");
  ok(suggestions.includes("state.authors"), "the page invents its own names");
  ok(
    !/state\.rows/.test(suggestions),
    "the suggestions come from the rows - a policy does not know who requested it"
  );
  const load = functionBody(PAGE_JS, "loadHistory");
  ok(/data\.authors/.test(load), "the response's author list is ignored");
  ok(
    /historyAuthorSuggestions\(data\.authors\)/.test(load),
    "the list is not passed through the shared helper"
  );
});

check("a server that cannot filter by author says so", () => {
  // An older server sends no `authors`; the field must not pretend to work.
  const availability = functionBody(PAGE_JS, "applyAuthorAvailability");
  ok(/state\.authorsKnown/.test(availability), "the field ignores whether the server can filter");
  ok(/input\.disabled = unavailable/.test(availability), "the field stays usable but does nothing");
  ok(/history\.authorUnavailable/.test(availability), "nothing explains why");
  // The bar is drawn before the first answer, so the state is applied again then.
  ok(
    /applyAuthorAvailability\(\)/.test(functionBody(PAGE_JS, "loadHistory")),
    "the field keeps looking usable when the answer says otherwise"
  );
});

check("the empty result names the account that requested nothing", () => {
  const results = functionBody(PAGE_JS, "refreshResults");
  ok(/history\.authorNoResults/.test(results), "an empty author search says nothing");
  ok(/authorFilterText\(\)/.test(results), "the author is not read from the filters");
});

// ---------------------------------------------------------------------------
// Email or client: what a policy answers
// ---------------------------------------------------------------------------

check("the table shows what a policy answers, not its kind", () => {
  // The distinction the broker asked for: a policy of a request sent from this
  // client, or one the office wrote without a request (an emailed enquiry).
  ok(
    /key: "FromClientRequest"/.test(PAGE_JS),
    "the table has no source column"
  );
  ok(!/key: "Kind"/.test(PAGE_JS), "the product kind is still a column");
  ok(
    /historySourceKey\(source\)/.test(PAGE_JS),
    "the cell does not print the source"
  );
  const printed = (PAGE_JS.match(/t\(historySourceKey\(source\)\)/g) || []).length;
  ok(printed >= 2, "the cell and the Excel export must both print the source");
});

check("the kind filter is gone from the search bar", () => {
  const bar = functionBody(PAGE_JS, "filterBar");
  ok(!/addField\("kind"/.test(bar), "the kind filter is still in the bar");
  ok(!/HISTORY_KINDS/.test(bar), "the bar still offers the product kinds");
  ok(!/state\.filters\.kind/.test(PAGE_JS), "the filter state still carries a kind");
});



console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
