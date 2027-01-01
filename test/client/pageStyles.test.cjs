"use strict";

// Every broker page shares one header: the sticky bar with the shield brand
// mark. Those rules therefore live in renderer/app.css, which every page links,
// and not in the stylesheet of one page.
//
// This is not cosmetic. When the header rules lived in RequestsPage.css only,
// the request page (the new-request form) rendered the inline <svg> at the
// browser default size - a 300x150 black shield - and the header covered a
// screen and a half. The page still "worked", so only a test catches it.
//
// Run with:  node test/client/pageStyles.test.cjs

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const RENDERER = path.join(ROOT, "renderer");
const APP_CSS = path.join(RENDERER, "app.css");

const PAGES = [
  path.join(RENDERER, "LoginPage", "index.html"),
  path.join(RENDERER, "RegisterPage", "RegisterPage.html"),
  path.join(RENDERER, "RequestsPage", "RequestsPage.html"),
  path.join(RENDERER, "HistoryPage", "HistoryPage.html"),
  path.join(RENDERER, "BillsPage", "BillsPage.html"),
  path.join(RENDERER, "PricesPage", "PricesPage.html"),
  path.join(RENDERER, "NotificationsPage", "NotificationsPage.html"),
  path.join(RENDERER, "SettingsPage", "SettingsPage.html"),
  path.join(RENDERER, "RequestPage", "RequestPage.html"),
];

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

const appCss = fs.readFileSync(APP_CSS, "utf8");

/** The linked stylesheets of a page, as absolute paths. */
function stylesheetsOf(file) {
  const html = fs.readFileSync(file, "utf8");
  return Array.from(
    html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/gi)
  ).map((match) => path.resolve(path.dirname(file), match[1]));
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m").exec(css);
  return match ? match[1] : "";
}

check("the shared stylesheet gives the shield a size", () => {
  const body = ruleBody(appCss, ".brand-mark svg");
  if (!body) throw new Error("app.css has no .brand-mark svg rule");
  if (!/\bwidth\s*:/.test(body) || !/\bheight\s*:/.test(body)) {
    throw new Error("the shield keeps the 300x150 default size");
  }
  if (!/\bfill\s*:/.test(body)) {
    throw new Error("the shield keeps the default black fill");
  }
});

check("the shared stylesheet lays out the header", () => {
  for (const selector of ["#PageHeader", ".header-bar", ".brand", ".header-actions"]) {
    if (!ruleBody(appCss, selector)) {
      throw new Error(`app.css has no ${selector} rule`);
    }
  }
});

check("the shared stylesheet styles the tab pills", () => {
  // The tabs are drawn by renderer/appShell.js on every page, so their look can
  // no more live in one page's stylesheet than the header's can.
  for (const selector of [".nav-pills", ".nav-btn", ".nav-btn.active"]) {
    if (!ruleBody(appCss, selector)) {
      throw new Error(`app.css has no ${selector} rule`);
    }
  }
});

for (const page of PAGES) {
  const relative = path.relative(ROOT, page).replace(/\\/g, "/");
  const html = fs.readFileSync(page, "utf8");
  // The login form has no header; the broker pages do.
  if (!/id="PageHeader"/.test(html)) continue;

  check(`${relative}: links the stylesheet that has the header`, () => {
    // Only the file name matters: the page may link it with any relative path.
    const names = stylesheetsOf(page).map((file) => path.basename(file));
    if (!names.includes("app.css")) throw new Error("app.css is not linked");
  });

  check(`${relative}: shows the shield, so the shared rules apply`, () => {
    if (!/class="brand-mark"/.test(html)) {
      throw new Error("the header has no brand mark - update this test");
    }
  });
}

check("RequestsPage.css keeps no private copy of the header", () => {
  const css = fs.readFileSync(
    path.join(RENDERER, "RequestsPage", "RequestsPage.css"),
    "utf8"
  );
  for (const selector of [
    "#PageHeader",
    ".header-bar",
    ".brand-mark svg",
    ".nav-pills",
    ".nav-btn",
  ]) {
    if (ruleBody(css, selector)) {
      throw new Error(`${selector} is defined twice - keep it in app.css only`);
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
