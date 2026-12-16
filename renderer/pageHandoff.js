"use strict";

// Hand-offs between the two pages of the broker client.
//
// The window loads ONE page at a time, and src/main.js only ever loads a page
// from its allow-list - no query string, no fragment - so a page cannot be told
// which request to open through its address. The office client solves this the
// same way: the page that leaves stores what it knows in localStorage and
// navigates away, and the page that arrives takes it once and clears it.
//
// Two things travel:
//
//   * the request the request page has to open - ONLY its id: the page re-reads
//     the request from the server, which is the source of truth, and decides
//     what may still be done with it;
//   * a toast for the page that is about to appear ("request sent", "expired",
//     ...). The key is stored, not the text, so it is translated in the language
//     of the moment.
//
// Pure helpers with an injectable storage, so they are tested
// (test/client/pageHandoff.test.cjs).

const REQUEST_TARGET_KEY = "requestPageTarget";
const FLASH_TOAST_KEY = "flashToast";

/** The localStorage of the running page, or null when it cannot be used. */
function handoffStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Remember which request the request page must open.
 *
 * The optional `origin` says which page it was opened from ("requests" or
 * "history"), so the request page's Back button returns there. It is absent for
 * the board, which is the default.
 *
 * @param {number} id
 * @param {{origin?: string}|Object} [options]  A storage object is accepted as
 *   the second argument for the old call shape.
 * @param {Object} [storage]
 * @returns {boolean} whether it was stored.
 */
function storeRequestPageTarget(id, options, storage) {
  let opts = options;
  let store = storage;
  // storeRequestPageTarget(id, storage) was the old signature.
  if (options && typeof options.setItem === "function") {
    store = options;
    opts = {};
  }
  const target = handoffStorage(store);
  const requestId = Number(id);
  if (!target || !Number.isInteger(requestId) || requestId <= 0) return false;
  const payload = { id: requestId };
  const origin = opts && typeof opts.origin === "string" ? opts.origin.trim() : "";
  if (origin) payload.origin = origin;
  try {
    target.setItem(REQUEST_TARGET_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Remember which POLICY the request page must open (an email policy of the
 * History tab, which has no stored client request id).
 *
 * The policy is named by its blanc number; the request page re-reads it from
 * the session-scoped server, exactly as it re-reads a request by id.
 *
 * @param {string|number} blancNumber
 * @param {{origin?: string}|Object} [options]
 * @param {Object} [storage]
 * @returns {boolean} whether it was stored.
 */
function storePolicyPageTarget(blancNumber, options, storage) {
  let opts = options;
  let store = storage;
  if (options && typeof options.setItem === "function") {
    store = options;
    opts = {};
  }
  const target = handoffStorage(store);
  const blanc =
    blancNumber === undefined || blancNumber === null
      ? ""
      : String(blancNumber).trim().slice(0, 45);
  if (!target || !blanc) return false;
  const payload = { policy: blanc };
  const origin = opts && typeof opts.origin === "string" ? opts.origin.trim() : "";
  if (origin) payload.origin = origin;
  try {
    target.setItem(REQUEST_TARGET_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * The request (or email policy) the page was opened for, or null. Cleared as it
 * is read, so a reload of the page cannot reopen it.
 *
 * @param {Object} [storage]
 * @returns {{id: number, origin?: string}|{policy: string, origin?: string}|null}
 */
function takeRequestPageTarget(storage) {
  const store = handoffStorage(storage);
  if (!store) return null;
  let raw = null;
  try {
    raw = store.getItem(REQUEST_TARGET_KEY);
    store.removeItem(REQUEST_TARGET_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const origin =
      parsed && typeof parsed.origin === "string" ? parsed.origin.trim() : "";
    const id = Number(parsed && parsed.id);
    if (Number.isInteger(id) && id > 0) {
      return origin ? { id, origin } : { id };
    }
    const policy =
      parsed && typeof parsed.policy === "string" ? parsed.policy.trim() : "";
    if (policy) return origin ? { policy, origin } : { policy };
    return null;
  } catch {
    return null;
  }
}

/** Forget an old target, so "new request" can never reopen an old one. */
function clearRequestPageTarget(storage) {
  const store = handoffStorage(storage);
  if (!store) return;
  try {
    store.removeItem(REQUEST_TARGET_KEY);
  } catch {
    // nothing to clear
  }
}

/**
 * Leave a toast for the page that is about to be loaded.
 *
 * @param {string} key  i18n key, e.g. "requests.form.sent".
 * @param {string} [type]  "success" | "error" | "".
 * @param {Object} [storage]
 * @returns {boolean} whether it was stored.
 */
function storeFlashToast(key, type, storage) {
  const store = handoffStorage(storage);
  if (!store || !key) return false;
  try {
    store.setItem(
      FLASH_TOAST_KEY,
      JSON.stringify({ key: String(key), type: type || "" })
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The toast the previous page left, or null. Cleared as it is read.
 *
 * @param {Object} [storage]
 * @returns {{key: string, type: string}|null}
 */
function takeFlashToast(storage) {
  const store = handoffStorage(storage);
  if (!store) return null;
  let raw = null;
  try {
    raw = store.getItem(FLASH_TOAST_KEY);
    store.removeItem(FLASH_TOAST_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.key) return null;
    return { key: String(parsed.key), type: String(parsed.type || "") };
  } catch {
    return null;
  }
}
