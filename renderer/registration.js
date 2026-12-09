"use strict";

// The rules of the registration form (renderer/RegisterPage).
//
// Pure and DOM-free, like requestsSearch.js and requestFields.js, so the page and
// the Node test run exactly the same code (test/client/registration.test.cjs).
//
// A broker account is registered with a username, a password, an email, and the
// name of the broker it works for - typed by hand on purpose: the list of brokers
// we work with is a business secret, so the client never downloads it and never
// suggests a name.
//
// The two options are explained in the form itself, because they decide what the
// account can do afterwards:
//
//   * showPrices  - off means the account sees no prices at all in the client: no
//                   price list, no price columns, and no bills/balance tab;
//   * subBroker   - the account works under another broker, which then sets up the
//                   price list it works with.
//
// Nothing here talks to the server: validateRegistration() reports what is wrong,
// buildRegistrationPayload() says what is sent, and POST /userreg decides whether
// the account may be created.

const REGISTRATION_USERNAME_MIN = 2;
const REGISTRATION_USERNAME_MAX = 45;
const REGISTRATION_PASSWORD_MIN = 6;
const REGISTRATION_BROKER_MIN = 2;
const REGISTRATION_BROKER_MAX = 100;
const REGISTRATION_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGISTRATION_USERNAME_PATTERN = /^\S+$/;

/** A trimmed, space-collapsed string of a form value. */
function registrationText(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
}

/** The username without any spacing - what the server stores. */
function registrationUsername(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

/** Whether the broker name is long enough to be worth sending. */
function registrationBrokerNameValid(value) {
  const name = registrationText(value);
  return (
    name.length >= REGISTRATION_BROKER_MIN && name.length <= REGISTRATION_BROKER_MAX
  );
}

/**
 * What is still wrong with the form, in reading order.
 *
 * Each entry carries the field it belongs to (so the page can outline it) and the
 * i18n key that explains it; `values` fills placeholders such as {n}.
 *
 * @param {Object} form
 * @returns {Array<{key: string, messageKey: string, values?: Object}>}
 */
function validateRegistration(form) {
  const values = form || {};
  const errors = [];
  const username = registrationUsername(values.username);
  const password = String(values.password ?? "");
  const confirm = String(values.confirm ?? "");
  const email = registrationText(values.email);

  if (!username) {
    errors.push({ key: "username", messageKey: "register.usernameRequired" });
  } else if (
    username.length < REGISTRATION_USERNAME_MIN ||
    username.length > REGISTRATION_USERNAME_MAX ||
    !REGISTRATION_USERNAME_PATTERN.test(username)
  ) {
    errors.push({
      key: "username",
      messageKey: "register.usernameInvalid",
      values: { max: REGISTRATION_USERNAME_MAX },
    });
  }

  if (!password) {
    errors.push({ key: "password", messageKey: "register.passwordRequired" });
  } else if (password.length < REGISTRATION_PASSWORD_MIN) {
    errors.push({
      key: "password",
      messageKey: "register.passwordTooShort",
      values: { n: REGISTRATION_PASSWORD_MIN },
    });
  }

  // The confirmation never travels to the server: it only catches a typo before
  // an account is created with a password nobody knows.
  if (password && confirm !== password) {
    errors.push({ key: "confirm", messageKey: "register.passwordMismatch" });
  }

  if (!email) {
    errors.push({ key: "email", messageKey: "register.emailRequired" });
  } else if (!REGISTRATION_EMAIL_PATTERN.test(email)) {
    errors.push({ key: "email", messageKey: "register.emailInvalid" });
  }

  if (!registrationText(values.brokerName)) {
    errors.push({ key: "brokerName", messageKey: "register.brokerRequired" });
  } else if (!registrationBrokerNameValid(values.brokerName)) {
    errors.push({
      key: "brokerName",
      messageKey: "register.brokerTooLong",
      values: { max: REGISTRATION_BROKER_MAX },
    });
  }

  return errors;
}

/**
 * The body of POST /userreg.
 *
 * showPrices is sent as the tick box stands (it is ticked by default); the two
 * other options are plain booleans so the server never has to guess.
 *
 * @param {Object} form
 * @returns {{username: string, password: string, email: string,
 *   brokerName: string, showPrices: boolean, subBroker: boolean,
 *   mainAccount: boolean}}
 */
function buildRegistrationPayload(form) {
  const values = form || {};
  return {
    username: registrationUsername(values.username),
    password: String(values.password ?? ""),
    email: registrationText(values.email),
    brokerName: registrationText(values.brokerName),
    showPrices: values.showPrices !== false,
    subBroker: values.subBroker === true,
    mainAccount: values.mainAccount === true,
  };
}
