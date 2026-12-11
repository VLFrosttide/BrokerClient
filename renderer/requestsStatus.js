"use strict";

// Pure helpers that decide where a request card goes and how it is labelled.
//
// The card grid follows the office client's email cards:
//
//   * a request awaiting approval is LOW PRIORITY - dimmed, dashed edge, parked
//     under its own heading ("Awaiting approval") instead of the main grid;
//   * an answered request (approved / rejected / cancelled) sits in the main
//     grid, newest first;
//   * a REJECTED request whose correction window (two hours, see the last
//     section) has closed is parked in its own "Expired" block: it is no longer
//     work, but it must not vanish without a trace either.
//
// Unlike the office cards, a low-priority broker card is never hidden after a
// while: it is the broker's own open request, and hiding it would make the
// broker think it was lost.
//
// No DOM here, so the rules can be tested (test/client/requestsStatus.test.cjs).

const REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"];

function normalizeRequestStatus(value) {
  const status = String(value || "").toLowerCase();
  return REQUEST_STATUSES.includes(status) ? status : "pending";
}

/** "pending" (parked, low priority) or "decided" (main grid). */
function requestSection(status) {
  return normalizeRequestStatus(status) === "pending" ? "pending" : "decided";
}

/**
 * Whether a card is low priority. An awaiting request always is - that is what
 * the broker asked for: it must not push the answered cards out of sight.
 */
function isLowPriorityRequest(request) {
  return requestSection(request && request.status) === "pending";
}

/** i18n key for the status badge. */
function requestStatusKey(status) {
  return `requests.status.${normalizeRequestStatus(status)}`;
}

/**
 * The card's badge: the office's answer gets its OWN badge next to the status
 * (see requestCard in RequestsPage.js), so the status is never hidden.
 *
 * @returns {string} i18n key
 */
function requestOfficeBadgeKey(request) {
  const last = request && request.lastMessage;
  if (last && last.direction === "employee" && last.text) {
    return request.unreadForBroker
      ? "requests.unreadOfficeMessage"
      : "requests.messageFromOffice";
  }
  return "";
}

/**
 * Whether the OFFICE is working on the request right now.
 *
 * A pending request is leased to whoever is changing it (see the server's
 * db/brokerRequests.js): the office takes the lease when an employee opens the
 * request in the add-insurance form. Until that lease runs out the broker cannot
 * correct, withdraw or delete it - the employee's policy is being written from
 * exactly these details.
 *
 * @param {Object} request  A request as the server returns it.
 * @param {{now?: number}} [options]
 * @returns {boolean}
 */
function requestClaimedByOffice(request, options) {
  const opts = options || {};
  const side = String((request && request.claimedBy) || "")
    .trim()
    .toLowerCase();
  if (side !== "office") return false;
  const expiry = requestTimeOf(request && request.claimExpiresAt);
  // No usable lease stamp: nobody. Blocking a request for ever over a broken
  // payload would be worse than an occasional refusal from the server.
  if (!expiry) return false;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  return expiry > now;
}

/**
 * Whether the broker may open this request in the form and change it: it is
 * still awaiting approval and no employee has started on it.
 *
 * @param {Object} request
 * @param {{now?: number}} [options]
 * @returns {boolean}
 */
function requestIsEditable(request, options) {
  if (!request) return false;
  if (normalizeRequestStatus(request.status) !== "pending") return false;
  return !requestClaimedByOffice(request, options);
}


/**
 * Order one section:
 *   awaiting - the request that has waited longest comes first;
 *   decided  - the newest answer first.
 *
 * @param {Array} requests
 * @returns {Array} A new array (the input is not reordered).
 */
