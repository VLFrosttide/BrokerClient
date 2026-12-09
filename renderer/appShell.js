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
};

// The tabs, in the order they are drawn. `priceVisibility` marks the tabs that
// only exist for an account that sees prices (they come later, with Bills); the
// History tab shows the same policies with the price column empty instead.
const BROKER_NAV_ITEMS = [
  { key: "requests", labelKey: "nav.requests", page: BROKER_PAGES.requests },
  { key: "history", labelKey: "nav.history", page: BROKER_PAGES.history },
];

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
 * @param {string} activeKey  "requests" | "history"
 */
function renderBrokerNav(host, activeKey) {
  if (!host) return;
  const buttons = BROKER_NAV_ITEMS.map((item) => {
    const active = item.key === activeKey;
    const button = el("button", t(item.labelKey), {
      class: active ? "nav-btn active" : "nav-btn",
      type: "button",
    });
    if (active) button.setAttribute("aria-current", "page");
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
