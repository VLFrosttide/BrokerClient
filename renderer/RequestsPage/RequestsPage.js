"use strict";

// The broker's Requests board.
//
// One tab, one grid: the requests this broker sent, the office's answers and the
// documents those answers carry. Everything the page shows comes from
// GET /client/requests - the server is the source of truth - and the WebSocket
// only says "this one changed" so the page does not have to poll.
//
// The board only LISTS. Every card opens the request's own page
// (renderer/RequestPage), where the conversation, the reply, the files and -
// when there is something to fix - the form live. A card's X deletes the request
// right here, after a confirmation, because that is a one-click decision about a
// card the broker is looking at.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const Nav = document.getElementById("Nav");
const LogoutButton = document.getElementById("LogoutButton");
const LangSwitchHost = document.getElementById("LangSwitch");
const RequestModeButton = document.getElementById("RequestModeButton");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

const REQUEST_PAGE = "renderer/RequestPage/RequestPage.html";
const VIEW_STORAGE_KEY = "requestsView";
const REFRESH_MS = 60000;

/** The tab the board opens on: the one it was last left on. */
function readRequestsView() {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === "finished"
      ? "finished"
      : "ongoing";
  } catch {
    return "ongoing";
  }
}

function rememberRequestsView(view) {
  try {
    localStorage.setItem(
      VIEW_STORAGE_KEY,
      view === "finished" ? "finished" : "ongoing"
    );
  } catch {
    // storage blocked: the tab still works, it just forgets
  }
}

// The list as the server last sent it (for the selected tab), plus what the
// broker typed.
const state = {
  view: readRequestsView(),
  requests: [],
  counts: {
    pending: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
    finished: 0,
    total: 0,
  },
  query: "",
  loading: true,
  error: "",
};

let realtime = null;
let refreshTimer = null;

// ---------------------------------------------------------------------------
// Header, navigation, language
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("requests.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);
  renderModeButton();
}

function renderNav() {
  // The tabs (Requests / History) come from appShell.js, so every page shows the
  // same row and a new tab appears on all of them at once.
  renderBrokerNav(Nav, "requests");
}

LogoutButton.addEventListener("click", () => logout());

/** Draw the mode switch with the mode a NEW request will start in. */
function renderModeButton() {
  if (!RequestModeButton) return;
  const current = readRequestMode();
  RequestModeButton.title = t("requests.mode.hint");
  RequestModeButton.setAttribute("aria-label", t("requests.mode.hint"));
  for (const option of RequestModeButton.querySelectorAll(".request-mode-option")) {
    const mode = option.getAttribute("data-mode");
    option.textContent = t(
      mode === "standard" ? "requests.mode.standard" : "requests.mode.express"
    );
    option.classList.toggle("is-active", mode === current);
  }
}

function toggleRequestMode() {
  const next = readRequestMode() === "standard" ? "express" : "standard";
  storeRequestMode(next);
  renderModeButton();
  toast(
    t(
      next === "standard"
        ? "requests.mode.switchedStandard"
        : "requests.mode.switchedExpress"
    )
  );
}

if (RequestModeButton) {
  RequestModeButton.addEventListener("click", toggleRequestMode);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadRequests(options = {}) {
  if (!options.silent) {
    state.loading = true;
    render();
  }
  try {
    const data = await api(
      `/client/requests?view=${encodeURIComponent(state.view)}`
    );
    state.requests = Array.isArray(data.requests) ? data.requests : [];
    state.counts = data.counts || state.counts;
    state.error = "";
  } catch (err) {
    console.error("Failed to load the requests:", err);
    state.error = (err && err.message) || t("serverError");
  } finally {
    state.loading = false;
    // A background refresh only rebuilds the cards: re-rendering the whole page
    // would reset the search field and make the board flicker. The first load
    // (and a retry after an error) still paints the page from scratch.
    if (options.silent) {
      refreshCards();
      updateCountChip();
    } else {
      render();
    }
    // Newly approved documents are printed here, after the list is on screen.
    void autoPrintPendingDocuments();
  }
}

function startAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.visibilityState === "visible") void loadRequests({ silent: true });
  }, REFRESH_MS);
}

// A print that was waiting for the print zoom (src/printZoom.js) has finished:
// other documents of the same series may have been waiting for the same number,
// so the automatic print pass runs again instead of waiting for the next refresh.
window.addEventListener("broker:print-settled", () => {
  void autoPrintPendingDocuments();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void loadRequests({ silent: true });
    void flushQueuedRequests();
  }
});

// ---------------------------------------------------------------------------
// The request page
// ---------------------------------------------------------------------------

