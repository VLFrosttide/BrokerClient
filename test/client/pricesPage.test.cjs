"use strict";

// Node test for the broker's Set Prices tab (renderer/PricesPage,
// renderer/appShell.js, src/config.js).
//
// The tab sets real money terms, so these must never drift:
//   * it exists for an account that sees prices and NOT for one that works
//     without them (price-only tab, like the Bills tab);
//   * it is a page the window is allowed to load, and it draws the shared pills;
//   * it reads and saves through /client/prices only - the broker is never sent
//     by the page (the server scopes by the session), and the credit shown is
//     computed from the constants the server sent.
//
// Run with:  node test/client/pricesPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/PricesPage/PricesPage.js");
const PAGE_HTML = read("renderer/PricesPage/PricesPage.html");
const PAGE_CSS = read("renderer/PricesPage/PricesPage.css");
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

// ---------------------------------------------------------------------------
// It is a tab the broker can open - and one the right broker gets
// ---------------------------------------------------------------------------

check("the window is allowed to load the page", () => {
  ok(
    /"renderer\/PricesPage\/PricesPage\.html"/.test(CONFIG),
    "it is in ALLOWED_PAGES in src/config.js"
  );
});

check("the tab is in the shared navigation, priced-only like the bills", () => {
  ok(
    /prices:\s*"renderer\/PricesPage\/PricesPage\.html"/.test(APP_SHELL),
    "the page is registered in BROKER_PAGES"
  );
  const items = APP_SHELL.slice(
    APP_SHELL.indexOf("const BROKER_NAV_ITEMS"),
    APP_SHELL.indexOf("// The last unread count")
  );
  ok(/key: "prices"/.test(items), "there is no prices tab");
  ok(/labelKey: "nav\.prices"/.test(items), "it has no label key of its own");
  const block = /key: "prices"[\s\S]*?\},/.exec(items);
  ok(block && /prices: true/.test(block[0]), "it is not marked as a price-only tab");
});

check("the tab label exists in every language", () => {
  const occurrences = COMMON.match(/"nav\.prices":/g) || [];
  ok(occurrences.length === 3, `expected bg/en/tr, found ${occurrences.length}`);
  for (const key of [
    "prices.title",
    "prices.insurancePrice",
    "prices.leftover",
    "prices.minimum",
  ]) {
    const found =
      COMMON.match(new RegExp(`"${key.replace(/\./g, "\\.")}":`, "g")) || [];
    ok(found.length === 3, `${key} is missing a language (${found.length})`);
  }
});

check("the subtitle under the title lumps the hidden tax into the Stripe fee", () => {
  // The broker must see ONE fee (the Stripe fee), never our internal 1.00 tax
  // as a separate line of the cost breakdown.
  const subtitles = Array.from(
    COMMON.matchAll(/"prices\.subtitle":\s*\n?\s*"([^"]*)"/g)
  ).map((m) => m[1]);
  ok(subtitles.length === 3, `expected bg/en/tr subtitles, found ${subtitles.length}`);
  for (const text of subtitles) {
    ok(!/1[.,]00/.test(text), `the hidden 1.00 tax is still shown: ${text}`);
    ok(!/\btax\b|\bтакса\b|\bvergi\b/i.test(text.replace(/Stripe/gi, "")),
      `the subtitle still names a separate tax: ${text}`);
    ok(/Stripe/.test(text), `the single card fee is not the Stripe fee: ${text}`);
  }
});

check("the page belongs to the window's pages", () => {
  ok(/<nav id="Nav" class="nav-pills"><\/nav>/.test(PAGE_HTML), "it draws the pills");
  ok(/data-i18n="logout"/.test(PAGE_HTML), "and the logout button");
  ok(
    /<script src="PricesPage\.js" defer><\/script>/.test(PAGE_HTML),
    "and loads its own script"
  );
  const moneyAt = PAGE_HTML.indexOf('<script src="../money.js"');
  const pageAt = PAGE_HTML.indexOf('<script src="PricesPage.js"');
  ok(moneyAt > 0 && moneyAt < pageAt, "money.js must be loaded before the page's script");
});

check("the page highlights its own pill", () => {
  const nav = functionBody(PAGE_JS, "renderNav");
  ok(/renderBrokerNav\(Nav, "prices"/.test(nav), "the prices pill is not marked active");
});

// ---------------------------------------------------------------------------
// It talks to /client/prices only
// ---------------------------------------------------------------------------

check("the page reads and saves /client/prices, and names no broker", () => {
  ok(
    PAGE_JS.includes('api("/client/prices")'),
    "the grid is not read from /client/prices"
  );
  ok(
    /method:\s*"PUT"/.test(PAGE_JS) && PAGE_JS.includes('"/client/prices"'),
    "the prices are not saved with PUT /client/prices"
  );
  ok(
    /"Content-Type":\s*"application\/json"/.test(PAGE_JS),
    "the save does not send JSON"
  );
  ok(
    !/\/brokers\//.test(PAGE_JS),
    "the page names a broker - the server scopes by the session"
  );
});

check("a hidden-prices account is refused by the page as well", () => {
  const load = functionBody(PAGE_JS, "loadPrices");
  ok(/prices_hidden/.test(load), "the server's refusal is ignored");
  ok(/state\.hidden/.test(load), "the refusal is not remembered");
  ok(
    /state\.hidden/.test(functionBody(PAGE_JS, "body")),
    "the grid is drawn anyway"
  );
});

check("the leftover uses the card constants the server sent", () => {
  ok(
    /state\.card\.tax/.test(PAGE_JS),
    "the tax is not taken from the server's answer"
  );
  ok(
    /state\.card\.feePercent/.test(PAGE_JS) && /state\.card\.feeFixed/.test(PAGE_JS),
    "the card fee is not taken from the server's answer"
  );
  ok(/leftoverCents/.test(PAGE_JS), "no leftover is calculated");
  ok(/minimumCents/.test(PAGE_JS), "a price under the base cost is not refused");
  ok(/formatEuro\(/.test(PAGE_JS), "money is not printed by renderer/money.js");
  ok(!/toFixed\(2\)/.test(PAGE_JS), "the page formats money itself");
});

check("the page is a fixed frame: only the grid scrolls", () => {
  ok(
    /html,\s*\nbody \{[^}]*overflow: hidden/.test(PAGE_CSS),
    "the page itself scrolls - the grid has no room to scroll in"
  );
  ok(/\.prices-table-wrap \{/.test(PAGE_CSS), "no grid wrapper rule");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
