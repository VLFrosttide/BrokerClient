"use strict";

// Node test for the broker's Notifications tab
// (renderer/NotificationsPage, renderer/appShell.js, src/config.js).
//
// The office sends a notification and it must REACH the broker: an open client
// paints it from the WebSocket push, a closed one reads it on the next load,
// on the next reconnect, when the tab becomes visible and on a timer. This file
// pins down that all of those paths exist, that reading a card is reported to
// the server for THIS account only, and that the page is one the window is
// allowed to load (a page outside ALLOWED_PAGES is refused by main.js).
//
// Run with:  node test/client/notificationsPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/NotificationsPage/NotificationsPage.js");
const PAGE_HTML = read("renderer/NotificationsPage/NotificationsPage.html");
const PAGE_CSS = read("renderer/NotificationsPage/NotificationsPage.css");
const APP_SHELL = read("renderer/appShell.js");
const APP_CSS = read("renderer/app.css");
const CONFIG = read("src/config.js");
const COMMON = read("renderer/common.js");

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m").exec(css);
  return match ? match[1] : "";
}

// ---------------------------------------------------------------------------
// It is a tab the broker can actually open
// ---------------------------------------------------------------------------

check("the window is allowed to load the page", () => {
  ok(
    /"renderer\/NotificationsPage\/NotificationsPage\.html"/.test(CONFIG),
    "it is in ALLOWED_PAGES in src/config.js"
  );
});

check("the tab is in the shared navigation, not one page's copy", () => {
  ok(
    /notifications:\s*"renderer\/NotificationsPage\/NotificationsPage\.html"/.test(
      APP_SHELL
    ),
    "the page is registered in BROKER_PAGES"
  );
  const items = APP_SHELL.slice(
    APP_SHELL.indexOf("const BROKER_NAV_ITEMS"),
    APP_SHELL.indexOf("const NOTIFICATION_BADGE_KEY")
  );
  ok(/key: "notifications"/.test(items), "with a notifications tab");
  ok(/labelKey: "nav\.notifications"/.test(items), "and its own label key");
  ok(/badge: true/.test(items), "the pill carries the unread count");
});

check("the tab label exists in every language", () => {
  const occurrences = COMMON.match(/"nav\.notifications":/g) || [];
  ok(occurrences.length === 3, `expected bg/en/tr, found ${occurrences.length}`);
});

check("the page belongs to the window's pages", () => {
  ok(/<nav id="Nav" class="nav-pills"><\/nav>/.test(PAGE_HTML), "it draws the pills");
  ok(/data-i18n="logout"/.test(PAGE_HTML), "and the logout button");
  ok(
    /<script src="NotificationsPage\.js" defer><\/script>/.test(PAGE_HTML),
    "and loads its own script"
  );
});

// ---------------------------------------------------------------------------
// The list is read from the server, repeatedly
// ---------------------------------------------------------------------------

check("the page reads the account's own list", () => {
  const load = functionBody(PAGE_JS, "loadNotifications");
  ok(load.includes('api("/client/notifications")'), "GET /client/notifications");
  ok(load.includes("data.notifications"), "the cards");
  ok(load.includes("data.unreadCount"), "the unread count");
});

