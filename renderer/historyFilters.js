"use strict";

// Pure helpers for the History tab (renderer/HistoryPage).
//
// The history is the broker's OWN policies. The broker is never part of the
// query: the server reads it from the session (GET /client/insurances), so these
// helpers only ever build filters - there is no parameter through which a broker
// could ask for another broker's history. Keep it that way: nothing here may
// learn a broker id.
//
// The AUTHOR filter is part of the query, because only the server can answer it:
// a policy's author is who REQUESTED it (broker_requests.CreatedBy, linked to the
// policy by the blanc number the office stores), and that row is on the server.
// The response also carries `authors` - the logins of THIS broker that ordered a
// policy - which is what the field offers as suggestions; the list is read with
// the session's broker id, so another broker's accounts can never appear in it.

const HISTORY_PAGE_LIMIT = 500;

// The payment types an office policy can carry. A broker's own sales are
// "Broker"; the other two exist on policies the office wrote for the broker.
const HISTORY_PAYMENT_TYPES = ["Cash", "Card", "Broker"];

// What a policy answers, as the table prints it (see historyRowSource).
const HISTORY_SOURCES = ["client", "email"];

const HISTORY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// The columns the table can be sorted by.
const HISTORY_SORT_KEYS = [
  "CreationDate",
  "PolicyNumber",
  "BlancNumber",
  "CarNumber",
  "FromClientRequest",
  "Price",
  "PaymentType",
  "Annulled",
];

