"use strict";

// Money in the broker client is always euros.
//
// Every broker works in EUR only, so no screen asks for a currency and no column
// shows one: the amount is formatted once, here, and every page (history, bills,
// exports) uses the same call. Pure, so the Node tests can check it
// (test/client/money.test.cjs).

/**
 * "€1 234,50" in the broker's own language, or "" for "no amount".
 *
 * A null/empty value means "there is no figure here" (prices hidden, an unpaid
 * bill) and must not be printed as 0,00 - a zero is a number somebody could act
 * on.
 *
 * @param {*} value
 * @param {string} [lang]  "bg" | "en" | "tr"
 * @returns {string}
 */
function formatEuro(value, lang) {
  if (value === null || value === undefined || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  const locale = lang === "en" ? "en-GB" : lang === "tr" ? "tr-TR" : "bg-BG";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "EUR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    // No Intl data at all: still euros, still two decimals.
    return `€${amount.toFixed(2)}`;
  }
}

/**
 * A plain amount with two decimals and no symbol, for a cell that already sits
 * under a "€" heading or inside an export column.
 *
 * @param {*} value
 * @returns {string}
 */
function formatAmount(value) {
  if (value === null || value === undefined || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return amount.toFixed(2);
}
