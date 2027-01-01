"use strict";

// Card payments on the History tab (Stripe Checkout).
//
// Walk-in: the broker opens the hosted Stripe Checkout page on this PC (the
// customer types the card there). Remote: the broker sends the payment link to
// the customer, who pays from their own device. Both are the same Checkout
// Session; the channel travels in the request body.
//
// These checks guard the halves that must never drift apart:
//   * the main process only opens an https://checkout.stripe.com/c/pay/... URL;
//   * the page asks the server for a session with the channel, never an amount;
//   * the remote link is listed / copied / cancelled through the broker-scoped
//     /client/payment-links routes, and the page never names a broker;
//   * every new word exists in all three languages.
//
// Run with:  node test/client/historyPayments.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");
const exists = (relative) => fs.existsSync(path.join(ROOT, relative));

const MAIN = read("src/main.js");
const PRELOAD = read("renderer/preload.js");
const PAGE = read("renderer/HistoryPage/HistoryPage.js");
const CSS = read("renderer/HistoryPage/HistoryPage.css");
const COMMON = read("renderer/common.js");

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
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
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}

/** The body of one top-level function; a top-level `}` closes it. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

function readNeighbour(repo, ...parts) {
  const file = path.join(ROOT, "..", repo, ...parts);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

(async () => {
  // -------------------------------------------------------------------------
  // The external URL allowlist
  // -------------------------------------------------------------------------

  await check("the URL allowlist is its own importable module", async () => {
    ok(exists("src/externalUrl.js"), "src/externalUrl.js is missing");
    ok(/export function safeCheckoutUrl/.test(read("src/externalUrl.js")));
  });

  const { safeCheckoutUrl } = await import(
    pathToFileURL(path.join(ROOT, "src", "externalUrl.js")).href
  );

  await check("only a hosted Stripe Checkout URL is accepted", () => {
    const good = "https://checkout.stripe.com/c/pay/cs_test_a1b2c3?prefilled=1";
    eq(safeCheckoutUrl(good), good, "a real Checkout Session url must pass");
    ok(safeCheckoutUrl("https://checkout.stripe.com/c/pay/cs_live_9"), "live url");
  });

  await check("anything else is refused", () => {
    for (const bad of [
      "",
      null,
      undefined,
      42,
      "not a url",
      "http://checkout.stripe.com/c/pay/cs_test_1",
      "https://checkout.stripe.com.evil.test/c/pay/cs_test_1",
      "https://evil.test/https://checkout.stripe.com/c/pay/cs_test_1",
      "https://user:pass@checkout.stripe.com/c/pay/cs_test_1",
      "https://checkout.stripe.com/",
      "https://checkout.stripe.com/c/pay/../settings",
      "https://stripe.com/c/pay/cs_test_1",
      "file:///C:/Windows/System32/calc.exe",
      "javascript:alert(1)",
      "https://checkout.stripe.com:444/c/pay/cs_test_1",
    ]) {
      eq(safeCheckoutUrl(bad), null, `must refuse ${JSON.stringify(bad)}`);
    }
  });

  await check("the main process opens only the URL the checker accepted", () => {
    ok(/import \{ safeCheckoutUrl \} from "\.\/externalUrl\.js"/.test(MAIN));
    const handler = MAIN.slice(
      MAIN.indexOf('ipcMain.handle("OpenCheckout"'),
      MAIN.indexOf('ipcMain.handle("CopyText"')
    );
    ok(handler, "no OpenCheckout handler");
    ok(/const url = safeCheckoutUrl\(rawUrl\)/.test(handler), "not checked");
    ok(/if \(!url\)/.test(handler), "a refused url must stop there");
    ok(/await shell\.openExternal\(url\)/.test(handler), "it never opens the browser");
    eq((MAIN.match(/shell\.openExternal\(/g) || []).length, 1, "another openExternal exists");
  });

  await check("CopyText puts the link on the clipboard from the main process", () => {
    ok(/clipboard/.test(MAIN), "clipboard is not imported");
    const handler = MAIN.slice(MAIN.indexOf('ipcMain.handle("CopyText"'));
    ok(/clipboard\.writeText\(/.test(handler), "nothing is written to the clipboard");
    ok(/ipcRenderer\.invoke\("CopyText"/.test(PRELOAD), "preload does not expose CopyText");
  });

  await check("preload exposes OpenCheckout over the bridge", () => {
    ok(
      /OpenCheckout: \(url\) => ipcRenderer\.invoke\("OpenCheckout", url\)/.test(PRELOAD),
      "no OpenCheckout bridge method"
    );
  });

  // -------------------------------------------------------------------------
  // The page asks the server for a session
  // -------------------------------------------------------------------------

  await check("the checkout endpoint is built from the blanc number only", () => {
    const body = functionBody(PAGE, "checkoutPath");
    ok(/\/client\/insurances\//.test(body), "no checkout path");
    ok(/encodeURIComponent/.test(body), "the blanc is not encoded");
    ok(!/brokerId|broker_id/i.test(body), "the page must never name a broker");
  });

  await check("both channels are posted: walk_in and remote", () => {
    ok(
      PAGE.includes('JSON.stringify({ channel: "walk_in" })'),
      "walk_in is not sent"
    );
    ok(
      PAGE.includes('JSON.stringify({ channel: "remote" })'),
      "remote is not sent"
    );
  });

  await check("the page never sends an amount with the checkout request", () => {
    const start = PAGE.indexOf("async function startWalkIn()");
    ok(start >= 0, "startWalkIn is missing");
    const body = PAGE.slice(start, PAGE.indexOf("async function cancelLink()"));
    ok(!/\bprice\b|\bamount\b|\btotal\b/i.test(body.replace(/totalAmount/g, "")),
      "the total is the server's (from Set Prices), not the page's");
    ok(/JSON\.stringify\(\{ channel: "walk_in" \}\)/.test(body), "the body is not just the channel");
  });

  await check("the payment button is only drawn through the payable predicate", () => {
    ok(functionBody(PAGE, "historyPayButton").includes("if (!historyPayable(row)) return null;"));
    const payable = functionBody(PAGE, "historyPayable");
    ok(/pricesVisible\(\)/.test(payable), "a priced-hidden account must not be offered it");
    ok(/historyRowAnnulled\(row\)/.test(payable), "an annulled policy must not be offered it");
    ok(/BlancNumber/.test(payable), "without a blanc there is nothing to pay");
    ok(PAGE.includes("const payButton = historyPayButton(entry);"), "the table never calls it");
    ok(/class: "history-pay-button"/.test(PAGE), "no visible style for the action");
    ok(CSS.includes(".history-pay-button"), "no CSS for the payment button");
  });

  await check("a click on the payment button never reaches the row that opens the request", () => {
    const body = functionBody(PAGE, "historyPayButton");
    ok(/event\.stopPropagation\(\)/.test(body), "the click bubbles to the row");
    ok(/promptCardPayment\(row\)/.test(body), "it does not open the dialog");
  });

  await check("walk-in opens the returned Stripe URL through the bridge", () => {
    const start = PAGE.indexOf("async function startWalkIn()");
    const body = PAGE.slice(start, PAGE.indexOf("async function cancelLink()"));
    ok(/window\.bridge\.OpenCheckout\(String\(data\.url\)\)/.test(body),
      "OpenCheckout is not called with the server's url");
    ok(/if \(!data \|\| !data\.url\)/.test(body), "a missing url is not refused");
  });

  await check("the remote link is listed, copied and cancelled through /client/payment-links", () => {
    ok(PAGE.includes("api(`/client/payment-links${query}`)"), "the listing is not read");
    ok(/\/client\/payment-links\/\$\{Number\(link\.id\)\}\/cancel/.test(PAGE),
      "the cancel route is not called");
    ok(/window\.bridge\.CopyText\(String\(url\)\)/.test(PAGE), "the link is not copied");
    ok(PAGE.includes("history.payLinkExpires"), "the expiry is not shown");
    ok(PAGE.includes("history.payLinkWaiting"), "no waiting state");
    ok(PAGE.includes("history.payLinkPaid"), "no paid state");
    ok(PAGE.includes("history.payLinkExpired"), "no expired state");
    ok(PAGE.includes("history.payLinkFailed"), "no failed state");
    ok(/fresh\.status === "failed"/.test(PAGE), "the poll never sees a failed payment");
    ok(/link\.status === "failed"/.test(PAGE), "a failed link is not drawn");
  });

  await check("the dialog polls the link state and stops with itself", () => {
    ok(/setInterval\(\(\) => \{\s*void pollLink\(\);\s*\}, 4000\)/.test(PAGE),
      "the open links are not polled");
    const showLink = PAGE.slice(PAGE.indexOf("const showLink = (next) => {"));
    ok(/if \(link\.status === "open" && link\.id\) startPoll\(\)/.test(showLink),
      "the poll does not stop for a final state");
    const closeStart = PAGE.indexOf("const close = () => {");
    const close = PAGE.slice(closeStart, PAGE.indexOf("const keydown =", closeStart));
    ok(/stopPoll\(\)/.test(close), "closing the dialog leaves the poll running");
  });

  await check("the server exposes the two channels and the links routes", () => {
    const server = readNeighbour("InsuranceServer", "Requests", "BrokerCheckout.js");
    if (!server) {
      console.log("        (server repository not found - skipped)");
      return;
    }
    ok(/normalizeCheckoutChannel/.test(server), "no channel normaliser");
    ok(/CHECKOUT_CHANNELS = new Set\(\["walk_in", "remote"\]\)/.test(server),
      "the channels drifted");
    ok(/router\.get\("\/client\/payment-links"/.test(server), "no link listing");
    ok(/\/client\/payment-links\/:id\/cancel/.test(server), "no cancel route");
    ok(/checkout\.session\.expired/.test(server), "the expired event is not handled");
    const listing = server.slice(
      server.indexOf('router.get("/client/payment-links"'),
      server.indexOf('router.post(\n    "/client/payment-links/:id/cancel"') > 0
        ? server.indexOf('router.post(\n    "/client/payment-links/:id/cancel"')
        : server.indexOf('router.post("/client/payment-links/:id/cancel"')
    );
    ok(/req\.user\.brokerId/.test(listing), "the listing does not scope by the session");
    ok(/WHERE \$\{where\}/.test(listing), "no broker scope in the query");
  });

  // -------------------------------------------------------------------------
  // i18n
  // -------------------------------------------------------------------------

  await check("every new payment word exists in Bulgarian, English and Turkish", () => {
    const keys = Array.from(
      new Set(
        Array.from(PAGE.matchAll(/t\("(history\.pay[A-Za-z]+)"/g)).map((m) => m[1])
      )
    );
    ok(keys.length >= 20, `only ${keys.length} payment keys found in the page`);
    for (const key of keys) {
      const count = (COMMON.match(new RegExp(`"${key}":`, "g")) || []).length;
      eq(count, 3, `${key} must exist in all three languages`);
    }
    // Passed to the option builder as a key, so the t("...") scan does not see them.
    for (const key of [
      "history.payWalkIn",
      "history.payWalkInHint",
      "history.payRemote",
      "history.payRemoteHint",
      "history.payOpened",
    ]) {
      const count = (COMMON.match(new RegExp(`"${key}":`, "g")) || []).length;
      eq(count, 3, `${key} must exist in all three languages`);
    }
  });

  await check("the actions column header no longer says just Annul", () => {
    ok(/labelKey: "history\.columns\.actions"/.test(PAGE));
    eq((COMMON.match(/"history\.columns\.actions":/g) || []).length, 3);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