function sortRequestCards(requests) {
  const list = Array.isArray(requests) ? requests.slice() : [];
  const time = (request) => {
    const parsed = Date.parse(
      (request && (request.updatedAt || request.createdAt)) || ""
    );
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return list.sort((a, b) =>
    isLowPriorityRequest(a)
      ? time(a) - time(b)
      : time(b) - time(a)
  );
}

/**
 * Split the cards into the two blocks the page renders.
 *
 * @param {Array} requests
 * @returns {{pending: Array, decided: Array}}
 */
function groupRequestCards(requests) {
  const pending = [];
  const decided = [];
  for (const request of Array.isArray(requests) ? requests : []) {
    if (requestSection(request && request.status) === "pending") pending.push(request);
    else decided.push(request);
  }
  return { pending: sortRequestCards(pending), decided: sortRequestCards(decided) };
}

// ---------------------------------------------------------------------------
// Rejected requests: the two-hour correction window
//
// A rejection is not the end of a request: the broker corrects it and sends the
// SAME request again (the server puts it back in the office queue). That is only
// offered while the rejection is fresh - two hours after the last thing that
// happened on the card.
//
// The clock follows EVERY message, whichever side wrote it: the server bumps the
// request's UpdatedAt for both directions, so an answer from the office or a
// message from the broker makes an expired card LIVE again ("resurrects" it) and
// starts another two hours. That is why an expired card is never hidden: the
// reply box on it is the broker's way back.
//
// Once the window is over the request is STALE. Nobody may change it any more,
// and the server deletes it - with its files - in a daily sweep, so the page
// parks it under "Expired" until that happens.
// ---------------------------------------------------------------------------

const REQUEST_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

/** Epoch ms of one timestamp, or 0 when it is missing/unusable. */
function requestTimeOf(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const ms = Date.parse(String(value === undefined || value === null ? "" : value));
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * When something last happened on a request (epoch ms); 0 when it carries no
 * usable time at all. The newest of the candidates wins, so a payload missing
 * `updatedAt` is still measured by its newest message or decision.
 *
 * @param {Object} request  A request as the server returns it.
 * @returns {number}
 */
function requestActivityAt(request) {
  if (!request) return 0;
  const last = request.lastMessage;
  const candidates = [
    request.updatedAt,
    last ? last.at : null,
    request.statusChangedAt,
    request.createdAt,
  ];
  let newest = 0;
  for (const value of candidates) {
    const ms = requestTimeOf(value);
    if (ms > newest) newest = ms;
  }
  return newest;
}

/**
 * When the broker may no longer correct the request (epoch ms); 0 when the
 * request carries no usable time (and is therefore never expired by this page).
 *
 * @param {Object} request
 * @returns {number}
 */
function requestResubmitDeadline(request) {
  const activity = requestActivityAt(request);
  return activity ? activity + REQUEST_STALE_AFTER_MS : 0;
}

/**
 * Whether a rejected request has expired: nothing at all has happened on it for
 * two hours.
 *
 * Only a rejected request can expire - an approved one is finished, a pending
 * one still waits for the office and a cancelled one is the broker's history. A
 * request without any usable timestamp is never expired: losing the ability to
 * correct it over a broken payload would be worse than keeping it.
 *
 * @param {Object} request
 * @param {{now?: number}} [options]
 * @returns {boolean}
 */
function isStaleRequest(request, options) {
  const opts = options || {};
  if (!request) return false;
  if (normalizeRequestStatus(request.status) !== "rejected") return false;
  const activity = requestActivityAt(request);
  if (!activity) return false;
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  return now - activity > REQUEST_STALE_AFTER_MS;
}

/**
 * Whether the card may open the correction form: the request is rejected and its
 * two hours have not run out.
 *
 * @param {Object} request
 * @param {{now?: number}} [options]
 * @returns {boolean}
 */
function canResubmitRequest(request, options) {
  if (!request) return false;
  if (normalizeRequestStatus(request.status) !== "rejected") return false;
  return !isStaleRequest(request, options);
}

/**
 * Split the cards into the ones that are still live and the expired rejections,
 * which the page parks in their own block.
 *
 * @param {Array} requests
 * @param {{now?: number}} [options]
 * @returns {{live: Array, stale: Array}}
 */
function splitStaleRequests(requests, options) {
  const live = [];
  const stale = [];
  for (const request of Array.isArray(requests) ? requests : []) {
    if (isStaleRequest(request, options)) stale.push(request);
    else live.push(request);
  }
  return { live, stale };
}

// ---------------------------------------------------------------------------
// Finished requests
//
// An approved request is FINISHED when the broker is done with it: every file
// the office sent has been printed (or the broker pressed the card's X). It
// stays on the Finished tab for 24 hours; after that the LIST stops sending it,
// but the History tab can still open it and re-print its files, because only an
// ARCHIVED request has left the database.
// ---------------------------------------------------------------------------

const REQUEST_FINISHED_VISIBLE_MS = 24 * 60 * 60 * 1000;

/** Whether the broker is done with this request. */
function requestIsFinished(request) {
  return Boolean(request && request.finishedAt);
}

/** When it was finished (epoch ms), or 0 when it carries no usable stamp. */
function requestFinishedAt(request) {
  return requestTimeOf(request && request.finishedAt);
}

/**
 * The requests one board tab shows.
 *
 * "finished" is only the requests finished within the 24-hour window (the server
 * applies the same rule; doing it here as well keeps a stale payload from
 * outliving its window between refreshes). "ongoing" is everything else.
 *
 * @param {Array} requests
 * @param {string} view  "ongoing" | "finished"
 * @param {{now?: number}} [options]
 * @returns {Array}
 */
function visibleRequests(requests, view, options) {
  const opts = options || {};
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const list = Array.isArray(requests) ? requests : [];
  if (String(view || "ongoing").toLowerCase() === "finished") {
    return list.filter((request) => {
      if (!requestIsFinished(request)) return false;
      const at = requestFinishedAt(request);
      return !at || now - at <= REQUEST_FINISHED_VISIBLE_MS;
    });
  }
  return list.filter((request) => !requestIsFinished(request));
}

/** The finished cards, newest finish first. */
function sortFinishedRequests(requests) {
  return (Array.isArray(requests) ? requests.slice() : []).sort((a, b) => {
    const diff = requestFinishedAt(b) - requestFinishedAt(a);
    if (diff !== 0) return diff;
    return Number(b && b.id) - Number(a && a.id);
  });
}
