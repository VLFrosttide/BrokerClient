"use strict";

// The broker client enforces its Content-Security-Policy with a <meta> tag in
// each page (a file:// window gets no headers). The API origin in that tag is
// duplicated from src/config.js on purpose - HTML cannot read a module - so this
// test is what keeps the two in step: change API_DOMAIN and it fails until every
// page's policy is updated too.
//
// Run with:  node test/client/csp.test.cjs

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const PAGES = [
  path.join(ROOT, "renderer", "LoginPage", "index.html"),
  path.join(ROOT, "renderer", "RegisterPage", "RegisterPage.html"),
  path.join(ROOT, "renderer", "RequestsPage", "RequestsPage.html"),
  path.join(ROOT, "renderer", "HistoryPage", "HistoryPage.html"),
  path.join(ROOT, "renderer", "BillsPage", "BillsPage.html"),
  path.join(ROOT, "renderer", "PricesPage", "PricesPage.html"),
  path.join(ROOT, "renderer", "NotificationsPage", "NotificationsPage.html"),
  path.join(ROOT, "renderer", "SettingsPage", "SettingsPage.html"),
  path.join(ROOT, "renderer", "RequestPage", "RequestPage.html"),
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

const configSource = fs.readFileSync(path.join(ROOT, "src", "config.js"), "utf8");
const domainMatch = /API_DOMAIN\s*=\s*"([^"]+)"/.exec(configSource);
const domain = domainMatch ? domainMatch[1] : "";

function policyOf(file) {
  const html = fs.readFileSync(file, "utf8");
  const match =
    /http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]+)"/i.exec(html);
  return match ? match[1] : "";
}

check("the API domain is declared once in config.js", () => {
  if (!domain) throw new Error("API_DOMAIN not found in src/config.js");
  if (!/^[a-z0-9.-]+$/i.test(domain)) throw new Error(`odd domain: ${domain}`);
});

check("the allow-listed pages are exactly the pages with a policy", () => {
  const allowed = /ALLOWED_PAGES\s*=\s*\[([\s\S]*?)\]/.exec(configSource);
  const listed = allowed
    ? Array.from(allowed[1].matchAll(/"([^"]+)"/g)).map((m) => m[1].replace(/\\/g, "/"))
    : [];
  const pages = PAGES.map((file) =>
    path.relative(ROOT, file).replace(/\\/g, "/")
  ).sort();
  if (JSON.stringify(listed.sort()) !== JSON.stringify(pages)) {
    throw new Error(
      `ALLOWED_PAGES (${listed.join(", ")}) does not match the pages on disk (${pages.join(", ")})`
    );
  }
});

for (const page of PAGES) {
  const relative = path.relative(ROOT, page).replace(/\\/g, "/");

  check(`${relative}: has a Content-Security-Policy`, () => {
    if (!policyOf(page)) throw new Error("no meta CSP");
  });

  check(`${relative}: allows the API origin`, () => {
    const policy = policyOf(page);
    if (!policy.includes(`https://${domain}`)) {
      throw new Error(`https://${domain} is missing from connect-src`);
    }
    if (!policy.includes(`wss://${domain}`)) {
      throw new Error(`wss://${domain} is missing from connect-src`);
    }
  });

  check(`${relative}: refuses inline and remote scripts`, () => {
    const policy = policyOf(page);
    if (!/script-src 'self'/.test(policy)) throw new Error("script-src is not 'self'");
    if (/unsafe-inline|unsafe-eval/.test(policy)) {
      throw new Error("the policy allows inline/eval scripts");
    }
    if (!/default-src 'self'/.test(policy)) throw new Error("default-src is not 'self'");
  });
}

check("the two policies are identical", () => {
  const [first, second] = PAGES.map(policyOf);
  if (first !== second) throw new Error("the pages disagree about the policy");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
