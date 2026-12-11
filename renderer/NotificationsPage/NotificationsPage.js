"use strict";

// The broker's Notifications tab: what the office sent to this account.
//
// Everything on screen comes from GET /client/notifications - the server is the
// source of truth, and the list is scoped to the signed-in ACCOUNT by the
// session, so a colleague at the same broker never sees this account's cards.
//
// The page is written for the case that matters most: a broker whose client was
// closed when the notification was sent. It reads the list on load, again
// whenever the tab becomes visible, on every reconnect and every minute, so a
// missed WebSocket push costs a few seconds at most. The push itself only makes
// an already-open page paint the card at once.
//
// Reading a card marks it seen on the server (POST /client/notifications/:id/seen).
// The unread count is stored in localStorage (see appShell.js) so the pill keeps
// its badge on the other tabs of this window.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const Nav = document.getElementById("Nav");
const LogoutButton = document.getElementById("LogoutButton");
const LangSwitchHost = document.getElementById("LangSwitch");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();
const REFRESH_MS = 60000;

const state = {
  notifications: [],
  unreadCount: 0,
  unreadOnly: false,
  loading: true,
  error: "",
};

let realtime = null;
let refreshTimer = null;

// ---------------------------------------------------------------------------
// Header, navigation, language
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("notifications.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);

  rememberNotificationBadge(state.unreadCount);
}

function renderNav() {
  renderBrokerNav(Nav, "notifications", {
    notifications: state.unreadCount,
  });
}

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadNotifications(options = {}) {
  try {
    const data = await api("/client/notifications");
    state.notifications = Array.isArray(data.notifications) ? data.notifications : [];
    state.unreadCount = Math.max(0, Number(data.unreadCount) || 0);
    state.error = "";
  } catch (err) {
    console.error("Failed to load the notifications:", err);
    state.error = (err && err.message) || t("serverError");
  } finally {
    state.loading = false;
    // A background refresh repaints the cards only, so the page does not blink
    // and a card being read is not rebuilt under the pointer.
    if (options.silent && Content.querySelector(".notification-list")) {
      refreshCards();
    } else {
      render();
    }
  }
}

function startAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      void loadNotifications({ silent: true });
    }
  }, REFRESH_MS);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  void loadNotifications({ silent: true });
});

// ---------------------------------------------------------------------------
// Reading a card
// ---------------------------------------------------------------------------

/**
 * Mark one card as read.
 *
 * The card is painted as read first and the server is told afterwards: the
 * broker should never wait for a round trip to see that the click worked. If
 * the request fails, the card goes back to unread on the next refresh - which
 * is exactly the truth.
 */
async function markSeen(notification) {
  if (!notification || notification.seenAt) return;
  notification.seenAt = new Date().toISOString();
  state.unreadCount = Math.max(0, state.unreadCount - 1);
  renderHeader();
  renderNav();
  refreshCards();
  try {
    await api(`/client/notifications/${notification.id}/seen`, { method: "POST" });
  } catch (err) {
    console.error("Failed to mark the notification as read:", err);
    notification.seenAt = null;
    state.unreadCount += 1;
    renderHeader();
    renderNav();
    refreshCards();
  }
}

/** Mark every unread card as read, one request per card. */
async function markAllSeen() {
  const unread = state.notifications.filter((entry) => !entry.seenAt);
  if (unread.length === 0) return;
  await Promise.all(unread.map((entry) => markSeen(entry)));
}

// ---------------------------------------------------------------------------
// Deleting a card
// ---------------------------------------------------------------------------

/**
 * Remove one card from this account's list.
 *
 * Deleting is the broker's own decision about their own inbox, and it cannot be
 * undone: the dialog asks first, in the app's own colours (appConfirm), and only
 * then is the notification removed - for THIS account only
 * (DELETE /client/notifications/:id), so a colleague at the same broker still
 * sees it and the office keeps its record of who received it.
 *
 * The card leaves the list at once (the broker has just confirmed it), and then
 * the list is read again: the LIST decides what the broker is told, so a server
 * that answered but removed nothing cannot leave the page claiming the card is
 * gone.
 */
