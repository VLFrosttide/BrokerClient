"use strict";

// Node test for the registration rules (renderer/registration.js). Runs the REAL
// renderer file in a vm.
//
// Run with:  node test/client/registration.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "registration.js"),
    "utf8"
  ),
  CTX,
  { filename: "registration.js" }
);
const {
  registrationText,
  registrationUsername,
  registrationBrokerNameValid,
  validateRegistration,
  buildRegistrationPayload,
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
/** The keys of the errors, in order - what the form outlines. */
function errorKeys(form) {
  return validateRegistration(form).map((error) => error.key);
}

const VALID = {
  username: "ivan.office",
  password: "secret12",
  confirm: "secret12",
  email: "ivan@example.com",
  brokerName: "Евроинс Пловдив",
  showPrices: true,
  subBroker: false,
};

check("text is trimmed and collapsed", () => {
  eq(registrationText("  Евроинс   Пловдив "), "Евроинс Пловдив");
  eq(registrationText(null), "");
  eq(registrationText(undefined), "");
});

check("the username is only trimmed, never collapsed", () => {
  eq(registrationUsername("  ivan "), "ivan");
});

check("a complete form has no errors", () => {
  eq(validateRegistration(VALID), []);
});

check("every empty field is reported in reading order", () => {
  eq(errorKeys({}), ["username", "password", "email", "brokerName"]);
});

check("the username must be one word of a sane length", () => {
  eq(errorKeys({ ...VALID, username: "a" }), ["username"]);
  eq(errorKeys({ ...VALID, username: "two words" }), ["username"]);
  eq(errorKeys({ ...VALID, username: "x".repeat(46) }), ["username"]);
  eq(errorKeys({ ...VALID, username: "ok_name-1.2" }), []);
});

check("the password must be long enough and typed twice", () => {
  eq(errorKeys({ ...VALID, password: "", confirm: "" }), ["password"]);
  eq(errorKeys({ ...VALID, password: "12345", confirm: "12345" }), ["password"]);
  eq(errorKeys({ ...VALID, password: "secret12", confirm: "secret13" }), [
    "confirm",
  ]);
});

check("the email must look like an address", () => {
  eq(errorKeys({ ...VALID, email: "" }), ["email"]);
  eq(errorKeys({ ...VALID, email: "ivan@" }), ["email"]);
  eq(errorKeys({ ...VALID, email: "ivan@example" }), ["email"]);
  eq(errorKeys({ ...VALID, email: "ivan@example.com" }), []);
});

check("the broker name is required and bounded", () => {
  eq(errorKeys({ ...VALID, brokerName: "   " }), ["brokerName"]);
  eq(errorKeys({ ...VALID, brokerName: "x".repeat(101) }), ["brokerName"]);
  eq(errorKeys({ ...VALID, brokerName: "x".repeat(100) }), []);
  eq(registrationBrokerNameValid(" x "), false);
  eq(registrationBrokerNameValid("Брокер"), true);
});

check("each error carries the i18n key the form shows", () => {
  const errors = validateRegistration({});
  eq(
    errors.map((error) => error.messageKey),
    [
      "register.usernameRequired",
      "register.passwordRequired",
      "register.emailRequired",
      "register.brokerRequired",
    ]
  );
});

check("the payload is what POST /userreg expects", () => {
  eq(buildRegistrationPayload(VALID), {
    username: "ivan.office",
    password: "secret12",
    email: "ivan@example.com",
    brokerName: "Евроинс Пловдив",
    showPrices: true,
    subBroker: false,
    mainAccount: false,
  });
});

check("showing prices is the default, and the options travel as booleans", () => {
  const plain = buildRegistrationPayload({ ...VALID, showPrices: undefined });
  eq(plain.showPrices, true);

  const hidden = buildRegistrationPayload({ ...VALID, showPrices: false });
  eq(hidden.showPrices, false);

  const sub = buildRegistrationPayload({ ...VALID, subBroker: true });
  eq(sub.subBroker, true);
  // "Main account" is never requested by the client: an admin tags owner
  // accounts, so the registration always says no.
  eq(sub.mainAccount, false);
});

check("the confirmation never leaves the client", () => {
  const payload = buildRegistrationPayload({ ...VALID, confirm: "something-else" });
  eq(Object.prototype.hasOwnProperty.call(payload, "confirm"), false);
});

check("the payload is cleaned even when the form was not", () => {
  const payload = buildRegistrationPayload({
    username: "  spaced  ",
    password: "secret12",
    confirm: "secret12",
    email: "  ivan@example.com ",
    brokerName: "  Евроинс   Пловдив  ",
  });
  eq(payload.username, "spaced");
  eq(payload.email, "ivan@example.com");
  eq(payload.brokerName, "Евроинс Пловдив");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