function loadPage(target) {
  if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
    window.bridge.LoadNewPage(target);
    return;
  }
  window.location.href = target;
}

/** Open one request on its own page. */
function openRequestPage(request) {
  if (!request || !request.id) return;
  if (!storeRequestPageTarget(request.id)) {
    toast(t("requests.pageUnavailable"), "error");
    return;
  }
  loadPage(REQUEST_PAGE);
}

/** Start a new request on the same page, with nothing to prefill. */
function openNewRequest() {
  clearRequestPageTarget();
  loadPage(REQUEST_PAGE);
}

// --- The Scan button -------------------------------------------------------
// One page from the flatbed scanner lands in Desktop\Scans (main.js ->
// ScansScan); the watcher reads it, prints its paper copy and main opens the
// request page filled from it, with the straightened page attached. While that
// runs the button says what is happening and cannot be pressed again: a scan
// that could not be read is reported back (main.js -> ScanFailed), so the board
// never waits for a form that is not coming.
let scanButtonNode = null;
let scanLabelNode = null;

function setScanBusy(busy, label) {
  if (!scanButtonNode) return;
  scanButtonNode.disabled = Boolean(busy);
  scanButtonNode.classList.toggle("is-busy", Boolean(busy));
  if (scanLabelNode && label) scanLabelNode.textContent = label;
}

/** Scan one page and let the scan fill a new request (main.js -> ScansScan). */
async function scanDocument() {
  if (!window.bridge || typeof window.bridge.ScansScan !== "function") return;
  setScanBusy(true, t("requests.scanning"));
  let result = null;
  try {
    result = await window.bridge.ScansScan();
  } catch (err) {
    result = { ok: false, error: (err && err.message) || String(err) };
  }
  if (!result || result.ok !== true) {
    setScanBusy(false, t("requests.scan"));
    toast(fmt(t("requests.scanFailed"), { reason: (result && result.error) || "" }), "error");
    return;
  }
  // The page is acquired; the request page opens as soon as it is read.
  setScanBusy(true, t("requests.scanReading"));
}

/** A scan that was acquired could not be read: the button comes back. */
function scanReadFailed(payload) {
  setScanBusy(false, t("requests.scan"));
  const reason = String((payload && payload.error) || "");
  toast(fmt(t("requests.scanFailed"), { reason: reason }), "error");
}

// ---------------------------------------------------------------------------
// Rendering: search bar + the card blocks
// ---------------------------------------------------------------------------

function render() {
  renderHeader();
  renderNav();

  const toolbar = el("div", null, { class: "page-head" });
  const heading = el("div", null, { class: "page-heading" });
  heading.appendChild(el("h2", t("requests.title")));
  const countChip = el("span", countChipText(), {
    id: "RequestCountChip",
    class: "count-chip",
  });
  countChip.style.display = countChipCount() > 0 ? "" : "none";
  heading.appendChild(countChip);
  toolbar.appendChild(heading);
  toolbar.appendChild(el("div", null, { class: "spacer" }));

  // Scan sits beside New request: it takes a page from the flatbed scanner and
  // the scan fills a new request by itself (see scanDocument).
  const scanButton = el("button", null, { type: "button", class: "secondary scan-action" });
  const scanIcon = el("span", null, { class: "btn-icon", "aria-hidden": "true" });
  scanIcon.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M20 8V6a2 2 0 0 0-2-2h-2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M20 16v2a2 2 0 0 1-2 2h-2"/><path d="M7 12h10"/></svg>';
  scanButton.appendChild(scanIcon);
  scanButtonNode = scanButton;
  scanLabelNode = el("span", t("requests.scan"), { class: "scan-label" });
  scanButton.appendChild(scanLabelNode);
  scanButton.addEventListener("click", () => void scanDocument());
  toolbar.appendChild(scanButton);

  const newButton = el("button", null, { type: "button", class: "primary-action" });
  const plus = el("span", null, { class: "btn-icon", "aria-hidden": "true" });
  plus.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M12 5v14M5 12h14"/></svg>';
  newButton.appendChild(plus);
  newButton.appendChild(document.createTextNode(t("requests.new")));
  newButton.addEventListener("click", openNewRequest);
  toolbar.appendChild(newButton);

  const layout = el("div", null, { class: "requests-layout" });
  layout.appendChild(filtersRow());
  layout.appendChild(cardsContainer());

  Content.replaceChildren(toolbar, layout);

  // Keep the mode switch in step with what is stored.
  renderModeButton();
}

/** The number the heading chip shows for the tab that is open. */
function countChipCount() {
  return state.view === "finished"
    ? Number(state.counts.finished) || 0
    : Number(state.counts.pending) || 0;
}

