"use strict";

// Node test for the window's title (src/main.js).
//
// The title bar is the one place that always says what is running and which build
// - "Broker Client v1.0.1" - from the login form to the last tab, and that is what
// a broker reads when they call the office about a problem. The pages set their own
// document.title, so the window has to IGNORE those updates: without that handler
// the title becomes "Requests - Broker" and the version disappears.
//
// Run with:  node test/client/windowTitle.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const MAIN = fs.readFileSync(path.join(ROOT, "src", "main.js"), "utf8");
const CONFIG = fs.readFileSync(path.join(ROOT, "src", "config.js"), "utf8");
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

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

check("the release number is read from package.json", () => {
  ok(/package\.json/.test(MAIN), "main.js does not read the release from package.json");
  ok(/\.version/.test(MAIN), "the version is not taken from it");
  ok(/^\d+\.\d+\.\d+/.test(String(PKG.version)), `odd package.json version: ${PKG.version}`);
});

check("the title is the program and the version it runs", () => {
  ok(
    /const APP_TITLE = `Broker Client v\$\{APP_VERSION/.test(MAIN),
    "APP_TITLE is not \"Broker Client v<version>\""
  );
  ok(/title: APP_TITLE/.test(MAIN), "the window is created with a different title");
  ok(!/title: "Broker"/.test(MAIN), "the window still carries the bare \"Broker\" title");
});

check("a page cannot rename the window", () => {
  ok(
    /win\.on\(\s*"page-title-updated"[\s\S]{0,80}?preventDefault\(\)/.test(MAIN),
    "document.title is allowed to replace the window title - the version would vanish"
  );
});

check("the title is not built from the API host either", () => {
  // The name of the server is src/config.js's business; the title says what runs.
  ok(!/APP_TITLE[^\n]*API\./.test(MAIN), "the title is assembled from the API config");
  ok(/API_DOMAIN/.test(CONFIG), "src/config.js no longer names the host");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
