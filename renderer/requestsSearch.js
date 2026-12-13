"use strict";

// Pure, DOM-free helpers for the search bar of the Requests tab.
//
// The bar behaves exactly like the one on the office client's email cards: the
// page joins the text of every card it currently shows (subject, message, the
// policy fields, the file names, the office's answer and who created it) and
// these helpers decide whether a card matches what the broker typed.
//
// The board lists the cards of every login of the broker (a broker's requests
// belong to the broker, not to one account), so a card carries the account that
// SENT it: `requestAuthorName` is what the card prints beside its time ("by
// ivan.p") and it is part of the text the search looks at. Narrowing the list by
// author is the History tab's job (renderer/historyFilters.js), not a filter of
// this board.
//
// Kept in a separate <script> so the same code runs in the page and in the Node
// test harness (test/client/requestsSearch.test.cjs).
//
// Matching is literal and case-insensitive: every word of the input must occur
// somewhere in the card's text, in any order. A blank input matches everything.

function requestsSearchNormalize(value) {
  return String(value === undefined || value === null ? "" : value)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function requestsSearchTokens(query) {
  return Array.from(
    new Set(requestsSearchNormalize(query).split(" ").filter(Boolean))
  );
}

function requestsSearchMatches(haystack, query) {
  const tokens = requestsSearchTokens(query);
  if (tokens.length === 0) return true;
  const text = requestsSearchNormalize(haystack);
  return tokens.every((token) => text.includes(token));
}

/**
 * The account that CREATED a request, as the server stores it (from the session
 * of the broker who sent it - the client cannot name it), or "" when the row
 * carries no creator.
 *
 * @param {Object} request
 * @returns {string}
 */
function requestAuthorName(request) {
  const value = request ? request.createdBy : "";
  return String(value === undefined || value === null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every searchable text of one request: the composed subject, the broker's
 * message, the client/vehicle facts, the policy details it carries, the file
 * names, the newest answer and who created it.
 *
 * @param {Object} request  A request as the server returns it.
 * @returns {string}
 */
function requestSearchText(request) {
  if (!request) return "";
  const fields = request.fields || {};
  const parts = [
    request.subject,
    request.body,
    fields.clientName,
    fields.address,
    fields.chassisNumber,
    fields.carBrand,
    fields.carModel,
    fields.color,
    fields.country,
    fields.carNumber,
    fields.policyNumber,
    fields.blancNumber,
    fields.duration,
    fields.vehicleType,
    fields.startDate,
    fields.currency,
    request.lastMessage && request.lastMessage.text,
    request.handledByName,
    requestAuthorName(request),
  ];
  for (const document of request.documents || []) {
    if (document) parts.push(document.filename);
  }
  return parts
    .filter((part) => part !== undefined && part !== null && part !== "")
    .join("\n");
}

/**
 * Whether one request card matches the search input.
 *
 * @param {Object} request
 * @param {*} query
 * @returns {boolean}
 */
function requestMatchesSearch(request, query) {
  if (requestsSearchTokens(query).length === 0) return true;
  return requestsSearchMatches(requestSearchText(request), query);
}
