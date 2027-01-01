"use strict";

// ---------------------------------------------------------------------------
// API host - the ONLY place in the broker client that names the server.
//
// Everything else derives from this file: the Content-Security-Policy, the
// renderer's API_BASE / WS_URL (main.js -> renderer/preload.js) and the server
// diagnostics behind the login form. When the API moves, change API_DOMAIN
// here and rebuild.
// ---------------------------------------------------------------------------

export const API_DOMAIN = "bulsig.online";

export const API_BASE = `https://${API_DOMAIN}`;
export const WS_URL = `wss://${API_DOMAIN}/ws`;

// Local renderer dev server (an API started by hand on this machine).
export const DEV_ORIGINS = ["http://127.0.0.1:5501", "http://localhost:5501"];

// connect-src: the API origin, its WebSocket origin and the local dev server.
const CONNECT_SRC = Array.from(
  new Set([
    "'self'",
    API_BASE,
    `wss://${API_DOMAIN}`,
    ...DEV_ORIGINS,
    ...DEV_ORIGINS.map((origin) => origin.replace(/^http:/, "ws:")),
  ])
).join(" ");

export const CONTENT_SECURITY_POLICY =
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${CONNECT_SRC}`,
    "manifest-src 'self'",
  ].join("; ") + ";";

// Strings handed to the renderer through webPreferences.additionalArguments and
// read by renderer/preload.js, so no renderer file repeats the host.
export const RENDERER_ARGS = [`--api-base=${API_BASE}`, `--ws-url=${WS_URL}`];

// Pages this window may load. The broker client must never be navigated
// anywhere else - least of all into a page of the office client.
export const ALLOWED_PAGES = [
  "renderer/LoginPage/index.html",
  "renderer/RegisterPage/RegisterPage.html",
  "renderer/RequestsPage/RequestsPage.html",
  "renderer/HistoryPage/HistoryPage.html",
  // The bills of the closed periods and the balance they are settled against
  // (Requests/BrokerBills.js on the server, renderer/BillsPage). Only an account
  // that sees prices is offered the tab; the page refuses politely otherwise.
  "renderer/BillsPage/BillsPage.html",
  // The broker's own card prices: what his customer pays per vehicle type and
  // duration, and the credit each price leaves him (Requests/BrokerPrices.js on
  // the server, renderer/PricesPage). A price-only tab like the bills.
  "renderer/PricesPage/PricesPage.html",
  // What the office sent to this broker account (Requests/Notifications.js on
  // the server, renderer/NotificationsPage).
  "renderer/NotificationsPage/NotificationsPage.html",
  // This computer's own settings: the print zoom of a document series and the
  // diagnostics file (renderer/SettingsPage, src/printZoom.js, src/diagnostics.js).
  "renderer/SettingsPage/SettingsPage.html",
  "renderer/RequestPage/RequestPage.html",
];

export const API = {
  domain: API_DOMAIN,
  apiBase: API_BASE,
  wsUrl: WS_URL,
  csp: CONTENT_SECURITY_POLICY,
  rendererArgs: RENDERER_ARGS,
  allowedPages: ALLOWED_PAGES,
};
