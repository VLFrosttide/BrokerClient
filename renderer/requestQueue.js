"use strict";

// The offline queue: requests that could not be sent because the connection was
// down.
//
// A request is only "sent" when the server answered. When the connection fails,
// the whole payload is kept here - with its ClientMessageId - so a broker on a
// dead link does not have to type anything again, and the server can never end
// up with two copies of the same request (it answers a repeated ClientMessageId
// with the request it already stored).
//
// The form page only ever ADDS to the queue; the list page delivers what is in
// it (flushQueuedRequests in RequestsPage.js), on load, when the network comes
// back and when the socket reconnects. Splitting it this way is why the queue
// lives in its own file: both pages need it.
//
// A correction of a rejected request is never queued: it targets an existing
// request and could arrive after its two hours have run out.

const REQUEST_QUEUE_KEY = "queuedRequests";
// Ten entries is far more than a broker can type offline, and each one can carry
// files, so the list is capped rather than left to fill the storage.
const REQUEST_QUEUE_LIMIT = 20;

function queueStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Every queued entry, oldest first. An unreadable store is an empty queue: the
 * broker is told by the caller that nothing was kept.
 *
 * @param {Object} [storage]
 * @returns {Array<{payload: Object, attempts: number, queuedAt: number}>}
 */
function readRequestQueue(storage) {
  const store = queueStorage(storage);
  if (!store) return [];
  try {
    const parsed = JSON.parse(store.getItem(REQUEST_QUEUE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Replace the queue with `list` (the newest entries win).
 *
 * @param {Array} list
 * @param {Object} [storage]
 * @returns {boolean} false when the storage refused it (full or blocked) - the
 *   caller must then tell the broker the request was NOT kept.
 */
function writeRequestQueue(list, storage) {
  const store = queueStorage(storage);
  if (!store) return false;
  try {
    store.setItem(
      REQUEST_QUEUE_KEY,
      JSON.stringify((Array.isArray(list) ? list : []).slice(-REQUEST_QUEUE_LIMIT))
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a failed call never reached the server. Such a request is worth
 * keeping: a refusal from the server (any status) is not.
 *
 * @param {*} err
 * @returns {boolean}
 */
function isNetworkError(err) {
  if (!err) return false;
  if (err.status) return false;
  return err instanceof TypeError || err.name === "AbortError";
}

/**
 * Keep one request for later delivery.
 *
 * @param {Object} payload  The full body of POST /client/requests.
 * @param {Object} [storage]
 * @returns {boolean} false when it could not be kept (storage full/blocked).
 */
function queueRequest(payload, storage) {
  if (!payload) return false;
  const queue = readRequestQueue(storage);
  queue.push({ payload, attempts: 0, queuedAt: Date.now() });
  return writeRequestQueue(queue, storage);
}