check("a missed push is repaired by reading again", () => {
  const realtimeBody = functionBody(PAGE_JS, "setupRealtime");
  ok(
    /status === "connected"[\s\S]*loadNotifications\(\{ silent: true \}\)/.test(
      realtimeBody
    ),
    "every (re)connect re-reads the list"
  );
  ok(
    /type === "notification_new"[\s\S]*upsertNotification\(message\.data\)/.test(
      realtimeBody
    ),
    "an open page paints the push at once"
  );
  const timer = functionBody(PAGE_JS, "startAutoRefresh");
  ok(/REFRESH_MS/.test(timer), "and there is a background refresh");
  ok(/visibilityState === "visible"/.test(timer), "only while the page is visible");
  ok(
    /visibilitychange[\s\S]*loadNotifications\(\{ silent: true \}\)/.test(PAGE_JS),
    "coming back to the page re-reads it"
  );
  ok(
    /addEventListener\("online"[\s\S]*loadNotifications/.test(functionBody(PAGE_JS, "init")),
    "and so does coming back online"
  );
});

check("a notification that arrives twice is shown once", () => {
  const upsert = functionBody(PAGE_JS, "upsertNotification");
  ok(/findIndex/.test(upsert), "the list is searched by id");
  ok(/index >= 0/.test(upsert), "an existing card is updated");
  ok(/seenAt: state\.notifications\[index\]\.seenAt/.test(upsert), "its read state is kept");
  ok(/unreadCount \+= 1/.test(upsert), "a genuinely new one counts as unread");
});

// ---------------------------------------------------------------------------
// Reading a card
// ---------------------------------------------------------------------------

check("reading a card is reported for this account", () => {
  const mark = functionBody(PAGE_JS, "markSeen");
  ok(
    mark.includes("api(`/client/notifications/${notification.id}/seen`, { method: \"POST\" })"),
    "POST /client/notifications/:id/seen"
  );
  ok(!/username/.test(mark), "the account comes from the session, never from the page");
});

check("the card is painted as read before the server answers", () => {
  const mark = functionBody(PAGE_JS, "markSeen");
  ok(
    mark.indexOf("notification.seenAt = new Date().toISOString()") <
      mark.indexOf("/seen"),
    "the paint comes first"
  );
  ok(/catch[\s\S]*notification\.seenAt = null/.test(mark), "a failure puts it back");
  ok(/unreadCount \+= 1/.test(mark), "and the count with it");
});

check("an already read card is not sent again", () => {
  const mark = functionBody(PAGE_JS, "markSeen");
  ok(/if \(!notification \|\| notification\.seenAt\) return;/.test(mark), "early exit");
  const all = functionBody(PAGE_JS, "markAllSeen");
  ok(/filter\(\(entry\) => !entry\.seenAt\)/.test(all), "only the unread ones");
});

check("the cards say which are unread", () => {
  const card = functionBody(PAGE_JS, "cardNode");
  ok(/unread \? "is-unread" : ""/.test(card), "the unread state is a class");
  ok(/important \? "is-important" : ""/.test(card), "the priority too");
  ok(card.includes('t("notifications.markRead")'), "an unread card offers the button");
  ok(card.includes('t("notifications.read")'), "a read one says it is read");
  ok(
    /card\.addEventListener\("click", \(\) => void markSeen\(notification\)\)/.test(card),
    "and clicking the card reads it"
  );
});

check("the unread count follows the cards, not a local guess", () => {
  const header = functionBody(PAGE_JS, "renderHeader");
  ok(/rememberNotificationBadge\(state\.unreadCount\)/.test(header), "stored for the pill");
  const nav = functionBody(PAGE_JS, "renderNav");
  ok(
    /renderBrokerNav\(Nav, "notifications", \{[\s\S]*notifications: state\.unreadCount/.test(
      nav
    ),
    "the pill counts the same number"
  );
});

check("the page cannot outlive the session", () => {
  ok(/if \(!requireLogin\(\)\)/.test(PAGE_JS), "a logged-out window is redirected");
  ok(
    /status === "unauthorized"[\s\S]*redirectToLogin\("sessionExpired"\)/.test(PAGE_JS),
    "and a dead token ends it on the socket too"
  );
});

// ---------------------------------------------------------------------------
// Deleting a card
// ---------------------------------------------------------------------------

check("the broker can delete a card of their own list", () => {
  const remove = functionBody(PAGE_JS, "deleteNotification");
  ok(
    remove.includes(
      "api(`/client/notifications/${notification.id}`, { method: \"DELETE\" })"
    ),
    "DELETE /client/notifications/:id"
  );
  ok(!/username/.test(remove), "the account comes from the session, never from the page");
  ok(/appConfirm\(/.test(remove), "it deletes without asking first");
  ok(/notifications\.deleteConfirm/.test(remove), "the question does not name the card");
});

check("the card goes before the server answers, and comes back if it refuses", () => {
  const remove = functionBody(PAGE_JS, "deleteNotification");
  ok(
    remove.indexOf("state.notifications = state.notifications.filter") <
      remove.indexOf("loadNotifications"),
    "the card must leave the list before the round trip"
  );
  ok(
    /unreadCount = Math\.max\(0, state\.unreadCount - 1\)/.test(remove),
    "the unread count does not follow a deleted unread card"
  );
  ok(/notificationIsListed/.test(remove), "the LIST must decide what the broker is told");
  ok(
    /catch[\s\S]*loadNotifications\(\)/.test(remove),
    "a refused delete does not re-read the list"
  );
});

check("only a card of this account can be deleted", () => {
  // The page never names an account: the server scopes the delete by the
  // session, exactly like the list and the "seen" call.
  const source = PAGE_JS.slice(
    PAGE_JS.indexOf("async function deleteNotification("),
    PAGE_JS.indexOf("function notificationIsListed(")
  );
  ok(!/getUsername|brokerId|\busername\b/.test(source), "the page names an account");
});

check("every card carries the X, and it never reads the card on its way out", () => {
  const card = functionBody(PAGE_JS, "cardNode");
  ok(/class: "ghost small notification-delete"/.test(card), "the card has no X");
  ok(/deleteNotification\(notification, remove\)/.test(card), "the X does nothing");
  ok(
    /event\.stopPropagation\(\);\s*\n\s*void deleteNotification/.test(card),
    "the X must not also mark the card as read"
  );
  ok(card.includes('t("notifications.delete")'), "the X is not labelled");
});

check("the X is styled as the destructive action it is", () => {
  const body = ruleBody(PAGE_CSS, ".notification-delete");
  ok(/color:/.test(body), "it has no colour of its own");
  ok(/\.notification-delete:hover/.test(PAGE_CSS), "it gives no hint on hover");
});

// ---------------------------------------------------------------------------
// Look
// ---------------------------------------------------------------------------

check("an unread announcement cannot be mistaken for a read one", () => {
  const unread = ruleBody(PAGE_CSS, ".notification-card.is-unread");
  ok(/border-color:/.test(unread), "it has its own edge");
  ok(/background:/.test(unread), "and its own surface");
  const dot = ruleBody(PAGE_CSS, ".notification-dot");
  ok(/border-radius: 50%/.test(dot), "the dot is round");
});

check("the office's text keeps its line breaks", () => {
  const body = ruleBody(PAGE_CSS, ".notification-body");
  ok(/white-space: pre-wrap/.test(body), "line breaks are kept");
  ok(/overflow-wrap: anywhere/.test(body), "and a long word cannot overflow");
});

check("a formatted announcement is shown as formatting, not as markup", () => {
  const card = functionBody(PAGE_JS, "cardNode");
  ok(card.includes("notification.bodyHtml"), "the formatted message is used when there is one");
  ok(
    /bodyBox\.innerHTML = notificationBodyHtml\(notification\)/.test(card),
    "through the shared allowlist"
  );
  ok(
    /bodyBox\.textContent = notification\.body/.test(card),
    "a text-only one is still shown exactly as it was typed"
  );
  ok(/classList\.add\("is-rich"\)/.test(card), "the rich layout is a class of its own");
  ok(/closest\("a"\)/.test(card), "a link cannot navigate this window away");
  const rich = ruleBody(PAGE_CSS, ".notification-body.is-rich");
  ok(/white-space: normal/.test(rich), "the markup brings its own spacing");
});

check("the badge is part of the shared header styling", () => {
  const badge = ruleBody(APP_CSS, ".nav-badge");
  ok(/border-radius: 999px/.test(badge), "a pill");
  ok(/pointer-events: none/.test(badge), "it never swallows the click");
});

check("the page keeps no private copy of the header", () => {
  for (const selector of ["#PageHeader", ".header-bar", ".nav-pills", ".nav-btn"]) {
    ok(!ruleBody(PAGE_CSS, selector), `${selector} must stay in app.css only`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
