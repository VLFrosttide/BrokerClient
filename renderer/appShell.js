"use strict";

// The pill navigation shared by the broker pages.
//
// The window loads ONE page at a time (src/main.js holds the allow-list), so each
// page draws the same pills and a click loads the page that was asked for. The
// pills are built here rather than in every page, so a tab added later appears
// everywhere at once.
//
// A page passes its own key so the pill it belongs to is highlighted; loading the
// page that is already open is a no-op (it would only reload the list).

const BROKER_PAGES = {
  requests: "renderer/RequestsPage/RequestsPage.html",
  history: "renderer/HistoryPage/HistoryPage.html",
  bills: "renderer/BillsPage/BillsPage.html",
  prices: "renderer/PricesPage/PricesPage.html",
  notifications: "renderer/NotificationsPage/NotificationsPage.html",
  settings: "renderer/SettingsPage/SettingsPage.html",
};

// The tabs, in the order they are drawn. `prices: true` marks the tabs that only
// exist for an account that sees prices (see brokerSeesPrices below); the History
// tab shows the same policies with the price column empty instead.
const BROKER_NAV_ITEMS = [
  { key: "requests", labelKey: "nav.requests", page: BROKER_PAGES.requests },
  { key: "history", labelKey: "nav.history", page: BROKER_PAGES.history },
  // What this broker owes for the periods the office closed, and the balance those
  // bills are settled against. It is money, so an account that works without prices
  // never sees the pill (the server decides that: brokers.HidePrices).
  {
    key: "bills",
    labelKey: "nav.bills",
    page: BROKER_PAGES.bills,
    prices: true,
  },
  // The broker's own prices: what his customer pays by card for each type of
  // insurance and the credit it leaves him. Money again, so it follows the
  // Bills tab's rule - an account without prices never sees the pill.
  {
    key: "prices",
    labelKey: "nav.prices",
    page: BROKER_PAGES.prices,
    prices: true,
  },
  // What the office sent to this account. `badge: true` draws the unread count
  // on the pill, so a broker who is working on the Requests board still sees
  // that something is waiting.
  {
    key: "notifications",
    labelKey: "nav.notifications",
    page: BROKER_PAGES.notifications,
    badge: true,
  },
  // This computer's own settings: the print zoom of a document series and the
  // diagnostics file (renderer/SettingsPage). Last, because it is not something
  // a broker works in - it is where they go when printing needs looking at.
  {
    key: "settings",
    labelKey: "nav.settings",
    page: BROKER_PAGES.settings,
  },
];

// The last unread count this computer saw. Kept in localStorage so the badge is
// there on the other tabs too (the window loads ONE page at a time, so the
// count cannot live in memory - and asking the server on every page would be a
// request just to draw a number). The Notifications page refreshes it.
const NOTIFICATION_BADGE_KEY = "notificationsUnread";

/** Remember the unread notification count for the tab badge. */
function rememberNotificationBadge(count) {
  try {
    localStorage.setItem(NOTIFICATION_BADGE_KEY, String(Math.max(0, Number(count) || 0)));
  } catch {
    // storage blocked: the badge just does not survive the page change
  }
}

/** The last unread notification count (0 when nothing was ever remembered). */
function notificationBadgeCount() {
  try {
    return Math.max(0, Number(localStorage.getItem(NOTIFICATION_BADGE_KEY)) || 0);
  } catch {
    return 0;
  }
}

/** Load one of this client's pages (the main process refuses anything else). */
function loadBrokerPage(page) {
  if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
    window.bridge.LoadNewPage(page);
    return;
  }
  window.location.href = page;
}

// ---------------------------------------------------------------------------
// Price visibility - whether the Bills tab exists for this account
//
// The server decides it (brokers.HidePrices, and a sub-broker whose price list is
// not set up yet): an account that works without prices is not offered bills or a
// balance at all. The pills, however, are drawn before the page has asked the
// server anything, so the last answer this computer was given is kept in
// localStorage - per ACCOUNT, because two logins of the same broker are two
// entries and the answer belongs to the broker.
//
// The History page learns it from GET /client/insurances and the Bills page from
// GET /account; both call rememberPriceVisibility. A computer that has never been
// told asks /account once (see askPriceVisibility).
// ---------------------------------------------------------------------------

