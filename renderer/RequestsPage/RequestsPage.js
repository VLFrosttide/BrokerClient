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
const AutoPrintInput = document.getElementById("AutoPrintInput");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

const REQUEST_PAGE = "renderer/RequestPage/RequestPage.html";
const AUTO_PRINT_KEY = "autoPrintApproved";
const REFRESH_MS = 60000;

// The list as the server last sent it, plus what the broker typed.
const state = {
  requests: [],
  counts: { pending: 0, approved: 0, rejected: 0, cancelled: 0, total: 0 },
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

  AutoPrintInput.checked = autoPrintEnabled();
  const label = AutoPrintInput.closest(".auto-print");
  if (label) {
    label.title = t("requests.autoPrintHint");
    label.classList.toggle("on", AutoPrintInput.checked);
  }
}

function renderNav() {
  const button = el("button", t("requests.title"), {
    class: "nav-btn active",
    type: "button",
  });
  Nav.replaceChildren(button);
}

LogoutButton.addEventListener("click", () => logout());

AutoPrintInput.addEventListener("change", () => {
  try {
    localStorage.setItem(AUTO_PRINT_KEY, AutoPrintInput.checked ? "1" : "0");
  } catch {
    // storage blocked: the switch still works for this session
  }
  const label = AutoPrintInput.closest(".auto-print");
  if (label) label.classList.toggle("on", AutoPrintInput.checked);
  if (AutoPrintInput.checked) {
    toast(t("requests.autoPrintHint"));
    void autoPrintPendingDocuments();
  }
});

