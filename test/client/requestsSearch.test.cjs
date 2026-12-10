"use strict";

// Node test for the search helpers of the Requests tab
// (renderer/requestsSearch.js). Runs the REAL renderer file in a vm.
//
// Run with:  node test/client/requestsSearch.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "requestsSearch.js"),
    "utf8"
  ),
  CTX,
  { filename: "requestsSearch.js" }
);
const {
  requestsSearchNormalize,
  requestsSearchTokens,
  requestsSearchMatches,
  requestSearchText,
  requestMatchesSearch,
  requestAuthorName,
  requestAuthor,
  requestMatchesAuthor,
  requestAuthors,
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

const REQUEST = {
  id: 1,
  subject: "Duration: 1 месец, Starting Date: 01/12/2026, Blanc Number: 174505",
  body: "Моля издайте полица за автомобила.",
  fields: {
    clientName: "Иван Иванов",
    address: "София, ул. „Витоша“ 12",
    chassisNumber: "WVWZZZ1JZ3W386752",
    carBrand: "Volkswagen",
    color: "Черен",
    carNumber: "CB1234AB",
    policyNumber: null,
    blancNumber: 174505,
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
    currency: "EUR",
  },
  documents: [{ id: 9, filename: "invoice-174505.pdf" }],
  lastMessage: { direction: "employee", text: "Готова е, документите са прикачени." },
  handledByName: "Anna",
};

check("normalize collapses whitespace and case", () => {
  eq(requestsSearchNormalize("  Policy   123 "), "policy 123");
  eq(requestsSearchNormalize(null), "");
});

check("tokens are distinct and lower-case", () => {
  eq(requestsSearchTokens("PDF pdf 174505"), ["pdf", "174505"]);
  eq(requestsSearchTokens(""), []);
});

check("a blank query matches everything", () => {
  eq(requestsSearchMatches("anything", ""), true);
  eq(requestMatchesSearch(REQUEST, "   "), true);
});

check("every word must appear, in any order", () => {
  eq(requestsSearchMatches("Полица за CB1234AB", "cb1234ab полица"), true);
  eq(requestsSearchMatches("Полица за CB1234AB", "cb1234ab motor"), false);
});

check("the search text covers subject, body and policy fields", () => {
  const text = requestSearchText(REQUEST);
  for (const needle of ["CB1234AB", "издайте", "174505", "1 месец", "EUR"]) {
    if (!text.includes(needle)) throw new Error(`missing "${needle}"`);
  }
});

check("the search text covers the client and vehicle facts", () => {
  const text = requestSearchText(REQUEST);
  for (const needle of [
    "Иван Иванов",
    "Витоша",
    "WVWZZZ1JZ3W386752",
    "Volkswagen",
    "Черен",
  ]) {
    if (!text.includes(needle)) throw new Error(`missing "${needle}"`);
  }
  eq(requestMatchesSearch(REQUEST, "chassis"), false, "a label is not content");
  eq(requestMatchesSearch(REQUEST, "vwzzz"), true);
});

check("the facts are searchable when they only exist in the body", () => {
  const bodyOnly = {
    id: 3,
    subject: "Duration: 1 месец, Starting Date: 01/12/2026, Blanc Number: 174505",
    body: "[Broker info]\nClient name: Мария\nColor: Червен",
    fields: { blancNumber: 174505 },
  };
  eq(requestMatchesSearch(bodyOnly, "мария"), true);
  eq(requestMatchesSearch(bodyOnly, "червен"), true);
});

check("the search text covers file names and the office's answer", () => {
  const text = requestSearchText(REQUEST);
  if (!text.includes("invoice-174505.pdf")) throw new Error("missing the file name");
  if (!text.includes("документите")) throw new Error("missing the office message");
});

check("a null field does not break the search", () => {
  eq(requestMatchesSearch({ ...REQUEST, fields: { ...REQUEST.fields, policyNumber: null } }, "174505"), true);
});

check("a request with no fields at all still matches its subject", () => {
  eq(requestMatchesSearch({ id: 2, subject: "Blanc question" }, "blanc"), true);
});

check("searching by the office employee name works", () => {
  eq(requestMatchesSearch(REQUEST, "anna"), true);
});

check("no match returns false", () => {
  eq(requestMatchesSearch(REQUEST, "nonexistent"), false);
});

// ---------------------------------------------------------------------------
// The author filter: which ACCOUNT of the broker created the request
// ---------------------------------------------------------------------------

const BY_IVAN = { ...REQUEST, createdBy: "Ivan.P" };
const BY_MARIA = { ...REQUEST, createdBy: "maria" };

check("the creator is read off the request", () => {
  eq(requestAuthorName(BY_IVAN), "Ivan.P");
  eq(requestAuthor(BY_IVAN), "ivan.p");
  eq(requestAuthorName({}), "");
  eq(requestAuthorName(null), "");
  eq(requestAuthor({ createdBy: "  Maria  " }), "maria");
});

check("a blank author filter keeps every card", () => {
  eq(requestMatchesAuthor(BY_IVAN, ""), true);
  eq(requestMatchesAuthor(BY_IVAN, "   "), true);
  eq(requestMatchesAuthor({}, ""), true);
});

check("the filter matches the creator, case-insensitively", () => {
  eq(requestMatchesAuthor(BY_IVAN, "ivan.p"), true);
  eq(requestMatchesAuthor(BY_IVAN, "IVAN"), true);
  eq(requestMatchesAuthor(BY_IVAN, "maria"), false);
  eq(requestMatchesAuthor(BY_MARIA, "MAR"), true);
});

check("the filter only looks at the creator, not at the card's text", () => {
  // The client's name is in the card, but it is not who created the request.
  eq(requestMatchesAuthor(BY_IVAN, "Мария"), false);
  eq(requestMatchesAuthor(BY_IVAN, "174505"), false);
});

check("a card with no recorded creator is never hidden", () => {
  // Rows written before the server stored a creator cannot be attributed to
  // anybody, so an author filter must not swallow them.
  eq(requestMatchesAuthor({ id: 5, subject: "old" }, "ivan.p"), true);
  eq(requestMatchesAuthor({ id: 5, createdBy: "" }, "ivan.p"), true);
});

check("the creator is part of the free-text search as well", () => {
  eq(requestMatchesSearch(BY_IVAN, "ivan.p"), true);
  // The client's name and the creator in one query: the same rule as ever.
  eq(requestMatchesSearch(BY_IVAN, "иван ivan"), true);
});

check("the suggestions list the creators once each, alphabetically", () => {
  const list = [
    { id: 1, createdBy: "Maria" },
    { id: 2, createdBy: "ivan.p" },
    { id: 3, createdBy: "maria" },
    { id: 4, createdBy: "" },
    { id: 5 },
  ];
  eq(requestAuthors(list), ["ivan.p", "Maria"]);
  eq(requestAuthors([]), []);
  eq(requestAuthors(null), []);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