/** The heading chip's words: pending on Ongoing, finished on Finished. */
function countChipText() {
  if (state.view === "finished") {
    return `${countChipCount()} ${t("requests.finished").toLowerCase()}`;
  }
  return `${countChipCount()} ${t("requests.status.pending").toLowerCase()}`;
}

/** Keep the heading's count in step without repainting the page. */
function updateCountChip() {
  const chip = document.getElementById("RequestCountChip");
  if (!chip) return;
  chip.textContent = countChipText();
  chip.style.display = countChipCount() > 0 ? "" : "none";
}

// The office client's search bar: the query lives in state (so a re-render
// keeps the caret), Escape or ✕ clears it, and only the cards are rebuilt.
function searchBar() {
  const wrapper = el("div", null, { class: "email-search" });
  const field = el("div", null, { class: "email-search-field" });

  const icon = el("span", null, { class: "email-search-icon", "aria-hidden": "true" });
  icon.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="m16.2 16.2 4.3 4.3"/></svg>';

  const input = el("input", null, {
    type: "text",
    id: "RequestSearchInput",
    class: "email-search-input",
    placeholder: t("requests.searchPlaceholder"),
    "aria-label": t("requests.searchPlaceholder"),
    autocomplete: "off",
    spellcheck: "false",
  });
  input.value = state.query;

  const clearButton = el("button", "✕", {
    class: "email-search-clear",
    type: "button",
    title: t("requests.searchClear"),
    "aria-label": t("requests.searchClear"),
  });
  clearButton.style.display = state.query ? "" : "none";

  function applyQuery(value) {
    state.query = value;
    input.value = value;
    clearButton.style.display = value ? "" : "none";
    const cards = document.getElementById("RequestCardsHost");
    if (cards) cards.replaceWith(cardsContainer());
    else render();
  }

  input.addEventListener("input", () => applyQuery(input.value));
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !state.query) return;
    event.preventDefault();
    applyQuery("");
  });
  clearButton.addEventListener("click", () => {
    applyQuery("");
    input.focus();
  });

  field.appendChild(input);
  field.appendChild(clearButton);
  field.appendChild(icon);
  wrapper.appendChild(field);
  return wrapper;
}

// The two tabs of the board: the work still in play, and the requests the broker
// has finished. They live next to the search, and switching keeps the query.
function viewTabs() {
  const tabs = el("div", null, {
    class: "requests-view-tabs",
    role: "tablist",
    "aria-label": t("requests.title"),
  });
  const items = [
    { key: "ongoing", labelKey: "requests.tabs.ongoing" },
    { key: "finished", labelKey: "requests.tabs.finished" },
  ];
  for (const item of items) {
    const active = state.view === item.key;
    const button = el("button", t(item.labelKey), {
      type: "button",
      class: active ? "requests-view-tab is-active" : "requests-view-tab",
      role: "tab",
      "aria-selected": active ? "true" : "false",
    });
    button.addEventListener("click", () => switchView(item.key));
    tabs.appendChild(button);
  }
  return tabs;
}

/** Open the other tab. The list is read again for it; the search stays. */
function switchView(view) {
  const next = view === "finished" ? "finished" : "ongoing";
  if (next === state.view) return;
  state.view = next;
  rememberRequestsView(next);
  void loadRequests();
}

// The filter above the cards: the two tabs and the search of the card text. The
// author of a card is not a filter here - the board lists every login's requests,
// and the History tab is where the broker narrows a list by who wrote it.
function filtersRow() {
  const row = el("div", null, { class: "requests-filters" });
  row.appendChild(viewTabs());
  row.appendChild(searchBar());
  return row;
}

function skeletonCards() {
  const grid = el("div", null, { class: "request-cards" });
  for (let i = 0; i < 6; i++) {
    const card = el("div", null, { class: "request-card is-skeleton" });
    const open = el("div", null, { class: "request-card-open" });
    open.appendChild(el("span", null, { class: "sk sk-badge" }));
    open.appendChild(el("span", null, { class: "sk sk-title" }));
    open.appendChild(el("span", null, { class: "sk sk-line" }));
    open.appendChild(el("span", null, { class: "sk sk-line short" }));
    card.appendChild(open);
    grid.appendChild(card);
  }
  return grid;
}

