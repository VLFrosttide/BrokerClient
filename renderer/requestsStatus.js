"use strict";

// Pure helpers that decide where a request card goes and how it is labelled.
//
// The card grid follows the office client's email cards:
//
//   * a request awaiting approval is LOW PRIORITY - dimmed, dashed edge, parked
//     under its own heading ("Awaiting approval") instead of the main grid;
//   * an answered request (approved / rejected / cancelled) sits in the main
//     grid, newest first.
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