async function deleteNotification(notification, button) {
  if (!notification || !notification.id) return;
  const name = notification.title || t("notifications.noTitle");
  const confirmed = await appConfirm(
    fmt(t("notifications.deleteConfirm"), { name }),
    {
      title: t("notifications.deleteTitle"),
      confirmLabel: t("notifications.delete"),
      danger: true,
    }
  );
  if (!confirmed) return;
  if (button) button.disabled = true;
  const wasUnread = !notification.seenAt;
  try {
    await api(`/client/notifications/${notification.id}`, { method: "DELETE" });
    state.notifications = state.notifications.filter(
      (entry) => Number(entry.id) !== Number(notification.id)
    );
    // A deleted card is not waiting to be read any more, so the pill and the
    // heading's chip must not keep counting it.
    if (wasUnread) state.unreadCount = Math.max(0, state.unreadCount - 1);
    render();
    await loadNotifications({ silent: true });
    if (notificationIsListed(notification.id)) {
      // The server still lists it: paint it back instead of pretending.
      render();
      toast(t("notifications.deleteFailed"), "error");
      return;
    }
    toast(t("notifications.deleted"), "success");
  } catch (err) {
    console.error("Failed to delete the notification:", err);
    if (button) button.disabled = false;
    toast((err && err.message) || t("notifications.deleteFailed"), "error");
    await loadNotifications();
  }
}

/** Whether the list still carries this card - as the server last sent it. */
function notificationIsListed(id) {
  const key = Number(id);
  if (!Number.isInteger(key)) return false;
  return state.notifications.some((entry) => Number(entry.id) === key);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** How many of the loaded cards are still unread (what the filter shows). */
function visibleNotifications() {
  return state.unreadOnly
    ? state.notifications.filter((entry) => !entry.seenAt)
    : state.notifications;
}

function render() {
  renderHeader();
  renderNav();

  const toolbar = el("div", null, { class: "page-head" });
  const heading = el("div", null, { class: "page-heading" });
  heading.appendChild(el("h2", t("notifications.title")));
  if (state.unreadCount > 0) {
    heading.appendChild(
      el("span", fmt(t("notifications.unread"), { n: state.unreadCount }), {
        class: "count-chip",
      })
    );
  }
  toolbar.appendChild(heading);
  toolbar.appendChild(el("div", null, { class: "spacer" }));

  if (state.notifications.length > 0) {
    const filter = el("label", null, { class: "notification-filter" });
    const box = el("input", null, { type: "checkbox" });
    box.checked = state.unreadOnly;
    box.addEventListener("change", () => {
      state.unreadOnly = box.checked;
      render();
    });
    filter.appendChild(box);
    filter.appendChild(
      el("span", t("notifications.unreadOnly"), { class: "notification-filter-label" })
    );
    toolbar.appendChild(filter);

    if (state.unreadCount > 0) {
      const markAll = el("button", t("notifications.markAllRead"), {
        class: "ghost small",
        type: "button",
      });
      markAll.addEventListener("click", () => void markAllSeen());
      toolbar.appendChild(markAll);
    }
  }
  Content.replaceChildren(toolbar, listArea());
}

/** The list of cards (kept alive so a refresh can swap just this block). */
function listArea() {
  const holder = el("div", null, { class: "notification-list" });

  if (state.error) {
    holder.appendChild(el("p", state.error, { class: "muted" }));
    return holder;
  }
  if (state.loading) {
    holder.appendChild(el("p", t("loading"), { class: "muted" }));
    return holder;
  }

  const list = visibleNotifications();
  if (list.length === 0) {
    const empty = el("div", null, { class: "notification-empty" });
    empty.appendChild(
      el("span", "✓", { class: "notification-empty-icon", "aria-hidden": "true" })
    );
    empty.appendChild(el("h3", t("notifications.emptyTitle")));
    empty.appendChild(
      el(
        "p",
        state.notifications.length > 0
          ? t("notifications.allRead")
          : t("notifications.emptyHint"),
        { class: "muted" }
      )
    );
    holder.appendChild(empty);
    return holder;
  }

  list.forEach((notification, index) => {
    holder.appendChild(cardNode(notification, index));
  });
  return holder;
}

/** Repaint only the cards, keeping the scroll position and the toolbar. */
function refreshCards() {
  const current = Content.querySelector(".notification-list");
  if (!current) {
    render();
    return;
  }
  current.replaceWith(listArea());
}

function cardNode(notification, index) {
  const important = String(notification.priority || "") === "important";
  const unread = !notification.seenAt;
  const card = el("article", null, {
    class: [
      "notification-card",
      unread ? "is-unread" : "",
      important ? "is-important" : "",
    ]
      .filter(Boolean)
      .join(" "),
  });
  // A short stagger, so the list settles in instead of snapping at once.
  card.style.animationDelay = `${Math.min(index || 0, 10) * 40}ms`;
  if (unread) card.dataset.unread = "1";

  const head = el("div", null, { class: "notification-card-head" });
  const titleBox = el("div", null, { class: "notification-card-title" });
  if (unread) {
    titleBox.appendChild(el("span", null, { class: "notification-dot", "aria-hidden": "true" }));
  }
  titleBox.appendChild(el("h3", notification.title || t("notifications.noTitle")));
  if (important) {
    titleBox.appendChild(
      el("span", t("notifications.important"), { class: "notification-flag" })
    );
  }
  head.appendChild(titleBox);
  head.appendChild(el("div", null, { class: "spacer" }));
  head.appendChild(
    el("time", formatDateTime(notification.createdAt), {
      class: "notification-time",
      datetime: notification.createdAt || "",
    })
  );
  card.appendChild(head);

  // The office's message. A notification written in the rich-text composer
  // arrives with bodyHtml (bold, lists, links); an older one only has text,
  // which is shown exactly as it was typed. Either way the markup is checked
  // here before it goes into the DOM - the server sanitizes it too, and a
  // client never trusts markup it did not check itself.
  const bodyBox = el("div", null, { class: "notification-body" });
  if (String(notification.bodyHtml || "").trim()) {
    bodyBox.classList.add("is-rich");
    bodyBox.innerHTML = notificationBodyHtml(notification);
    // A link in an announcement is shown with its address in a tooltip (see
    // notificationHtml.js), so a click must not navigate this window away. It
    // still bubbles: clicking anywhere in an unread card reads it.
    bodyBox.addEventListener("click", (event) => {
      const link = event.target && event.target.closest
        ? event.target.closest("a")
        : null;
      if (link) event.preventDefault();
    });
  } else {
    bodyBox.textContent = notification.body || "";
  }
  card.appendChild(bodyBox);

  const foot = el("div", null, { class: "notification-card-foot" });
  if (notification.author) {
    foot.appendChild(
      el("span", fmt(t("notifications.from"), { name: notification.author }), {
        class: "notification-author",
      })
    );
  }
  if (notification.expiresAt) {
    foot.appendChild(
      el("span", fmt(t("notifications.expires"), { date: formatDateTime(notification.expiresAt) }), {
        class: "notification-expiry",
      })
    );
  }
  foot.appendChild(el("div", null, { class: "spacer" }));
  if (unread) {
    const markRead = el("button", t("notifications.markRead"), {
      class: "ghost small notification-mark-read",
      type: "button",
    });
    markRead.addEventListener("click", (event) => {
      event.stopPropagation();
      void markSeen(notification);
    });
    foot.appendChild(markRead);
    // Clicking the card itself reads it too: the card is the thing the broker
    // is looking at, and hunting for a button to acknowledge it is noise.
    card.addEventListener("click", () => void markSeen(notification));
  } else {
    foot.appendChild(
      el("span", t("notifications.read"), { class: "notification-read-chip" })
    );
  }
  // The X takes the card out of this account's list. It sits inside the foot, so
  // it never overlaps the read button, and it stops the click: deleting a card
  // must not also mark it read on the way out.
  const remove = el("button", "✕", {
    class: "ghost small notification-delete",
    type: "button",
    title: t("notifications.delete"),
    "aria-label": `${t("notifications.delete")}: ${
      notification.title || t("notifications.noTitle")
    }`,
  });
  remove.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void deleteNotification(notification, remove);
  });
  foot.appendChild(remove);
  card.appendChild(foot);

  return card;
}