// A quiet, centred explanation instead of a bare line of grey text.
function emptyState(message, kind) {
  const box = el("div", null, { class: `empty-state ${kind || ""}`.trim() });
  const icon = el("span", null, { class: "empty-state-icon", "aria-hidden": "true" });
  icon.innerHTML =
    kind === "search"
      ? '<svg viewBox="0 0 24 24" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="m16.2 16.2 4.3 4.3"/></svg>'
      : '<svg viewBox="0 0 24 24" focusable="false"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z"/><path d="M12 12v9M4 7.5 12 12l8-4.5"/></svg>';
  box.appendChild(icon);
  box.appendChild(el("p", message, { class: "empty-state-text" }));
  return box;
}


/**
 * The card blocks.
 *
 * A rebuild redraws the cards that are already on the board without replaying
 * their entrance (see requestCard's `shownIds`), so a change on the server (an
 * answer, a claim, a status) does not make the whole board blink. A request that
 * is new to the board still animates in once.
 *
 * @returns {HTMLElement}
 */
function cardsContainer() {
  const host = el("div", null, { id: "RequestCardsHost" });

  // The cards currently on the board. A rebuild keeps those in place (their
  // entrance is not replayed - that is what made the board blink on every
  // answer), while a card that is new gets its entrance animation exactly once.
  const shownIds = new Set();
  const currentHost = document.getElementById("RequestCardsHost");
  if (currentHost && typeof currentHost.querySelectorAll === "function") {
    for (const node of currentHost.querySelectorAll(
      ".request-card[data-request-id]"
    )) {
      shownIds.add(Number(node.dataset.requestId));
    }
  }

  if (state.loading) {
    host.appendChild(skeletonCards());
    return host;
  }
  if (state.error) {
    const box = emptyState(state.error, "error");
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => void loadRequests());
    box.appendChild(retry);
    host.appendChild(box);
    return host;
  }

  const now = Date.now();
  const visible = visibleRequests(state.requests, state.view, { now });
  const searching = requestsSearchTokens(state.query).length > 0;
  const matches = searching
    ? visible.filter((request) => requestMatchesSearch(request, state.query))
    : visible;

  if (searching && matches.length === 0) {
    host.appendChild(
      emptyState(fmt(t("requests.searchNoResults"), { q: state.query.trim() }), "search")
    );
    return host;
  }
  if (visible.length === 0) {
    host.appendChild(
      emptyState(
        state.view === "finished"
          ? t("requests.finishedEmpty")
          : t("requests.empty"),
        "empty"
      )
    );
    return host;
  }

  // The Finished tab is one quiet grid, newest finish first: nothing there is
  // work any more, so it has no awaiting/expired blocks.
  if (state.view === "finished") {
    host.appendChild(el("p", t("requests.finishedHint"), { class: "request-block-hint" }));
    const grid = el("div", null, { class: "request-cards requests-finished" });
    for (const request of sortFinishedRequests(matches)) {
      grid.appendChild(requestCard(request, shownIds));
    }
    host.appendChild(grid);
    return host;
  }

  // A rejected request can only be corrected for two hours (see
  // requestsStatus.js). After that it is no longer work, so it leaves the grid
  // for its own block at the bottom - still visible, because a card that just
  // disappears would make the broker think the request was lost.
  const { live, stale } = splitStaleRequests(matches, { now });
  const groups = groupRequestCards(live);

  // Answered requests first: they carry what the broker came for.
  if (groups.decided.length > 0) {
    const grid = el("div", null, { class: "request-cards" });
    for (const request of groups.decided) grid.appendChild(requestCard(request, shownIds));
    host.appendChild(grid);
  }

  // Awaiting approval: parked underneath, dimmed and dashed ("low priority").
  if (groups.pending.length > 0) {
    const block = el("div", null, { class: "requests-pending" });
    block.appendChild(
      el("h3", t("requests.pendingSection"), { class: "request-block-heading" })
    );
    const grid = el("div", null, { class: "request-cards" });
    for (const request of groups.pending) grid.appendChild(requestCard(request, shownIds));
    block.appendChild(grid);
    host.appendChild(block);
  }

  // Expired rejections: readable, not editable, and removed by the server's
  // daily clean-up. A message from either side brings the card back.
  if (stale.length > 0) {
    const block = el("div", null, { class: "requests-stale" });
    block.appendChild(
      el("h3", t("requests.staleSection"), { class: "request-block-heading" })
    );
    block.appendChild(el("p", t("requests.staleHint"), { class: "request-block-hint" }));
    const grid = el("div", null, { class: "request-cards" });
    for (const request of stale) grid.appendChild(requestCard(request, shownIds));
    block.appendChild(grid);
    host.appendChild(block);
  }

  return host;
}


// ---------------------------------------------------------------------------
// One card - it only opens the request's page
// ---------------------------------------------------------------------------