const PRICE_VISIBILITY_PREFIX = "hidePrices:";

// Asked at most once per page load, so an account whose answer never arrives
// cannot turn the pills into a loop of requests.
let priceVisibilityAsked = false;

function priceVisibilityKey() {
  const username = typeof getUsername === "function" ? getUsername() : "";
  return `${PRICE_VISIBILITY_PREFIX}${username}`;
}

/** Remember what the server said: true = this account sees no prices. */
function rememberPriceVisibility(hidePrices) {
  try {
    localStorage.setItem(priceVisibilityKey(), hidePrices ? "1" : "0");
  } catch {
    // storage blocked: the pills fall back to "sees prices", and the page itself
    // still knows the truth from its own answer
  }
}

/** "1"/"0", or null when this computer has never been told. */
function storedPriceVisibility() {
  try {
    return localStorage.getItem(priceVisibilityKey());
  } catch {
    return null;
  }
}

/**
 * Whether the account sees prices. Unknown counts as "yes": a fresh account sees
 * prices unless the server says otherwise, and the page that opens re-checks.
 */
function brokerSeesPrices() {
  return storedPriceVisibility() !== "1";
}

// The tabs this account gets: the price-only ones drop out when prices are hidden.
function brokerNavItems() {
  return BROKER_NAV_ITEMS.filter((item) => !item.prices || brokerSeesPrices());
}

/**
 * Learn the answer once (GET /account) when this computer has never seen it, then
 * draw the pills again. A failure leaves the value unknown: the tab stays on the
 * list and the page it opens asks the server itself.
 */
async function askPriceVisibility(host, activeKey, counts) {
  try {
    if (typeof api !== "function") return;
    const account = await api("/account");
    if (account && typeof account === "object" && "hidePrices" in account) {
      rememberPriceVisibility(Boolean(account.hidePrices));
    }
  } catch (err) {
    console.error("Could not read the account's price visibility:", err);
  } finally {
    // The page may have replaced the nav meanwhile (a re-render): only touch a
    // host that is still in the document.
    if (host && host.isConnected !== false) {
      renderBrokerNav(host, activeKey, counts);
    }
  }
}

/**
 * Draw the pills into `host` (the page's <nav id="Nav">).
 *
 * @param {HTMLElement} host
 * @param {string} activeKey  "requests" | "history" | "bills" | "notifications"
 * @param {Object<string, number>} [counts]  Live counts per tab, e.g.
 *   `{ notifications: 3 }`. A tab without one falls back to the last count this
 *   computer stored (see rememberNotificationBadge).
 */
function renderBrokerNav(host, activeKey, counts) {
  if (!host) return;
  const buttons = brokerNavItems().map((item) => {
    const active = item.key === activeKey;
    const button = el("button", t(item.labelKey), {
      class: active ? "nav-btn active" : "nav-btn",
      type: "button",
    });
    if (active) button.setAttribute("aria-current", "page");

    if (item.badge) {
      const live = counts && counts[item.key] !== undefined ? counts[item.key] : null;
      const unread = live === null ? notificationBadgeCount() : Math.max(0, Number(live) || 0);
      if (unread > 0) {
        const label = unread > 99 ? "99+" : String(unread);
        const badge = el("span", label, { class: "nav-badge" });
        badge.title = fmt(t("notifications.unreadHint"), { n: unread });
        button.appendChild(badge);
      }
    }

    button.addEventListener("click", () => {
      // Already here: nothing to do (a reload would only drop the filters the
      // broker has just typed).
      if (active) return;
      loadBrokerPage(item.page);
    });
    return button;
  });
  host.replaceChildren(...buttons);

  // The first page of a fresh account: nothing here knows yet whether the Bills
  // tab exists, so ask once and draw the pills again with the truth.
  if (storedPriceVisibility() === null && !priceVisibilityAsked) {
    priceVisibilityAsked = true;
    void askPriceVisibility(host, activeKey, counts);
  }
}