function historyText(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether a value is a Date, even one created in another realm.
 *
 * `instanceof Date` is false for a Date built by another script context (the
 * tests load this file in a vm and pass their own Date), which used to make
 * `defaultHistoryRange` ignore the day it was given and answer with the real
 * today - so the range could not be tested at all on any other day.
 */
function isDateValue(value) {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/** "2026-12-08" of a date's local calendar day. */
function historyDay(date) {
  const d = isDateValue(date) ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The range the tab opens with: this month so far. A broker looks at the current
 * month far more often than at any other period, and an empty range would load
 * the whole history.
 *
 * @param {Date} [now]
 * @returns {{dateFrom: string, dateTo: string}}
 */
function defaultHistoryRange(now) {
  const today = isDateValue(now) ? now : new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  return { dateFrom: historyDay(first), dateTo: historyDay(today) };
}

/**
 * What is wrong with the filters, in reading order. Each error carries the field
 * it belongs to and the i18n key that explains it.
 *
 * @param {Object} filters
 * @returns {Array<{key: string, messageKey: string}>}
 */
function validateHistoryFilters(filters) {
  const values = filters || {};
  const errors = [];
  const date = historyText(values.date);
  const dateFrom = historyText(values.dateFrom);
  const dateTo = historyText(values.dateTo);

  for (const [key, value] of [
    ["date", date],
    ["dateFrom", dateFrom],
    ["dateTo", dateTo],
  ]) {
    if (value && !HISTORY_DATE_PATTERN.test(value)) {
      errors.push({ key, messageKey: "history.invalidDate" });
    }
  }
  if (
    HISTORY_DATE_PATTERN.test(dateFrom) &&
    HISTORY_DATE_PATTERN.test(dateTo) &&
    dateTo < dateFrom
  ) {
    errors.push({ key: "dateTo", messageKey: "history.rangeReversed" });
  }
  return errors;
}

/**
 * The query string of GET /client/insurances - the filters only.
 *
 * There is deliberately no broker in here: the endpoint scopes by the session,
 * so a broker cannot name another broker's history even by hand.
 *
 * @param {Object} filters
 * @param {{limit?: number}} [options]
 * @returns {string} "" or "?a=b&c=d"
 */
function buildHistoryQuery(filters, options) {
  const values = filters || {};
  const parts = [];
  const add = (name, value) => {
    const text = historyText(value);
    if (text) parts.push(`${name}=${encodeURIComponent(text)}`);
  };

  // A single day wins over a range: that is what "date" has always meant on the
  // office screen.
  add("date", values.date);
  if (!historyText(values.date)) {
    add("dateFrom", values.dateFrom);
    add("dateTo", values.dateTo);
  }
  add("author", values.author);
  add("policyNumber", values.policyNumber);
  add("blancNumber", values.blancNumber);
  add("carNumber", values.carNumber);
  add("payment", values.payment);
  if (values.annulled === true) parts.push("annulled=1");

  const limit = Number(options && options.limit);
  parts.push(
    `limit=${
      Number.isFinite(limit) && limit > 0 ? Math.round(limit) : HISTORY_PAGE_LIMIT
    }`
  );

  return `?${parts.join("&")}`;
}

/**
 * What a policy answers: "client" when it is the policy of a request this broker
 * sent from the client, "email" for a policy the office wrote without one (an
 * enquiry that came in by email), and "" when the server did not say - an older
 * server sends no flag at all, and a cell that cannot know keeps its dash instead
 * of guessing.
 *
 * The answer is the server's: GET /client/insurances flags every row with
 * `FromClientRequest`, read with the session's broker, because only the server can
 * join a policy to the request it answers (the blanc number the office stores on
 * the request is the link).
 *
 * @param {Object} row  A policy as the server returns it.
 * @returns {"client"|"email"|""}
 */
function historyRowSource(row) {
  const flag = row ? row.FromClientRequest : undefined;
  if (flag === undefined || flag === null || flag === "") return "";
  return Number(flag) === 1 ? "client" : "email";
}

/** The i18n key of a policy's source ("client" -> "history.source.client"). */
function historySourceKey(value) {
  const text = historyText(value).toLowerCase();
  return `history.source.${HISTORY_SOURCES.includes(text) ? text : "email"}`;
}

/** The i18n key of a payment type ("Cash" -> "history.payment.Cash"). */
function historyPaymentKey(payment) {
  const value = historyText(payment);
  const known = HISTORY_PAYMENT_TYPES.find(
    (type) => type.toLowerCase() === value.toLowerCase()
  );
  return `history.payment.${known || "other"}`;
}

/** A policy's own date for sorting: when it was written. */
function historyRowTime(row) {
  const time = row ? new Date(row.CreationDate).getTime() : NaN;
  return Number.isFinite(time) ? time : 0;
}

function compareHistoryValues(a, b) {
  const left = a === undefined || a === null ? "" : a;
  const right = b === undefined || b === null ? "" : b;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const bothNumbers =
    left !== "" &&
    right !== "" &&
    Number.isFinite(leftNumber) &&
    Number.isFinite(rightNumber);
  if (bothNumbers) return leftNumber - rightNumber;
  const l = String(left).toLowerCase();
  const r = String(right).toLowerCase();
  if (l === r) return 0;
  return l < r ? -1 : 1;
}

/**
 * The rows in the order the clicked column asks for, without touching the input.
 *
 * @param {Object[]} rows
 * @param {{key?: string, dir?: "asc"|"desc"}} [sort]
 * @returns {Object[]}
 */
function sortHistoryRows(rows, sort) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const key =
    sort && HISTORY_SORT_KEYS.includes(sort.key) ? sort.key : "CreationDate";
  const dir = sort && sort.dir === "asc" ? 1 : -1;
  list.sort((a, b) => {
    if (key === "CreationDate") {
      const diff = historyRowTime(a) - historyRowTime(b);
      // The newest policy of the same day (a later blanc) still comes first.
      if (diff !== 0) return diff * dir;
      return compareHistoryValues(a && a.BlancNumber, b && b.BlancNumber) * dir;
    }
    return compareHistoryValues(a && a[key], b && b[key]) * dir;
  });
  return list;
}

/** Whether a row is an annulled policy (it stays in the list, marked). */
function historyRowAnnulled(row) {
  return Number(row && row.Annulled) === 1;
}

/** Whether the policy's annulment still waits for the admin's decision. */
function historyRowAnnulPending(row) {
  return !historyRowAnnulled(row) && Number(row && row.AnnulPending) === 1;
}

/**
 * Whether the broker may still ask for this policy to be annulled: it is live,
 * not already annulled, nothing is waiting, and it carries the blanc number the
 * request is made by.
 */
function historyRowAnnullable(row) {
  return (
    !historyRowAnnulled(row) &&
    !historyRowAnnulPending(row) &&
    historyText(row && row.BlancNumber) !== ""
  );
}

// ---------------------------------------------------------------------------
// The author filter
//
// A policy belongs to whoever REQUESTED it: the login of this broker that sent
// the request the policy answers (broker_requests.CreatedBy, linked by the blanc
// number the office stores on the request). The server does the matching
// (GET /client/insurances?author=) and sends back the accounts that may be
// offered as suggestions, so this file only tidies that list for the field.
// ---------------------------------------------------------------------------

/**
 * The author suggestions the server sent, cleaned: trimmed, without blanks and
 * duplicates, in a stable alphabetical order.
 *
 * The list comes from `GET /client/insurances` and is read with the session's
 * broker id, so it only ever holds accounts of THIS broker - the client has no
 * way (and no reason) to ask for anybody else's.
 *
 * @param {string[]} values  The response's `authors`.
 * @returns {string[]}
 */
function historyAuthorSuggestions(values) {
  const names = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const name = historyText(value);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!names.has(key)) names.set(key, name);
  }
  return Array.from(names.values()).sort((a, b) => a.localeCompare(b));
}


