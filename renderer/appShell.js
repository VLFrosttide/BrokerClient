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
  notifications: "renderer/NotificationsPage/NotificationsPage.html",
};

// The tabs, in the order they are drawn. `priceVisibility` marks the tabs that
// only exist for an account that sees prices (they come later, with Bills); the
// History tab shows the same policies with the price column empty instead.
const BROKER_NAV_ITEMS = [
  { key: "requests", labelKey: "nav.requests", page: BROKER_PAGES.requests },
  { key: "history", labelKey: "nav.history", page: BROKER_PAGES.history },
  // What the office sent to this account. `badge: true` draws the unread count
  // on the pill, so a broker who is working on the Requests board still sees
  // that something is waiting.
  {
    key: "notifications",
    labelKey: "nav.notifications",
    page: BROKER_PAGES.notifications,
    badge: true,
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

/**
 * Draw the pills into `host` (the page's <nav id="Nav">).
 *
 * @param {HTMLElement} host
 * @param {string} activeKey  "requests" | "history" | "notifications"
 * @param {Object<string, number>} [counts]  Live counts per tab, e.g.
 *   `{ notifications: 3 }`. A tab without one falls back to the last count this
 *   computer stored (see rememberNotificationBadge).
 */
function renderBrokerNav(host, activeKey, counts) {
  if (!host) return;
  const buttons = BROKER_NAV_ITEMS.map((item) => {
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
}