/**
 * The "Copy payment link" button on a request card whose card payment is open.
 *
 * The link is copied automatically when it is first created, but it may be
 * needed again later (a new employee, a lost clipboard, a page reload). The
 * button fetches the still-open Checkout URL from the server and copies it.
 * Nothing is shown in a dialog.
 */
function requestPaymentLinkButton(request) {
  const payment = request && request.payment;
  if (!payment || String(payment.status || "").toLowerCase() !== "open") {
    return null;
  }
  if (requestIsFinished(request)) return null;
  const button = el("button", t("requests.copyPaymentLink"), {
    class: "request-card-copy-link",
    type: "button",
    title: t("requests.copyPaymentLinkHint"),
  });
  button.addEventListener("keydown", (event) => event.stopPropagation());
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled) return;
    button.disabled = true;
    try {
      const data = await api(
        `/client/requests/${Number(request.id)}/payment-link`
      );
      const url = data && data.url ? String(data.url) : "";
      if (!url) throw new Error(t("history.payLinkCopyFailed"));
      let result = null;
      if (window.bridge && typeof window.bridge.CopyText === "function") {
        result = await window.bridge.CopyText(url);
      } else if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(url);
      } else {
        throw new Error(t("history.payLinkCopyFailed"));
      }
      if (result && result.ok === false) {
        throw new Error(result.error || t("history.payLinkCopyFailed"));
      }
      toast(t("history.payLinkCopied"), "success");
    } catch (err) {
      console.error("Could not copy the request's payment link:", err);
      toast((err && err.message) || t("history.payLinkCopyFailed"), "error");
      // The link may have expired / been paid meanwhile: repaint the card so
      // the copy button disappears when it is no longer valid.
      if (err && (err.code === "no_open_link" || err.code === "already_paid")) {
        void loadRequests({ silent: true });
      }
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

/**
 * One card - it only opens the request's page.
 *
 * Every card carries its request id, which is how a card is found again after
 * the board has been rebuilt. `shownIds` are the cards that were already on the
 * board: they keep their place without replaying the entrance animation, so a
 * live update does not make the whole board blink. A card that is new to the
 * board is not in that set and animates in once.
 *
 * @param {Object} request
 * @param {Set<number>} [shownIds]
 * @returns {HTMLElement}
 */
function requestCard(request, shownIds) {
  const status = normalizeRequestStatus(request.status);
  const stale = isStaleRequest(request);
  const finished = requestIsFinished(request);
  const card = el("div", null, {
    class: `request-card is-${status}${stale ? " is-stale" : ""}${
      finished ? " is-finished" : ""
    }`,
  });
  card.dataset.requestId = String(request.id);
  if (shownIds instanceof Set && shownIds.has(Number(request.id))) {
    // Already on screen: a redraw must not replay its entrance.
    card.style.animation = "none";
  }

  const open = el("button", null, { class: "request-card-open", type: "button" });

  // An employee is filling in the policy that answers this request right now, so
  // the broker cannot change or delete it (the server refuses). The card says so
  // instead of letting a click fail later.
  const officeWorking = requestClaimedByOffice(request);
  if (officeWorking) {
    card.classList.add("is-office-working");
    open.title = t("requests.officeWorkingHint");
  }

  // The office's answer is the reason the broker opens this page: the card is
  // lifted out of the dimmed "awaiting approval" look and gets its own badge and
  // note, so a reply can never be mistaken for the broker's own message.
  const officeText = officeMessageText(request);
  const officeBadgeKey = requestOfficeBadgeKey(request);
  const unreadOffice = officeBadgeKey === "requests.unreadOfficeMessage";
  if (officeText) {
    card.classList.add("has-office-message");
    if (unreadOffice) card.classList.add("has-unread-office-message");
  }

  const top = el("div", null, { class: "request-card-top" });
  // The status only: the office's words are the note below, and a card that
  // carries both would repeat itself and take a line more than it has to.
  top.appendChild(requestStatusBadges(request, { office: false }));
  // How it was sent: Express or Standard. It explains why some cards carry the
  // full vehicle facts and others only the policy.
  const modeBadge = requestModeBadge(request);
  if (modeBadge) top.appendChild(modeBadge);
  // A claimed request is marked where the broker looks first. The card stays in
  // the awaiting block, but the pill says an employee has picked it up.
  if (officeWorking) {
    top.appendChild(
      el("span", t("requests.officeWorking"), { class: "request-card-claim" })
    );
  }
  top.appendChild(el("span", null, { class: "spacer" }));

  const time = el("span", null, { class: "request-card-time" });
  time.appendChild(el("span", formatDateTime(request.createdAt || request.updatedAt)));
  if (request.handledByName) time.appendChild(el("span", request.handledByName));
  if (finished) {
    time.appendChild(
      el(
        "span",
        fmt(t("requests.finishedAt"), { time: formatDateTime(request.finishedAt) }),
        { class: "request-card-finished" }
      )
    );
  }
  // Who of the broker's accounts sent it - only when it is not this one, so the
  // card of a single-account broker never repeats the broker to itself. It is
  // the same name the author filter above the board works with.
  const creator = requestAuthorName(request);
  if (creator && creator.toLowerCase() !== String(username || "").toLowerCase()) {
    time.appendChild(
      el("span", fmt(t("requests.byAuthor"), { name: creator }), {
        class: "request-card-author",
      })
    );
  }
  top.appendChild(time);
  open.appendChild(top);

  const title = requestTitle(request);
  open.appendChild(el("span", title, { class: "request-card-title" }));
  if (request.subject && request.subject !== title) {
    open.appendChild(el("span", request.subject, { class: "request-card-subject" }));
  }

  const facts = requestFactsList(request);
  if (facts) open.appendChild(facts);

  // The office's answer, when it is the newest thing on the card: labelled, so
  // the broker reads whose words these are before reading the words.
  if (officeText) {
    // Spans, not divs: the whole card body is one <button>, which may only hold
    // phrasing content.
    const note = el("span", null, { class: "request-card-note" });
    if (unreadOffice) note.classList.add("is-unread");
    const label = el("span", null, { class: "request-card-note-label" });
    const icon = el("span", null, {
      class: "request-card-note-icon",
      "aria-hidden": "true",
    });
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" focusable="false"><path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/></svg>';
    label.appendChild(icon);
    label.appendChild(document.createTextNode(t(officeBadgeKey)));
    note.appendChild(label);
    note.appendChild(
      el(
        "span",
        officeText.length > 120 ? `${officeText.slice(0, 117)}…` : officeText,
        { class: "request-card-note-text" }
      )
    );
    open.appendChild(note);
  }

  open.addEventListener("click", () => openRequestPage(request));
  card.appendChild(open);

  // The link was copied automatically when it was created; this is the manual
  // way back to it from the card if it was lost. It only exists while the
  // request really has an open card-payment link.
  const copyPaymentLink = requestPaymentLinkButton(request);
  if (copyPaymentLink) card.appendChild(copyPaymentLink);

  // Documents are on the card itself: the broker must be able to print an
  // approved file without opening anything. A print that completes the office's
  // set finishes the request, so the board is read again.
  if (Array.isArray(request.documents) && request.documents.length > 0) {
    card.appendChild(
      documentList(request, request.documents, (updated) => {
        // Only a print that FINISHED the request changes the board; an ordinary
        // print keeps its row state ("printed") instead of repainting the card.
        if (requestIsFinished(updated)) void loadRequests({ silent: true });
      })
    );
  }

  // Last, so it is drawn on top of the card's own button (see .request-card-x).
  // A finished card has no X: nothing is left to finish, and the request stays
  // readable from History even after it leaves this tab.
  // A card-paid request must not disappear through the X: the money has to go
  // through the refund workflow first. Once refunded (payment.status is then
  // "refunded") the normal remove action is available again.
  const paidAwaitingRefund =
    request.payment &&
    String(request.payment.status || "").toLowerCase() === "paid";
  if (!finished && !paidAwaitingRefund) card.appendChild(requestDeleteButton(request));

  return card;
}

// The X in the top right corner of every card, as on the office client's email
// cards. It sits OUTSIDE the card's big button, so clicking it can never open
// the card as well. On an APPROVED card it means "move to finished" rather than
// "delete": the policy and its files are the point of the request.
function requestDeleteButton(request) {
  const name = requestTitle(request);
  const actionKey =
    normalizeRequestStatus(request.status) === "approved"
      ? "requests.finish"
      : "requests.delete";
  const button = el("button", "✕", {
    class: "request-card-x",
    type: "button",
    title: t(actionKey),
    "aria-label": `${t(actionKey)}: ${name}`,
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void deleteRequest(request, button);
  });
  return button;
}

// Deleting is the broker's own decision about their own card, and it is not
// reversible: the dialog asks first, in the app's own colours (appConfirm), and
// only then is the request removed - from this list AND from the office
// dashboard, which is told by the server.
//
// The board does not take the server's word for it. The card leaves at once (the
// broker has just confirmed it), but the list is read again straight away and it
// is the LIST that decides what the broker is told: a server that answered but
// removed nothing must not leave the card back on the board under a "deleted"
// toast.
async function deleteRequest(request, button) {
  // An approved request is never deleted: the policy exists and its files are
  // what the broker prints. The same X finishes it instead.
  if (normalizeRequestStatus(request.status) === "approved") {
    return finishRequest(request, button);
  }
  const confirmed = await appConfirm(
    fmt(t("requests.deleteConfirm"), { name: requestTitle(request) }),
    {
      title: t("requests.deleteTitle"),
      confirmLabel: t("requests.delete"),
      danger: true,
    }
  );
  if (!confirmed) return;
  if (button) button.disabled = true;
  try {
    await api(`/client/requests/${request.id}`, { method: "DELETE" });
    // The card goes now instead of after the round trip below: the broker has
    // just confirmed it.
    removeRequest(request.id);
    // The counts in the heading come from the server.
    await loadRequests({ silent: true });
    // The list is the truth, not the answer: a request the server still lists
    // is still there, and its card has just been drawn again.
    if (requestIsListed(request.id)) toast(t("requests.deleteFailed"), "error");
    else toast(t("requests.deleted"), "success");
  } catch (err) {
    console.error("Failed to delete a request:", err);
    if (button) button.disabled = false;
    // The office is filling in the policy that answers it: nothing was removed,
    // and the card can be deleted as soon as the employee finishes. A plain
    // refusal ("not_removed") is the same story with no name to it.
    const busy = err && err.code === "office_busy";
    const refused = err && err.code === "not_removed";
    toast(
      busy
        ? t("requests.deleteOfficeBusy")
        : refused
        ? t("requests.deleteFailed")
        : (err && err.message) || t("requests.deleteFailed"),
      "error"
    );
    if (busy || refused) await loadRequests({ silent: true });
  }
}

/**
 * Move an approved request to the Finished tab (the X on an approved card, or
 * the last office file printed). The server keeps everything; the card simply
 * leaves Ongoing and appears under Finished.
 */
async function finishRequest(request, button) {
  const confirmed = await appConfirm(
    fmt(t("requests.finishConfirm"), { name: requestTitle(request) }),
    {
      title: t("requests.finishTitle"),
      confirmLabel: t("requests.finish"),
    }
  );
  if (!confirmed) return;
  if (button) button.disabled = true;
  try {
    const data = await api(`/client/requests/${request.id}/finish`, {
      method: "POST",
    });
    if (data && data.request) upsertRequest(data.request);
    else removeRequest(request.id);
    toast(t("requests.finishedToast"), "success");
    await loadRequests({ silent: true });
  } catch (err) {
    console.error("Failed to finish a request:", err);
    if (button) button.disabled = false;
    toast((err && err.message) || t("requests.finishFailed"), "error");
  }
}

/** Whether the board still lists this request - as the server last sent it. */
function requestIsListed(id) {
  const key = Number(id);
  if (!Number.isInteger(key)) return false;
  return state.requests.some((entry) => Number(entry.id) === key);
}

/** Drop one request from the page (deleted here, or by the broker's other PC). */
function removeRequest(id) {
  const key = Number(id);
  const before = state.requests.length;
  state.requests = state.requests.filter((entry) => Number(entry.id) !== key);
  if (state.requests.length !== before) refreshCards();
}


// ---------------------------------------------------------------------------
// Automatic printing of approved documents
// ---------------------------------------------------------------------------

/**
 * Print every approved document this computer has not printed yet - once per
 * document, only after the main process reported success (markPrinted in
 * requestPrint.js), and one job at a time so the spooler is never flooded.
 *
 * `requests` is the list to print from. The board passes the ongoing list it is
 * already showing; on the Finished tab it is read separately, because that tab's
 * list holds no approvals that still need printing.
 *
 * @param {Array} [requests]
 */
async function autoPrintPendingDocuments(requests) {
  if (!autoPrintEnabled()) return;
  let source = Array.isArray(requests) ? requests : state.requests;
  if (!Array.isArray(requests) && state.view !== "ongoing") {
    try {
      const data = await api("/client/requests?view=ongoing");
      source = Array.isArray(data.requests) ? data.requests : [];
    } catch (err) {
      console.error("Failed to read the ongoing requests for printing:", err);
      return;
    }
  }
  const owed = documentsAwaitingPrint(source, {
    printed: readPrintedSet(),
    queued: printingNow,
  });
  let finishedAny = false;
  for (const item of owed) {
    const request = source.find((entry) => entry.id === item.requestId);
    const document = request
      ? (request.documents || []).find((entry) => entry.id === item.documentId)
      : null;
    if (!request || !document) continue;
    const printed = await printRequestDocument(request, document, null, null, {
      automatic: true,
    });
    if (!printed) {
      // No printer, or the job was refused: stop here and leave the rest for
      // the next pass instead of hammering a machine that cannot print.
      break;
    }
    // The last office file printed: the approval is done. Silent, because a
    // batch of approvals would otherwise bury the board in toasts.
    const finished = await maybeFinishApprovedRequest(request, { silent: true });
    if (finished) {
      finishedAny = true;
      removeRequest(request.id);
    }
  }
  if (finishedAny) await loadRequests({ silent: true });
}

// ---------------------------------------------------------------------------
// The offline queue
//
// The new-request page keeps a request locally when the connection is down
// (renderer/requestQueue.js); this page delivers what is waiting. A connection
// failure stops the pass (the rest will be tried next time); a refusal from the
// server is logged and the entry dropped after a few attempts, because retrying
// a rejected request for ever would only hide the reason.
// ---------------------------------------------------------------------------

async function flushQueuedRequests() {
  const queue = readRequestQueue();
  if (queue.length === 0) return;
  const left = [];
  for (const entry of queue) {
    try {
      await api("/client/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry.payload),
      });
      logEvent("requests", "a queued request was delivered");
    } catch (err) {
      if (isNetworkError(err)) {
        left.push(entry);
        left.push(...queue.slice(queue.indexOf(entry) + 1));
        break;
      }
      entry.attempts = (Number(entry.attempts) || 0) + 1;
      console.error("A queued request was refused:", err);
      if (entry.attempts < 5) left.push(entry);
      else logEvent("requests", "dropped a queued request the server kept refusing");
    }
  }
  writeRequestQueue(left);
  if (left.length < queue.length) {
    toast(t("requests.form.sent"), "success");
    await loadRequests({ silent: true });
  }
}

