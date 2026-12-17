"use strict";

// The History tab can ask the office to annul a policy (the X shown on hover).
//
// These checks guard the halves that must never drift apart:
//   - only a live policy is offered (nothing pending, nothing annulled);
//   - the request is a broker-scoped POST carrying the blanc and the reason;
//   - the card is an annulment card, and the office's Annulment tab can show
//     the reason it carries.
//
// Run with:  node test/client/historyAnnulment.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const RENDERER = path.join(ROOT, "renderer");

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
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || "value"}: expected ${b}, got ${a}`);
}

/** A server or office file, or null when that repository is not next to this one. */
function readNeighbour(repo, ...parts) {
  const file = path.join(ROOT, "..", repo, ...parts);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8");
}

const client = fs.readFileSync(
  path.join(RENDERER, "HistoryPage", "HistoryPage.js"),
  "utf8"
);
const filters = fs.readFileSync(path.join(RENDERER, "historyFilters.js"), "utf8");

// The row predicates, run the way the page runs them (the real file).
const CTX = { console };
vm.createContext(CTX);
vm.runInContext(filters, CTX, { filename: "historyFilters.js" });
const { historyRowAnnulPending, historyRowAnnullable } = CTX;

check("a live policy may be offered for annulment", () => {
  ok(historyRowAnnullable({ Annulled: 0, BlancNumber: "174505" }));
});

check("an annulled or already pending policy is not offered", () => {
  ok(!historyRowAnnullable({ Annulled: 1, BlancNumber: "174505" }));
  ok(
    !historyRowAnnullable({
      Annulled: 0,
      AnnulPending: 1,
      BlancNumber: "174505",
    })
  );
  ok(
    !historyRowAnnullable({ Annulled: 0, BlancNumber: "" }),
    "without a blanc there is nothing to ask for"
  );
});

check("a pending annulment is told apart from a live policy", () => {
  eq(historyRowAnnulPending({ Annulled: 0, AnnulPending: 1 }), true);
  eq(historyRowAnnulPending({ Annulled: 1 }), false, "an annulled one is settled");
  eq(historyRowAnnulPending(null), false);
});

check("the X is only drawn through the predicate", () => {
  ok(
    client.includes("if (!historyRowAnnullable(row)) return null;"),
    "historyAnnulButton does not check historyRowAnnullable"
  );
  ok(client.includes('class: "row-hover-x"'), "the X is not the shared hover action");
  const appCss = fs.readFileSync(path.join(RENDERER, "app.css"), "utf8");
  ok(
    appCss.includes("button.row-hover-x:focus-visible"),
    "app.css no longer reveals the hover action for the keyboard"
  );
});

check("the X never triggers the row that opens a request", () => {
  ok(
    client.includes(
      'button.addEventListener("keydown", (event) => event.stopPropagation());'
    ),
    "a keydown on the X reaches the row"
  );
  const button = client.slice(
    client.indexOf("function historyAnnulButton"),
    client.indexOf("function promptAnnulmentReason")
  );
  ok(/event\.stopPropagation\(\)/.test(button), "a click on the X reaches the row");
});

check("the request is a broker-scoped POST with the reason", () => {
  const start = client.indexOf('api("/client/annulments"');
  if (start < 0) throw new Error("the page never posts to /client/annulments");
  const body = client.slice(start, start + 900);
  ok(body.includes('method: "POST"'), "not a POST");
  ok(body.includes("JSON.stringify"), "not a JSON body");
  ok(/\bblancNumber,/.test(body), "the blanc number does not travel");
  ok(/\breason,/.test(body), "the reason does not travel");
  ok(/clientMessageId/.test(body), "a retry is not idempotent");
});

check("a waiting request is visible in the table", () => {
  ok(client.includes('t("history.statusAnnulPending")'), "no pending status text");
  ok(client.includes("is-annul-pending"), "no pending pill style");
  ok(client.includes("row-annul-pending"), "no pending row tint");
  ok(
    client.includes(
      'if (historyRowAnnulled(row)) return t("history.statusAnnulled");'
    ),
    "the export does not print the status"
  );
});

check("the actions column has no cell in the Excel export", () => {
  ok(
    /visibleHistoryColumns\(HISTORY_COLUMNS\)\.filter\(/.test(client),
    "the export includes the X column"
  );
});

check("the server opens a broker-scoped annulment route", () => {
  const server = readNeighbour("InsuranceServer", "Requests", "BrokerRequests.js");
  if (!server) {
    console.log("        (server repository not found - skipped)");
    return;
  }
  const start = server.indexOf('router.post("/client/annulments"');
  if (start < 0) throw new Error("POST /client/annulments is missing");
  const body = server.slice(start, start + 6500);
  ok(/brokerScope\(req, res\)/.test(body), "the broker is not read from the session");
  ok(/AnnulPending = 1/.test(body), "the policy is not flagged pending");
  ok(/requestType: "annulment"/.test(body), "the card is not an annulment card");
  ok(/AnnulRequestId/.test(body), "the card is not linked to the policy");
});

check("no annulment card ever expires", () => {
  const clientRoute = readNeighbour("InsuranceServer", "Requests", "BrokerRequests.js");
  const apiRoute = readNeighbour("InsuranceServer", "Requests", "BrokerApi.js");
  const store = readNeighbour("InsuranceServer", "db", "brokerRequests.js");
  const tier = readNeighbour("InsuranceServer", "Requests", "TierEndpoints.js");
  if (!clientRoute || !apiRoute || !store || !tier) {
    console.log("        (server repository not found - skipped)");
    return;
  }

  const clientStart = clientRoute.indexOf('router.post("/client/annulments"');
  const clientBody = clientRoute.slice(clientStart, clientStart + 6500);
  ok(!/expiresAt/.test(clientBody), "the History card is created with an expiry");

  const apiStart = apiRoute.indexOf('"/api/broker/v1/annulment-requests"');
  const apiEnd = apiRoute.indexOf("router.get(", apiStart);
  const apiBody = apiRoute.slice(
    apiStart,
    apiEnd > apiStart ? apiEnd : apiStart + 7000
  );
  ok(!/expiresAt/.test(apiBody), "the API card is created with an expiry");

  const sweepStart = store.indexOf("async function expireApiCards");
  const sweep = store.slice(sweepStart, sweepStart + 2600);
  ok(
    /RequestType <> 'annulment'/.test(sweep),
    "the 24-hour sweep would still expire an annulment card"
  );

  const staleStart = store.indexOf("async function sweepStaleBrokerRequests");
  const stale = store.slice(staleStart, staleStart + 3000);
  ok(
    /RequestType <> 'annulment'/.test(stale),
    "the daily sweep would still delete a refused annulment card"
  );

  ok(!tier.includes("ExpiresAt = DATE_ADD"), "a refusal still stamps an expiry");
  ok(!tier.includes("API_CARD_TTL_HOURS"), "a refusal still gives a new window");
});

check("the office's Annulment tab can show the reason", () => {
  const tier = readNeighbour("InsuranceServer", "Requests", "TierEndpoints.js");
  if (!tier) {
    console.log("        (server repository not found - skipped)");
    return;
  }
  ok(
    /r\.Body AS RequestReason/.test(tier),
    "GET /admin/annulments does not send the card's reason"
  );
  const office = readNeighbour(
    "Insurance",
    "renderer",
    "WorkPage",
    "WorkPage.js"
  );
  if (!office) {
    console.log("        (office client not found - skipped)");
    return;
  }
  ok(
    /row\.RequestReason/.test(office),
    "the Annulment tab never reads RequestReason"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;