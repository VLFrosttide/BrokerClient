"use strict";

// Pure, DOM-free helpers for the search bar of the Requests tab.
//
// The bar behaves exactly like the one on the office client's email cards: the
// page joins the text of every card it currently shows (subject, message, the
// policy fields, the file names, the office's answer and who created it) and
// these helpers decide whether a card matches what the broker typed.
//
// The "Created by" field beside the search uses the same rules on the creator
// alone (requestAuthorName / requestMatchesAuthor / requestAuthors): a broker's
// requests belong to the broker, so the board lists the cards of every login of
// that broker and this is how one account's work is picked out.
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

/** The same, normalised for matching ("Ivan.P" -> "ivan.p"). */
function requestAuthor(request) {
  return requestsSearchNormalize(requestAuthorName(request));
}

/**
 * Whether a request belongs to the author the board is filtering on.
 *
 * The match is the search bar's rule - literal, case-insensitive, every word of
 * the input anywhere in the creator's name - applied to the creator alone.
 *
 * A request with NO recorded creator is never hidden by the filter: the card
 * cannot be attributed to anybody, so hiding it would lose it. (Rows written
 * before the server stored a creator are the only ones without one.)
 *
 * @param {Object} request
 * @param {*} author
 * @returns {boolean}
 */
function requestMatchesAuthor(request, author) {
  const tokens = requestsSearchTokens(author);
  if (tokens.length === 0) return true;
  const name = requestAuthor(request);
  if (!name) return true;
  return tokens.every((token) => name.includes(token));
}

/**
 * The distinct creators of a list of requests, alphabetically - what the author
 * filter offers as suggestions while the broker types.
 *
 * @param {Object[]} list
 * @returns {string[]}
 */
function requestAuthors(list) {
  const names = new Map();
  for (const request of Array.isArray(list) ? list : []) {
    const name = requestAuthorName(request);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!names.has(key)) names.set(key, name);
  }
  return Array.from(names.values()).sort((a, b) => a.localeCompare(b));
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
    fields.color,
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
