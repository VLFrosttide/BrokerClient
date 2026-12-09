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
  requestActivityAt,
  requestResubmitDeadline,
  isStaleRequest,
  canResubmitRequest,
  splitStaleRequests,
  requestClaimedByOffice,
  requestIsEditable,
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

// ---------------------------------------------------------------------------
// The two hours a rejected request can still be corrected
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-12-06T12:00:00Z");
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60000).toISOString();
// How long a rejection stays correctable, measured through the deadline helper
// (the file is a plain script, so its `const`s are not reachable from here).
const WINDOW =
  requestResubmitDeadline({ status: "rejected", updatedAt: iso(0) }) - NOW;

check("the window is two hours", () => {
  eq(WINDOW, 2 * 60 * 60 * 1000);
});

check("the newest activity on the card sets the clock", () => {
  eq(
    requestActivityAt({
      status: "rejected",
      statusChangedAt: iso(180),
      updatedAt: iso(240),
      lastMessage: { direction: "client", at: iso(5) },
    }),
    NOW - 5 * 60000
  );
  eq(requestActivityAt({}), 0);
  eq(requestActivityAt(null), 0);
});

check("the deadline is two hours after the last activity", () => {
  eq(
    requestResubmitDeadline({ status: "rejected", updatedAt: iso(30) }),
    NOW - 30 * 60000 + WINDOW
  );
  eq(requestResubmitDeadline({ status: "rejected" }), 0);
});

check("a fresh rejection can still be corrected", () => {
  const fresh = { status: "rejected", updatedAt: iso(119) };
  eq(isStaleRequest(fresh, { now: NOW }), false);
  eq(canResubmitRequest(fresh, { now: NOW }), true);
});

check("exactly two hours is still correctable, a second more is not", () => {
  const exact = {
    status: "rejected",
    updatedAt: new Date(NOW - WINDOW).toISOString(),
  };
  eq(isStaleRequest(exact, { now: NOW }), false);
  const over = {
    status: "rejected",
    updatedAt: new Date(NOW - WINDOW - 1000).toISOString(),
  };
  eq(isStaleRequest(over, { now: NOW }), true);
  eq(canResubmitRequest(over, { now: NOW }), false);
});

check("only a rejected request can expire", () => {
  for (const status of ["pending", "approved", "cancelled"]) {
    const old = { status, updatedAt: iso(600) };
    eq(isStaleRequest(old, { now: NOW }), false, status);
    eq(canResubmitRequest(old, { now: NOW }), false, status);
  }
});

check("a request without a usable time is never expired", () => {
  eq(isStaleRequest({ status: "rejected" }, { now: NOW }), false);
  eq(canResubmitRequest({ status: "rejected" }, { now: NOW }), true);
});

check("a message from either side resurrects an expired request", () => {
  // Rejected four hours ago, but the office wrote ten minutes ago.
  const officeWrote = {
    status: "rejected",
    statusChangedAt: iso(240),
    updatedAt: iso(10),
    lastMessage: { direction: "employee", at: iso(10) },
  };
  eq(isStaleRequest(officeWrote, { now: NOW }), false);
  eq(canResubmitRequest(officeWrote, { now: NOW }), true);

  const brokerWrote = {
    status: "rejected",
    statusChangedAt: iso(240),
    updatedAt: iso(10),
    lastMessage: { direction: "client", at: iso(10) },
  };
  eq(canResubmitRequest(brokerWrote, { now: NOW }), true);
});

check("expired cards are split off from the grid, in their own order", () => {
  const list = [
    { id: 1, status: "rejected", updatedAt: iso(5) },
    { id: 2, status: "rejected", updatedAt: iso(240) },
    { id: 3, status: "approved", updatedAt: iso(300) },
    { id: 4, status: "pending", createdAt: iso(400) },
  ];
  const { live, stale } = splitStaleRequests(list, { now: NOW });
  eq(live.map((r) => r.id), [1, 3, 4]);
  eq(stale.map((r) => r.id), [2]);
});

check("splitting does not reorder the caller's array", () => {
  const list = [
    { id: 1, status: "rejected", updatedAt: iso(240) },
    { id: 2, status: "approved", updatedAt: iso(5) },
  ];
  splitStaleRequests(list, { now: NOW });
  eq(list.map((r) => r.id), [1, 2]);
});

// ---------------------------------------------------------------------------
// The office's lease: the broker may not change a request an employee is on
// ---------------------------------------------------------------------------

check("a live lease of the office is recognised", () => {
  const claimed = { status: "pending", claimedBy: "office", claimExpiresAt: iso(-2) };
  eq(requestClaimedByOffice(claimed, { now: NOW }), true);
  eq(requestIsEditable(claimed, { now: NOW }), false, "so it cannot be edited");
  // A lease means nothing once it has run out: the request is work again.
  const lapsed = { status: "pending", claimedBy: "office", claimExpiresAt: iso(5) };
  eq(requestClaimedByOffice(lapsed, { now: NOW }), false);
  eq(requestIsEditable(lapsed, { now: NOW }), true);
});

check("only a pending request can be edited", () => {
  for (const status of ["approved", "rejected", "cancelled"]) {
    eq(
      requestIsEditable({ status, claimedBy: null }, { now: NOW }),
      false,
      status
    );
  }
  eq(requestIsEditable(null, { now: NOW }), false, "nothing");
});

check("a payload without a usable lease is nobody's", () => {
  eq(requestClaimedByOffice({ claimedBy: "office" }, { now: NOW }), false, "no stamp");
  eq(
    requestClaimedByOffice({ claimedBy: "office", claimExpiresAt: "not a date" }, { now: NOW }),
    false,
    "garbage"
  );
  eq(requestClaimedByOffice({ claimedBy: "broker", claimExpiresAt: iso(-2) }, { now: NOW }), false, "another side");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
