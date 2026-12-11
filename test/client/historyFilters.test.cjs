"use strict";

// Node test for the History tab's pure helpers (renderer/historyFilters.js).
// Runs the REAL renderer file in a vm.
//
// The last block matters most: it proves that nothing this client sends can name
// a broker. The server scopes the history by the session, and these helpers must
// never grow a way around that.
//
// Run with:  node test/client/historyFilters.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "historyFilters.js"),
    "utf8"
  ) +
    // Top-level `const`s of a classic script are not properties of the global
    // object, so they are exported explicitly for the test.
    "\nthis.__HA = { HISTORY_PAGE_LIMIT, HISTORY_PAYMENT_TYPES, HISTORY_SORT_KEYS };",
  CTX,
  { filename: "historyFilters.js" }
);
const { HISTORY_PAGE_LIMIT, HISTORY_PAYMENT_TYPES } = CTX.__HA;
const {
  defaultHistoryRange,
  validateHistoryFilters,
  buildHistoryQuery,
  historyRowSource,
  historySourceKey,
  historyPaymentKey,
  sortHistoryRows,
  historyRowAnnulled,
  historyAuthorSuggestions,
} = CTX;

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
    console.log("        " + (err && err.message ? err.message : err));
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || "value"}: expected ${b}, got ${a}`);
}

const EMPTY = {
  date: "",
  dateFrom: "",
  dateTo: "",
  policyNumber: "",
  blancNumber: "",
  carNumber: "",
  payment: "",
  annulled: false,
};

check("the tab opens on this month so far", () => {
  const range = defaultHistoryRange(new Date(2026, 11, 8));
  eq(range, { dateFrom: "2026-12-01", dateTo: "2026-12-08" });
});

check("an empty form has no errors", () => {
  eq(validateHistoryFilters(EMPTY), []);
});

check("a malformed date is reported on its own field", () => {
  eq(validateHistoryFilters({ ...EMPTY, dateFrom: "08/12/2026" }), [
    { key: "dateFrom", messageKey: "history.invalidDate" },
  ]);
});

check("a reversed range is refused", () => {
  const errors = validateHistoryFilters({
    ...EMPTY,
    dateFrom: "2026-12-08",
    dateTo: "2026-12-01",
  });
  eq(errors.map((error) => error.messageKey), ["history.rangeReversed"]);
});

check("only the filters that are filled in are sent", () => {
  const query = buildHistoryQuery(
    { ...EMPTY, dateFrom: "2026-12-01", dateTo: "2026-12-08", payment: "Broker" },
    { limit: 200 }
  );
  eq(query, "?dateFrom=2026-12-01&dateTo=2026-12-08&payment=Broker&limit=200");
});

check("a single day replaces the range", () => {
  const query = buildHistoryQuery(
    { ...EMPTY, date: "2026-12-05", dateFrom: "2026-12-01", dateTo: "2026-12-08" },
    { limit: 10 }
  );
  eq(query, "?date=2026-12-05&limit=10");
});

check("the annulled switch is sent as 1, and text is encoded", () => {
  const query = buildHistoryQuery(
    { ...EMPTY, annulled: true, carNumber: "CB 1234 AB" },
    { limit: 10 }
  );
  eq(query, "?carNumber=CB%201234%20AB&annulled=1&limit=10");
});

check("the page size has a default and a cap", () => {
  if (!/limit=500$/.test(buildHistoryQuery(EMPTY))) {
    throw new Error("no default limit: " + buildHistoryQuery(EMPTY));
  }
  eq(HISTORY_PAGE_LIMIT, 500);
});

check("payments and sources map to translation keys", () => {
  eq(historyPaymentKey("Cash"), "history.payment.Cash");
  eq(historyPaymentKey("cheque"), "history.payment.other");
  eq(historySourceKey("client"), "history.source.client");
  eq(historySourceKey("EMAIL"), "history.source.email");
  eq(historySourceKey("something"), "history.source.email");
  eq(HISTORY_PAYMENT_TYPES.length, 3);
});

check("a policy is a client request only when the server says so", () => {
  // The flag is the server's (1/0): 1 when the policy answers a request this
  // broker sent from the client, 0 when the office wrote it without one, and
  // nothing at all when the server is too old to send it.
  eq(historyRowSource({ FromClientRequest: 1 }), "client");
  eq(historyRowSource({ FromClientRequest: "1" }), "client");
  eq(historyRowSource({ FromClientRequest: 0 }), "email");
  eq(historyRowSource({}), "", "an older server sends no flag - the cell keeps its dash");
  eq(historyRowSource(null), "");
});

check("sorting keeps the newest first by default and never mutates the input", () => {
  const rows = [
    { BlancNumber: 3, CreationDate: "2026-12-01 10:00:00" },
    { BlancNumber: 9, CreationDate: "2026-12-03 10:00:00" },
    { BlancNumber: 1, CreationDate: "2026-12-02 10:00:00" },
  ];
  const sorted = sortHistoryRows(rows, { key: "CreationDate", dir: "desc" });
  eq(sorted.map((row) => row.BlancNumber), [9, 1, 3]);
  eq(rows.map((row) => row.BlancNumber), [3, 9, 1], "input order changed");
});

check("sorting by a column compares numbers as numbers", () => {
  const rows = [
    { BlancNumber: 9, Price: "100.00" },
    { BlancNumber: 10, Price: "9.50" },
    { BlancNumber: 2, Price: "1000" },
  ];
  eq(sortHistoryRows(rows, { key: "BlancNumber", dir: "asc" }).map((r) => r.BlancNumber), [2, 9, 10]);
  eq(sortHistoryRows(rows, { key: "Price", dir: "desc" }).map((r) => r.BlancNumber), [2, 9, 10]);
});

check("an annulled row is recognised", () => {
  eq(historyRowAnnulled({ Annulled: 1 }), true);
  eq(historyRowAnnulled({ Annulled: 0 }), false);
  eq(historyRowAnnulled(null), false);
});

// ---------------------------------------------------------------------------
// The author filter - who REQUESTED the policy, answered by the server
// ---------------------------------------------------------------------------

check("the author is part of the query the server answers", () => {
  // A policy belongs to whoever requested it, and only the server can join a
  // policy to its request - so the field must travel in the query string (and not
  // be worked out from the rows, which know nothing about requests).
  const query = buildHistoryQuery({ ...EMPTY, author: "ivan.p" }, { limit: 10 });
  eq(query, "?author=ivan.p&limit=10");
});

check("the author goes with everything else, and is encoded", () => {
  const query = buildHistoryQuery(
    {
      ...EMPTY,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-08",
      author: "Ivan P.",
      payment: "Broker",
    },
    { limit: 10 }
  );
  eq(
    query,
    "?dateFrom=2026-12-01&dateTo=2026-12-08&author=Ivan%20P.&payment=Broker&limit=10"
  );
});

check("the suggestions only ever hold the accounts the server allowed", () => {
  // The list comes from GET /client/insurances, read with the session's broker
  // id: this helper only tidies it (no names are invented here).
  eq(historyAuthorSuggestions(["maria", " ivan.p ", "Maria", "", null]), [
    "ivan.p",
    "maria",
  ]);
  eq(historyAuthorSuggestions([]), []);
  eq(historyAuthorSuggestions(null), []);
  eq(historyAuthorSuggestions("ivan.p"), [], "a string is not a list");
});

check("THE SCOPE: no query can name a broker", () => {
  // Every filter a broker can set, at once.
  const query = buildHistoryQuery(
    {
      ...EMPTY,
      date: "2026-12-05",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-08",
      author: "ivan.p",
      policyNumber: "123",
      blancNumber: "174505",
      carNumber: "CB1234AB",
      payment: "Broker",
      annulled: true,
    },
    { limit: 999999 }
  );
  // Only these names may ever appear in the query string.
  const allowed = [
    "date",
    "dateFrom",
    "dateTo",
    "author",
    "policyNumber",
    "blancNumber",
    "carNumber",
    "payment",
    "annulled",
    "limit",
  ];
  const keys = query
    .replace(/^\?/, "")
    .split("&")
    .map((part) => part.split("=")[0]);
  for (const key of keys) {
    if (!allowed.includes(key)) {
      throw new Error(`unexpected query parameter "${key}" in ${query}`);
    }
  }

  // And the code that builds it has no broker anywhere (comments aside).
  for (const name of ["buildHistoryQuery", "sortHistoryRows"]) {
    const source = CTX[name]
      .toString()
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    if (/broker/i.test(source)) {
      throw new Error(`${name} knows about brokers: ${source}`);
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
