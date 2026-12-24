"use strict";

// Node test for the account password on the broker's Settings tab
// (renderer/SettingsPage/SettingsPage.js).
//
// What is pinned down here:
//
//   - the page draws an Account card with TWO ways to change the password: the
//     self-service change (POST /account/password, current + new) and a request
//     the office approves (POST /account/password-request, new only);
//   - the request's state comes from GET /account (passwordRequest) and is
//     shown while it waits or after the office rejected it;
//   - short or mismatched passwords are refused before anything is sent;
//   - every string exists in all three languages.
//
// Run with:  node test/client/passwordSettings.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/SettingsPage/SettingsPage.js");
const PAGE_CSS = read("renderer/SettingsPage/SettingsPage.css");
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

function dictionary(lang) {
  const start = COMMON.indexOf(`  ${lang}: {`);
  ok(start >= 0, `the ${lang} dictionary is missing`);
  const end = COMMON.indexOf("\n  },", start);
  return COMMON.slice(start, end);
}

check("the page loads the account and draws the Account card", () => {
  ok(/void loadAccount\(\);/.test(PAGE_JS), "the account is not loaded at start");
  const load = functionBody(PAGE_JS, "loadAccount");
  ok(load.includes('api("/account")'), "reads GET /account");
  const section = functionBody(PAGE_JS, "accountSection");
  ok(section.includes("settings.accountTitle"), "the card has its own title");
  ok(
    /Content\.appendChild\(accountSection\(\)\)/.test(PAGE_JS),
    "the card is drawn"
  );
});

check("self-service change sends the current and the new password", () => {
  const change = functionBody(PAGE_JS, "changeOwnPassword");
  ok(
    change.includes('api("/account/password"'),
    "posts to the self-service endpoint"
  );
  ok(change.includes("currentPassword"), "asks for the current password");
  ok(change.includes("JSON.stringify({ currentPassword, newPassword })"), "sends both");
  ok(change.includes("newPassword.length < 6"), "refuses a short password");
  ok(change.includes('t("settings.passwordMismatch")'), "refuses a mismatch");
  ok(/method: "POST"/.test(change), "uses POST");
});

check("a request goes to the office and shows its state", () => {
  const request = functionBody(PAGE_JS, "requestPasswordChange");
  ok(
    request.includes('api("/account/password-request"'),
    "posts to the request endpoint"
  );
  ok(
    request.includes("JSON.stringify({ newPassword })"),
    "sends only the new password"
  );
  ok(request.includes("await loadAccount()"), "reads the request state back");

  const section = functionBody(PAGE_JS, "accountSection");
  ok(section.includes("passwordRequest"), "reads the request state");
  ok(section.includes('request.status === "pending"'), "says when it waits");
  ok(
    section.includes('request.status === "rejected"'),
    "says when it was rejected"
  );
  ok(/requestSubmit\.disabled/.test(section), "the button can be disabled");
});

check("the account card has styles of its own", () => {
  ok(PAGE_CSS.includes(".settings-password-form"), "the forms are styled");
  ok(PAGE_CSS.includes(".settings-password-row"), "the rows are styled");
});

check("every string the card asks for exists in every language", () => {
  const keys = [
    "settings.accountTitle",
    "settings.accountHint",
    "settings.changePasswordTitle",
    "settings.currentPassword",
    "settings.newPassword",
    "settings.confirmPassword",
    "settings.changePasswordSubmit",
    "settings.passwordRequired",
    "settings.passwordTooShort",
    "settings.passwordMismatch",
    "settings.passwordChanged",
    "settings.passwordRequestTitle",
    "settings.passwordRequestHint",
    "settings.passwordRequestSubmit",
    "settings.passwordRequested",
    "settings.passwordRequestStatus",
    "settings.passwordRequestPending",
    "settings.passwordRequestRejected",
    "settings.accountLoadFailed",
  ];
  for (const lang of ["en", "bg", "tr"]) {
    const dict = dictionary(lang);
    for (const key of keys) {
      const pattern = new RegExp(`"${key.replace(/\./g, "\\.")}":`);
      ok(pattern.test(dict), `${key} is missing from ${lang}`);
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
