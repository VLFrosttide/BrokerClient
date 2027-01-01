"use strict";

// The only external page the broker client is allowed to hand to the system
// browser: the hosted Stripe Checkout Session page. Everything the renderer
// sends goes through this check, so a bad (or tampered) answer from the API
// cannot open an arbitrary site, a file, or a local path with the user's
// default browser.
//
// Stripe's Checkout Session url looks like:
//   https://checkout.stripe.com/c/pay/cs_test_a1b2c3...
// (the session id is part of the path, not of the host).
//
// Kept in its own module so a plain Node test can import and exercise it
// without Electron.

export const CHECKOUT_HOST = "checkout.stripe.com";
export const CHECKOUT_PATH_PREFIX = "/c/pay/";

/**
 * The normalised URL when `value` is a hosted Stripe Checkout page, else null.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function safeCheckoutUrl(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 2048) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.hostname.toLowerCase() !== CHECKOUT_HOST) return null;
  if (url.port) return null;
  if (!url.pathname.startsWith(CHECKOUT_PATH_PREFIX)) return null;
  return url.toString();
}