function autoPrintEnabled() {
  return localStorage.getItem(AUTO_PRINT_KEY) === "1";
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
    const data = await api("/client/requests");
    state.requests = Array.isArray(data.requests) ? data.requests : [];
    state.counts = data.counts || state.counts;
    state.error = "";
  } catch (err) {
    console.error("Failed to load the requests:", err);
    state.error = (err && err.message) || t("serverError");
  } finally {
    state.loading = false;
    render();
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

// ---------------------------------------------------------------------------
// Rendering: search bar + the card blocks
// ---------------------------------------------------------------------------

function render() {
  renderHeader();
  renderNav();

  const toolbar = el("div", null, { class: "page-head" });
  const heading = el("div", null, { class: "page-heading" });
  heading.appendChild(el("h2", t("requests.title")));
  const countPending = Number(state.counts.pending) || 0;
  if (countPending > 0) {
    heading.appendChild(
      el("span", `${countPending} ${t("requests.status.pending").toLowerCase()}`, {
        class: "count-chip",
      })
    );
  }
  toolbar.appendChild(heading);
  toolbar.appendChild(el("div", null, { class: "spacer" }));

  const newButton = el("button", null, { type: "button", class: "primary-action" });
  const plus = el("span", null, { class: "btn-icon", "aria-hidden": "true" });
  plus.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M12 5v14M5 12h14"/></svg>';
  newButton.appendChild(plus);
  newButton.appendChild(document.createTextNode(t("requests.new")));
  newButton.addEventListener("click", openNewRequest);
  toolbar.appendChild(newButton);

  const layout = el("div", null, { class: "requests-layout" });
  layout.appendChild(searchBar());
  layout.appendChild(cardsContainer());

  Content.replaceChildren(toolbar, layout);

  // Keep the auto-print switch in step with what is stored.
  AutoPrintInput.checked = autoPrintEnabled();
  const label = AutoPrintInput.closest(".auto-print");
  if (label) label.classList.toggle("on", AutoPrintInput.checked);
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


function cardsContainer() {
  const host = el("div", null, { id: "RequestCardsHost" });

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

  const searching = requestsSearchTokens(state.query).length > 0;
  const matches = searching
    ? state.requests.filter((request) => requestMatchesSearch(request, state.query))
    : state.requests;

  if (searching && matches.length === 0) {
    host.appendChild(
      emptyState(fmt(t("requests.searchNoResults"), { q: state.query.trim() }), "search")
    );
    return host;
  }
  if (state.requests.length === 0) {
    host.appendChild(emptyState(t("requests.empty"), "empty"));
    return host;
  }

  // A rejected request can only be corrected for two hours (see
  // requestsStatus.js). After that it is no longer work, so it leaves the grid
  // for its own block at the bottom - still visible, because a card that just
  // disappears would make the broker think the request was lost.
  const now = Date.now();
  const { live, stale } = splitStaleRequests(matches, { now });
  const groups = groupRequestCards(live);

  // Answered requests first: they carry what the broker came for.
  if (groups.decided.length > 0) {
    const grid = el("div", null, { class: "request-cards" });
    for (const request of groups.decided) grid.appendChild(requestCard(request));
    host.appendChild(grid);
  }

  // Awaiting approval: parked underneath, dimmed and dashed ("low priority").
  if (groups.pending.length > 0) {
    const block = el("div", null, { class: "requests-pending" });
    block.appendChild(
      el("h3", t("requests.pendingSection"), { class: "request-block-heading" })
    );
    const grid = el("div", null, { class: "request-cards" });
    for (const request of groups.pending) grid.appendChild(requestCard(request));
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
    for (const request of stale) grid.appendChild(requestCard(request));
    block.appendChild(grid);
    host.appendChild(block);
  }

  return host;
}


// ---------------------------------------------------------------------------
// One card - it only opens the request's page
// ---------------------------------------------------------------------------

function requestCard(request) {
  const status = normalizeRequestStatus(request.status);
  const stale = isStaleRequest(request);
  const card = el("div", null, {
    class: `request-card is-${status}${stale ? " is-stale" : ""}`,
  });

  const open = el("button", null, { class: "request-card-open", type: "button" });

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
  top.appendChild(requestStatusBadges(request));
  top.appendChild(el("span", null, { class: "spacer" }));

  const time = el("span", null, { class: "request-card-time" });
  time.appendChild(el("span", formatDateTime(request.createdAt || request.updatedAt)));
  if (request.handledByName) time.appendChild(el("span", request.handledByName));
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

  // Documents are on the card itself: the broker must be able to print an
  // approved file without opening anything.
  if (Array.isArray(request.documents) && request.documents.length > 0) {
    card.appendChild(documentList(request, request.documents));
  }

  // Last, so it is drawn on top of the card's own button (see .request-card-x).
  card.appendChild(requestDeleteButton(request));

  return card;
}

// The X in the top right corner of every card, as on the office client's email
// cards. It sits OUTSIDE the card's big button, so clicking it can never open
// the card as well.
function requestDeleteButton(request) {
  const name = requestTitle(request);
  const button = el("button", "✕", {
    class: "request-card-x",
    type: "button",
    title: t("requests.delete"),
    "aria-label": `${t("requests.delete")}: ${name}`,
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
async function deleteRequest(request, button) {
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
    toast(t("requests.deleted"), "success");
    // The counts in the heading come from the server.
    await loadRequests({ silent: true });
  } catch (err) {
    console.error("Failed to delete a request:", err);
    if (button) button.disabled = false;
    toast((err && err.message) || t("requests.deleteFailed"), "error");
  }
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
 */
async function autoPrintPendingDocuments() {
  if (!autoPrintEnabled()) return;
  const owed = documentsAwaitingPrint(state.requests, {
    printed: readPrintedSet(),
    queued: printingNow,
  });
  for (const item of owed) {
    const request = state.requests.find((entry) => entry.id === item.requestId);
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
  }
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

// Rebuild only the cards, so a message does not steal the caret from the search
// field the broker is typing in.
function refreshCards() {
  const host = document.getElementById("RequestCardsHost");
  if (host) host.replaceWith(cardsContainer());
  else render();
}

function upsertRequest(request) {
  if (!request || !request.id) return;
  const index = state.requests.findIndex((entry) => entry.id === request.id);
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

  window.addEventListener("online", () => {
    void flushQueuedRequests();
    void loadRequests({ silent: true });
  });
}

init();