// ---------------------------------------------------------------------------
// Live updates
// ---------------------------------------------------------------------------

function setupRealtime() {
  realtime = connectBrokerRealtime({
    url: WS_URL,
    token: getToken(),
    onStatus(status) {
      if (status === "unauthorized") {
        redirectToLogin("sessionExpired");
        return;
      }
      if (status === "connected") {
        // Whatever was sent while the socket was down is in the database:
        // re-read it instead of trusting the last list on screen.
        void loadNotifications({ silent: true });
      }
    },
    onMessage(message) {
      if (message.type === "notification_new") {
        upsertNotification(message.data);
      }
    },
  });
}

/**
 * A notification arrived while the page is open: paint it now instead of
 * waiting for the next refresh. The server has already stored it, so the
 * refresh that follows would show the same card - this only makes it instant.
 */
function upsertNotification(notification) {
  if (!notification || !notification.id) return;
  const id = Number(notification.id);
  const index = state.notifications.findIndex((entry) => Number(entry.id) === id);
  if (index >= 0) {
    // Already on screen (the refresh beat the push): keep its read state.
    state.notifications[index] = {
      ...state.notifications[index],
      ...notification,
      seenAt: state.notifications[index].seenAt || notification.seenAt || null,
    };
  } else {
    state.notifications.unshift({ ...notification, seenAt: notification.seenAt || null });
    state.unreadCount += 1;
    toast(t("notifications.newOne"), "success");
  }
  renderHeader();
  renderNav();
  refreshCards();
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function init() {
  renderHeader();
  renderNav();
  void loadNotifications();
  startAutoRefresh();
  setupRealtime();

  window.addEventListener("online", () => {
    void loadNotifications({ silent: true });
  });
}

init();
