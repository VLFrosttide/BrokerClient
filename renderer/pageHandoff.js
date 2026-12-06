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
 * @param {number} id
 * @param {Object} [storage]
 * @returns {boolean} whether it was stored.
 */
function storeRequestPageTarget(id, storage) {
  const store = handoffStorage(storage);
  const requestId = Number(id);
  if (!store || !Number.isInteger(requestId) || requestId <= 0) return false;
  try {
    store.setItem(REQUEST_TARGET_KEY, JSON.stringify({ id: requestId }));
    return true;
  } catch {
    return false;
  }
}

/**
 * The request the page was opened for, or null. Cleared as it is read, so a
 * reload of the page cannot reopen a request the broker has left.
 *
 * @param {Object} [storage]
 * @returns {{id: number}|null}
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
    const id = Number(parsed && parsed.id);
    return Number.isInteger(id) && id > 0 ? { id } : null;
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
