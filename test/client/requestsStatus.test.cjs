"use strict";

// Node test for the card placement rules (renderer/requestsStatus.js): which
// block a request goes to, how it is badged and in what order the cards read.
// Runs the REAL renderer file in a vm.
//
// Run with:  node test/client/requestsStatus.test.cjs

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "requestsStatus.js"),
    "utf8"
  ),
  CTX,
  { filename: "requestsStatus.js" }
);
const {
  normalizeRequestStatus,
  requestSection,
  isLowPriorityRequest,
  requestStatusKey,
  requestOfficeBadgeKey,
  sortRequestCards,
  groupRequestCards,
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

check("an unknown status is treated as pending", () => {
  eq(normalizeRequestStatus("weird"), "pending");
  eq(normalizeRequestStatus(null), "pending");
  eq(normalizeRequestStatus("APPROVED"), "approved");
});

check("pending requests are low priority, decided ones are not", () => {
  eq(isLowPriorityRequest({ status: "pending" }), true);
  for (const status of ["approved", "rejected", "cancelled"]) {
    eq(isLowPriorityRequest({ status }), false);
  }
});

check("the section of a request follows its status", () => {
  eq(requestSection("pending"), "pending");
  eq(requestSection("approved"), "decided");
  eq(requestSection("rejected"), "decided");
  eq(requestSection("cancelled"), "decided");
});

check("the badge is the status key", () => {
  eq(requestStatusKey("approved"), "requests.status.approved");
  eq(requestStatusKey("nonsense"), "requests.status.pending");
});

check("the office's message gets its own badge, never the status one", () => {
  eq(
    requestOfficeBadgeKey({
      status: "pending",
      lastMessage: { direction: "employee", text: "Need the blanc" },
    }),
    "requests.messageFromOffice"
  );
  eq(
    requestOfficeBadgeKey({
      status: "pending",
      lastMessage: { direction: "employee", text: "Need the blanc" },
      unreadForBroker: true,
    }),
    "requests.unreadOfficeMessage"
  );
  eq(
    requestOfficeBadgeKey({
      status: "pending",
      lastMessage: { direction: "client", text: "Any news?" },
    }),
    ""
  );
  eq(requestOfficeBadgeKey({ status: "approved", lastMessage: null }), "");
});

check("awaiting cards read oldest first, decided cards newest first", () => {
  const list = [
    { id: 1, status: "pending", createdAt: "2026-12-01T10:00:00Z" },
    { id: 2, status: "pending", createdAt: "2026-12-01T09:00:00Z" },
    { id: 3, status: "approved", createdAt: "2026-12-01T08:00:00Z" },
    { id: 4, status: "approved", createdAt: "2026-12-01T12:00:00Z" },
  ];
  const grouped = groupRequestCards(list);
  eq(grouped.pending.map((r) => r.id), [2, 1]);
  eq(grouped.decided.map((r) => r.id), [4, 3]);
});

check("grouping does not reorder the caller's array", () => {
  const list = [
    { id: 1, status: "pending", createdAt: "2026-12-01T10:00:00Z" },
    { id: 2, status: "approved", createdAt: "2026-12-01T09:00:00Z" },
  ];
  groupRequestCards(list);
  eq(list.map((r) => r.id), [1, 2]);
});

check("sorting uses updatedAt when it exists", () => {
  const list = [
    { id: 1, status: "approved", createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-02T09:00:00Z" },
    { id: 2, status: "approved", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:00:00Z" },
  ];
  eq(sortRequestCards(list).map((r) => r.id), [1, 2]);
});

check("a missing date does not throw", () => {
  const list = [{ id: 1, status: "approved" }, { id: 2, status: "approved" }];
  eq(sortRequestCards(list).map((r) => r.id), [1, 2]);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