// ---------------------------------------------------------------------------
// Live updates
// ---------------------------------------------------------------------------

/**
 * Rebuild only the cards, so a message does not steal the caret from the search
 * field the broker is typing in.
 *
 * The cards already on the board keep their place (their entrance is not
 * replayed), so a live update does not blink the grid. A card that is new to the
 * board still animates in, and the new state of an existing card (an unread ring,
 * a claim badge, a status) is simply there.
 */
function refreshCards() {
  const host = document.getElementById("RequestCardsHost");
  if (!host) {
    render();
    return;
  }
  host.replaceWith(cardsContainer());
}

/**
 * A request changed: a new one arrived, the office answered, it was claimed or
 * decided. The card is rebuilt from the server's payload and shows the new state
 * in place - the board never replays an entrance animation on a change.
 */
function upsertRequest(request) {
  if (!request || !request.id) return;
  const id = Number(request.id);
  // A request that finished leaves Ongoing, and one that is still live leaves
  // the Finished tab. The current tab decides which list it belongs to.
  const belongs =
    state.view === "finished"
      ? requestIsFinished(request)
      : !requestIsFinished(request);
  if (!belongs) {
    removeRequest(id);
    // On the Finished tab this request is not on screen, but it may still owe a
    // print: auto-print reads the ongoing list itself in that case.
    void autoPrintPendingDocuments();
    return;
  }
  const index = state.requests.findIndex((entry) => Number(entry.id) === id);
  if (index >= 0) state.requests[index] = request;
  else state.requests.unshift(request);
  refreshCards();
  void autoPrintPendingDocuments();
}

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
        // Whatever happened while the socket was down is in the database: re-read
        // it, and deliver anything queued in the meantime.
        void loadRequests({ silent: true });
        void flushQueuedRequests();
      }
    },
    onMessage(message) {
      // The card is gone for good: deleted here on another computer, or removed
      // by the server's daily clean-up.
      if (message.type === "request_deleted") {
        removeRequest(message.data && message.data.id);
        return;
      }
      if (message.type === "request_updated" || message.type === "request_new") {
        upsertRequest(message.data);
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function init() {
  renderHeader();
  renderNav();
  // A message from the page that was just left ("request sent", "expired", …).
  const flash = takeFlashToast();
  if (flash) toast(t(flash.key), flash.type || "");
  void loadRequests();
  startAutoRefresh();
  setupRealtime();
  void flushQueuedRequests();
  // A scan the Scan button started that could not be read: the button comes
  // back with the reason (main.js -> ScanFailed).
  if (window.bridge && typeof window.bridge.OnScanFailed === "function") {
    window.bridge.OnScanFailed((payload) => scanReadFailed(payload));
  }

  window.addEventListener("online", () => {
    void flushQueuedRequests();
    void loadRequests({ silent: true });
  });
}

init();
