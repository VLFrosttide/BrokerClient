"use strict";

// Node test for the broker's Bills tab (renderer/BillsPage, renderer/appShell.js,
// src/config.js).
//
// The tab is money, so three things must never drift:
//   * it exists for an account that sees prices and does NOT for one that works
//     without them (the server decides that);
//   * it is a page the window is allowed to load, and it draws the shared pills;
//   * it reads the signed-in account's OWN broker - the id comes from the session
//     (GET /account), never from anything the broker can type - and it only reads.
//
// Run with:  node test/client/billsPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/BillsPage/BillsPage.js");
const PAGE_HTML = read("renderer/BillsPage/BillsPage.html");
const PAGE_CSS = read("renderer/BillsPage/BillsPage.css");
const APP_SHELL = read("renderer/appShell.js");
const CONFIG = read("src/config.js");
const COMMON = read("renderer/common.js");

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

// ---------------------------------------------------------------------------
// It is a tab the broker can open - and one the right broker gets
// ---------------------------------------------------------------------------

check("the window is allowed to load the page", () => {
  ok(
    /"renderer\/BillsPage\/BillsPage\.html"/.test(CONFIG),
    "it is in ALLOWED_PAGES in src/config.js"
  );
});

check("the tab is in the shared navigation, not one page's copy", () => {
  ok(
    /bills:\s*"renderer\/BillsPage\/BillsPage\.html"/.test(APP_SHELL),
    "the page is registered in BROKER_PAGES"
  );
  const items = APP_SHELL.slice(
    APP_SHELL.indexOf("const BROKER_NAV_ITEMS"),
    APP_SHELL.indexOf("// The last unread count")
  );
  ok(/key: "bills"/.test(items), "there is no bills tab");
  ok(/labelKey: "nav\.bills"/.test(items), "it has no label key of its own");
});

check("a hidden-prices account is not offered the tab at all", () => {
  // The server decides it (brokers.HidePrices); the client only obeys.
  ok(/prices: true/.test(APP_SHELL), "the tab is not marked as a price-only tab");
  const filter = functionBody(APP_SHELL, "brokerNavItems");
  ok(
    /item\.prices \|\| brokerSeesPrices\(\)/.test(filter),
    "the price-only tabs are not filtered by the account's price visibility"
  );
  ok(
    /hidePrices/.test(functionBody(APP_SHELL, "rememberPriceVisibility")),
    "the server's answer is not stored"
  );
  ok(
    /localStorage/.test(functionBody(APP_SHELL, "storedPriceVisibility")),
    "the answer is not remembered for the next page"
  );
});

check("the tab label exists in every language", () => {
  const occurrences = COMMON.match(/"nav\.bills":/g) || [];
  ok(occurrences.length === 3, `expected bg/en/tr, found ${occurrences.length}`);
  for (const key of ["bills.title", "bills.outstanding", "bills.columns.amount"]) {
    const found = COMMON.match(new RegExp(`"${key.replace(/\./g, "\\.")}":`, "g")) || [];
    ok(found.length === 3, `${key} is missing a language (${found.length})`);
  }
});

check("the page belongs to the window's pages", () => {
  ok(/<nav id="Nav" class="nav-pills"><\/nav>/.test(PAGE_HTML), "it draws the pills");
  ok(/data-i18n="logout"/.test(PAGE_HTML), "and the logout button");
  ok(
    /<script src="BillsPage\.js" defer><\/script>/.test(PAGE_HTML),
    "and loads its own script"
  );
  const moneyAt = PAGE_HTML.indexOf('<script src="../money.js"');
  const pageAt = PAGE_HTML.indexOf('<script src="BillsPage.js"');
  ok(moneyAt > 0 && moneyAt < pageAt, "money.js must be loaded before the page's script");
});

check("the page highlights its own pill", () => {
  const nav = functionBody(PAGE_JS, "renderNav");
  ok(/renderBrokerNav\(Nav, "bills"/.test(nav), "the bills pill is not marked active");
});

// ---------------------------------------------------------------------------
// It reads this account's own bills, and nothing else
// ---------------------------------------------------------------------------

check("the broker id comes from the session, never from the page", () => {
  const load = functionBody(PAGE_JS, "loadBills");
  ok(load.includes('api("/account")'), "the account is not read first");
  ok(
    /account && account\.brokerId/.test(load),
    "the broker id is not taken from the account"
  );
  ok(load.includes("getBrokerId()"), "the id remembered at login is not the fallback");
  ok(
    /`\/brokers\/\$\{brokerId\}\/bills`/.test(load),
    "the bills are not read from /brokers/:id/bills"
  );
  // Nothing may be written: paying a bill is the office's job.
  ok(!/method:\s*"(POST|PUT|PATCH|DELETE)"/.test(PAGE_JS), "the page writes to the server");
});

check("a hidden-prices account is refused by the page as well", () => {
  const load = functionBody(PAGE_JS, "loadBills");
  ok(/account\.hidePrices/.test(load), "the answer is ignored");
  ok(
    load.indexOf("account.hidePrices") < load.indexOf("/brokers/"),
    "the bills are read before the account was checked"
  );
  ok(/state\.hidden/.test(functionBody(PAGE_JS, "body")), "the list is drawn anyway");
});

check("the figures are the server's, printed as euros", () => {
  ok(/outstanding/.test(PAGE_JS), "the outstanding total is not shown");
  ok(/CashBalance/.test(PAGE_JS), "the balance is not shown");
  ok(/formatEuro\(/.test(PAGE_JS), "money is not printed by renderer/money.js");
  ok(!/toFixed\(2\)/.test(PAGE_JS), "the page formats money itself");
});

check("the page is a fixed frame: only the list scrolls", () => {
  ok(
    /html,\s*\nbody \{[^}]*overflow: hidden/.test(PAGE_CSS),
    "the page itself scrolls - the list has no room to scroll in"
  );
  const wrap = ruleBody(PAGE_CSS, ".bills-table-wrap");
  ok(/flex: 1 1 auto/.test(wrap), "the list does not take the free height");
  ok(/overflow: auto/.test(wrap), "the list does not scroll inside itself");
  const summary = ruleBody(PAGE_CSS, ".bills-summary");
  ok(/flex: 0 0 auto/.test(summary), "the figures can be squeezed out of view");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
