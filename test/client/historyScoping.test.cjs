"use strict";

// The History tab may only ever read its OWN broker's policies.
//
// The server scopes GET /client/insurances by the session and ignores any broker
// in the query, so this test guards the other half: the client must never even
// send one, and must not call any endpoint that takes a broker id.
//
// Run with:  node test/client/historyScoping.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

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

const read = (...parts) => fs.readFileSync(path.join(RENDERER, ...parts), "utf8");

function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/**
 * The server's tier endpoints, or null when the server repository does not sit
 * next to this one (a standalone clone simply skips the server-side checks).
 */
function readServer() {
  const serverFile = path.join(
    ROOT,
    "..",
    "InsuranceServer",
    "Requests",
    "TierEndpoints.js"
  );
  if (!fs.existsSync(serverFile)) {
    console.log("        (server repository not found - skipped)");
    return null;
  }
  return fs.readFileSync(serverFile, "utf8");
}

/** The body of GET /client/insurances: from its route to the next one. */
function endpointBody(server) {
  const start = server.indexOf('router.get("/client/insurances"');
  if (start < 0) throw new Error("the server no longer has GET /client/insurances");
  const next = server.indexOf("\n  router.", start + 10);
  return server.slice(start, next > start ? next : start + 8000);
}

// The History page and everything it loads into that window.
const HISTORY_FILES = [
  ["HistoryPage", "HistoryPage.js"],
  ["historyFilters.js"],
  ["appShell.js"],
  ["money.js"],
];

/** The paths this file passes to api(), in order. */
function apiPaths(source) {
  const paths = [];
  const pattern = /\bapi\(\s*([`"'])((?:[^`"'\\]|\\.)*?)\1/g;
  let match = null;
  while ((match = pattern.exec(source)) !== null) paths.push(match[2]);
  return paths;
}

const historyScript = read("HistoryPage", "HistoryPage.js");

check("the History page reads only /client/ endpoints", () => {
  const paths = apiPaths(historyScript);
  if (paths.length === 0) throw new Error("no api() call found - update this test");
  for (const apiPath of paths) {
    if (!apiPath.startsWith("/client/")) {
      throw new Error(`History calls ${apiPath} - a broker-scoped route is required`);
    }
  }
});

check("the History page reads the policies endpoint", () => {
  const paths = apiPaths(historyScript);
  if (!paths.some((apiPath) => apiPath.startsWith("/client/insurances"))) {
    throw new Error("History does not read /client/insurances");
  }
});

check("no History script mentions a broker id", () => {
  for (const parts of HISTORY_FILES) {
    const source = read(...parts);
    if (/broker[_-]?id/i.test(source)) {
      throw new Error(`${parts.join("/")} refers to a broker id`);
    }
  }
});

check("the History page has no broker id in its markup either", () => {
  const html = read("HistoryPage", "HistoryPage.html");
  if (/broker[_-]?id/i.test(html)) {
    throw new Error("HistoryPage.html carries a broker id");
  }
});

check("the History endpoint is the one the server scopes by session", () => {
  // A regression here would be silent, so the route is spelled out. The server
  // repository sits next to this one; a standalone clone simply skips the check.
  const server = readServer();
  if (!server) return;
  const body = endpointBody(server);
  if (!/req\.user\.brokerId/.test(body)) {
    throw new Error("the endpoint does not read the broker from the session");
  }
});

check("the author filter is answered with THIS broker's own accounts", () => {
  // "Requested by" must never reach another broker's logins: the server matches
  // the policy's request with the session's broker id, and the suggestions it
  // sends back are read the same way.
  const server = readServer();
  if (!server) return;
  const body = endpointBody(server);
  ok(/broker_requests br/.test(body), "the server does not join the requests at all");
  ok(
    /br\.BrokerId = \?[\s\S]{0,400}?CreatedBy LIKE \?/.test(body),
    "the author filter is not scoped by the session's broker"
  );
  ok(
    /SELECT DISTINCT br\.CreatedBy[\s\S]{0,400}?WHERE br\.BrokerId = \?/.test(body),
    "the suggestions are not read with the session's broker"
  );
  ok(/\bauthors\b/.test(body), "the response carries no author list");
});

check("a policy is attributed to the request that asked for it", () => {
  // insurance.Author is the OFFICE account that saved the policy - a different
  // question. The link is the blanc number stored on the request.
  const server = readServer();
  if (!server) return;
  const body = endpointBody(server);
  ok(
    /br\.InsuranceBlancNumber = insurance\.BlancNumber/.test(body),
    "the policy is not joined to its request by the blanc number"
  );
  ok(
    /br\.CreatedBy/.test(body),
    "the author is not the account that created the request"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
