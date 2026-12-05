"use strict";

// The broker's Requests page.
//
// One tab, one grid: the requests this broker sent, the office's answers and the
// documents those answers carry. Everything the page shows comes from
// GET /client/requests - the server is the source of truth - and the WebSocket
// only says "this one changed" so the page does not have to poll.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const Nav = document.getElementById("Nav");
const LogoutButton = document.getElementById("LogoutButton");
const LangSwitchHost = document.getElementById("LangSwitch");
const AutoPrintInput = document.getElementById("AutoPrintInput");
const ModalBackdrop = document.getElementById("ModalBackdrop");
const Modal = document.getElementById("Modal");
const ModalTitle = document.getElementById("ModalTitle");
const ModalBody = document.getElementById("ModalBody");
const ModalClose = document.getElementById("ModalClose");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

// A request that could not be sent (no connection) is kept here together with
// its ClientMessageId and retried - by this page, on the next launch, and when
// the network comes back. The server treats a repeated ClientMessageId as the
// same request, so a retry can never duplicate it.
const DRAFT_QUEUE_KEY = "queuedRequests";
// Documents already printed automatically on THIS computer. A document is only
// added after the main process reported the job as sent, so a failed print is
// retried instead of being lost.
const PRINTED_KEY = "printedDocuments";
const AUTO_PRINT_KEY = "autoPrintApproved";

const MAX_FILES = MAX_REQUEST_FILES;
const MAX_FILE_BYTES = MAX_REQUEST_FILE_BYTES;
const MIN_FILES = MIN_REQUEST_FILES;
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
let printingNow = new Set();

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
// Rendering: search bar + the two card blocks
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

  const groups = groupRequestCards(matches);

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

  return host;
}


// ---------------------------------------------------------------------------
// One card
// ---------------------------------------------------------------------------

// The client/vehicle facts a request carries. They travel inside the body
// today (see requestFields.js), so they are parsed from it; a value the server
// stores as a field wins when it exists.
function requestInfo(request) {
  const fields = (request && request.fields) || {};
  const parsed = parseBrokerInfo(request && request.body);
  const info = {};
  for (const [key] of REQUEST_INFO_KEYS) {
    const stored = fields[key];
    info[key] =
      stored !== undefined && stored !== null && String(stored).trim() !== ""
        ? String(stored).trim()
        : parsed[key] || "";
  }
  return info;
}

/** The card's heading: the client, then the car, then the blanc. */
function requestTitle(request) {
  const info = requestInfo(request);
  if (info.clientName) return info.clientName;
  const fields = (request && request.fields) || {};
  if (fields.carNumber) return String(fields.carNumber);
  if (fields.blancNumber !== null && fields.blancNumber !== undefined) {
    return `${t("requests.fields.blancNumber")} ${fields.blancNumber}`;
  }
  return (request && request.subject) || t("requests.title");
}

// The office's newest message, when it is the newest thing on the card: it is
// what the broker is waiting for, so the card marks it in its own right.
function officeMessageText(request) {
  const last = request && request.lastMessage;
  if (!last || last.direction !== "employee") return "";
  return String(last.text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function requestCard(request) {
  const status = normalizeRequestStatus(request.status);
  const card = el("div", null, { class: `request-card is-${status}` });

  const open = el("button", null, { class: "request-card-open", type: "button" });

  // The office's answer is the reason the broker opens this page: the card is
  // lifted out of the dimmed "awaiting approval" look and gets its own badge and
  // note, so a reply can never be mistaken for the broker's own message.
  const officeText = officeMessageText(request);
  const officeBadgeKey = officeText ? requestOfficeBadgeKey(request) : "";
  const unreadOffice = officeBadgeKey === "requests.unreadOfficeMessage";
  if (officeText) {
    card.classList.add("has-office-message");
    if (unreadOffice) card.classList.add("has-unread-office-message");
  }

  // Status badge on the left, together with the office badge - never instead of
  // it: an approved request that has been answered is both.
  const top = el("div", null, { class: "request-card-top" });
  const badge = el("span", null, { class: "request-badge" });
  badge.appendChild(el("span", null, { class: "request-badge-dot" }));
  badge.appendChild(document.createTextNode(t(requestStatusKey(request.status))));
  if (status === "approved") badge.classList.add("is-approved");
  if (status === "rejected") badge.classList.add("is-rejected");
  top.appendChild(badge);
  if (officeText) {
    const officeBadge = el("span", null, { class: "request-badge is-office" });
    officeBadge.appendChild(el("span", null, { class: "request-badge-dot" }));
    officeBadge.appendChild(document.createTextNode(t(officeBadgeKey)));
    top.appendChild(officeBadge);
  }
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

  open.addEventListener("click", () => openDetails(request));
  card.appendChild(open);

  // Documents are on the card itself: the broker must be able to print an
  // approved file without opening anything.
  if (Array.isArray(request.documents) && request.documents.length > 0) {
    card.appendChild(documentList(request, request.documents));
  }

  return card;
}

// The handful of values an employee needs at a glance, as small chips. Only
// what the broker actually sent is listed.
function requestFactsList(request) {
  const fields = (request && request.fields) || {};
  const rows = [
    ["requests.fields.blancNumber", fields.blancNumber],
    ["requests.fields.carNumber", fields.carNumber],
    ["requests.fields.vehicleType", fields.vehicleType],
    [
      "requests.fields.startDate",
      fields.startDate ? requestDayDisplay(fields.startDate) : "",
    ],
    ["requests.fields.duration", fields.duration],
  ];
  const filled = rows.filter(
    ([, value]) => value !== null && value !== undefined && value !== ""
  );
  if (filled.length === 0) return null;

  const list = el("dl", null, { class: "request-facts" });
  for (const [key, value] of filled) {
    const fact = el("div", null, { class: "request-fact" });
    fact.appendChild(el("dt", t(key)));
    fact.appendChild(el("dd", String(value)));
    list.appendChild(fact);
  }
  return list;
}

/**
 * The files of a request: icon + name + size, and the row prints the document.
 * A row shows its own state (printing / printed / failed) because printing is
 * silent - there is no dialog to close.
 */
function documentList(request, documents) {
  const list = el("ul", null, { class: "request-documents" });
  for (const document of documents) {
    const kind = documentKind(document.mimeType, document.filename);
    const row = el("button", null, { class: "doc-row", type: "button" });
    row.dataset.kind = kind;
    row.title = `${document.filename} - ${t("requests.print")}`;

    const icon = el("span", null, { class: "doc-icon" });
    icon.innerHTML = documentIconSvg(kind);
    row.appendChild(icon);
    row.appendChild(el("span", document.filename, { class: "doc-name" }));
    row.appendChild(el("span", formatFileSize(document.size), { class: "doc-size" }));

    const printState = el("span", null, { class: "doc-state" });
    row.appendChild(printState);

    row.addEventListener("click", (event) => {
      event.stopPropagation();
      void printRequestDocument(request, document, row, printState);
    });

    list.appendChild(row);
  }
  return list;
}


// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

/**
 * Fetch the bytes of one document and print it silently on the default printer.
 *
 * @param {Object} request
 * @param {Object} document
 * @param {HTMLElement|null} row
 * @param {HTMLElement|null} stateNode
 * @param {{automatic?: boolean}} [options]
 * @returns {Promise<boolean>} whether the job reached the printer
 */
async function printRequestDocument(request, document, row, stateNode, options = {}) {
  const key = documentPrintKey(request.id, document.id);
  if (printingNow.has(key)) return false;
  printingNow.add(key);
  if (row) row.disabled = true;
  if (stateNode) {
    stateNode.className = "doc-state is-printing";
    stateNode.textContent = t("requests.printing");
  }

  try {
    const data = await api(`/client/requests/${request.id}/documents/${document.id}`);
    const file = data && data.document;
    if (!file) throw new Error("The document could not be read");

    if (!window.bridge || typeof window.bridge.PrintDocument !== "function") {
      throw new Error("Printing is not available in this build");
    }
    const result = await window.bridge.PrintDocument({
      filename: file.filename || document.filename,
      mimeType: file.mimeType || document.mimeType,
      base64: file.base64,
    });
    if (!result || !result.ok) {
      const reason =
        result && result.code === "no-printer"
          ? t("requests.noPrinter")
          : fmt(t("requests.printFailed"), {
              reason: (result && result.error) || t("serverError"),
            });
      throw new Error(reason);
    }

    if (stateNode) {
      stateNode.className = "doc-state is-printed";
      stateNode.textContent = t("requests.printed");
    }
    markPrinted(request.id, document.id);
    if (!options.automatic) toast(t("requests.printed"), "success");
    return true;
  } catch (err) {
    console.error("Failed to print a document:", err);
    if (stateNode) {
      stateNode.className = "doc-state is-failed";
      stateNode.textContent = t("requests.printFailed").replace("{reason}", "").trim();
      stateNode.title = (err && err.message) || String(err);
    }
    if (!options.automatic) toast((err && err.message) || t("serverError"), "error");
    return false;
  } finally {
    printingNow.delete(key);
    if (row) row.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Automatic printing of approved documents
// ---------------------------------------------------------------------------

function readPrintedSet() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRINTED_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function writePrintedSet(set) {
  try {
    // The list only ever grows; keep the newest 500 ids so it stays small.
    const values = Array.from(set).slice(-500);
    localStorage.setItem(PRINTED_KEY, JSON.stringify(values));
  } catch {
    // storage full/blocked: automatic printing repeats next launch, which is
    // better than losing an approval
  }
}

function markPrinted(requestId, documentId) {
  const set = readPrintedSet();
  set.add(documentPrintKey(requestId, documentId));
  writePrintedSet(set);
}

/**
 * Print every approved document this computer has not printed yet - once per
 * document, only after the main process reported success (markPrinted), and
 * one job at a time so the spooler is never flooded.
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
// Modal plumbing
// ---------------------------------------------------------------------------

function openModal(title, body) {
  ModalTitle.textContent = title;
  ModalBody.replaceChildren(body);
  ModalBackdrop.classList.remove("hidden");
  const focusable = ModalBody.querySelector("input, textarea, button");
  if (focusable) focusable.focus();
}

function closeModal() {
  // A calendar opened from a date field inside the modal would otherwise stay
  // on the screen after the form is gone: close every field first, then drop
  // the hidden popups they leave behind.
  for (const field of Array.from(ModalBody.querySelectorAll(".date-field"))) {
    if (typeof field.close === "function") field.close();
  }
  for (const popup of Array.from(document.querySelectorAll(".date-field-popup"))) {
    if (popup.hidden && popup.parentNode) popup.parentNode.removeChild(popup);
  }
  ModalBackdrop.classList.add("hidden");
  ModalBody.replaceChildren();
}

ModalClose.addEventListener("click", closeModal);
ModalBackdrop.addEventListener("click", (event) => {
  if (event.target === ModalBackdrop) closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  // The calendar popup closes itself first; Escape must not also throw away the
  // whole form.
  if (document.querySelector(".date-field-popup:not([hidden])")) return;
  if (!ModalBackdrop.classList.contains("hidden")) closeModal();
});

// ---------------------------------------------------------------------------
// Request details: the conversation, the files, a reply and "cancel request"
// ---------------------------------------------------------------------------

async function openDetails(request) {
  let full = request;
  try {
    // The list payload carries the newest message; the details add the whole
    // conversation.
    const data = await api(`/client/requests/${request.id}`);
    full = data.request || request;
    // The office's answer has been read now; this clears its unread marker.
    if (full.unreadForBroker) {
      api(`/client/requests/${request.id}/seen`, { method: "POST" }).catch(() => {});
    }
  } catch (err) {
    console.warn("Failed to load the whole conversation:", err);
  }

  const body = el("div", null, { class: "details" });

  // Status and who handled it.
  const head = el("div", null, { class: "details-head" });
  const badge = el("span", null, { class: "request-badge" });
  badge.appendChild(el("span", null, { class: "request-badge-dot" }));
  badge.appendChild(document.createTextNode(t(requestStatusKey(full.status))));
  if (full.status === "approved") badge.classList.add("is-approved");
  if (full.status === "rejected") badge.classList.add("is-rejected");
  head.appendChild(badge);
  head.appendChild(el("div", null, { class: "spacer" }));
  if (full.handledByName) {
    head.appendChild(el("span", full.handledByName, { class: "muted" }));
  }
  body.appendChild(head);

  const fields = full.fields || {};
  const info = requestInfo(full);

  // Client and vehicle: what the car is, who owns it and what it looks like.
  // These are optional on the broker's form, so a missing value is quiet.
  body.appendChild(el("h3", t("requests.fields.infoTitle")));
  const infoList = el("dl", null, { class: "request-field-list" });
  for (const definition of REQUEST_INFO_FIELDS) {
    infoList.appendChild(el("dt", t(definition.labelKey)));
    const value = info[definition.key];
    const dd = el("dd", value || t("requests.fields.notProvided"));
    if (!value) dd.classList.add("is-quiet");
    infoList.appendChild(dd);
  }
  body.appendChild(infoList);

  // Policy details, with what the broker did not send marked in red: those are
  // required on its form, so a gap means the request predates the change.
  const policyRows = [
    ["requests.fields.carNumber", fields.carNumber],
    ["requests.fields.blancNumber", fields.blancNumber],
    ["requests.fields.vehicleType", fields.vehicleType],
    [
      "requests.fields.startDate",
      fields.startDate ? requestDayDisplay(fields.startDate) : "",
    ],
    ["requests.fields.duration", fields.duration],
  ];
  // Older requests may still carry the two fields the form no longer asks for.
  if (fields.policyNumber) {
    policyRows.push(["requests.fields.policyNumber", fields.policyNumber]);
  }
  if (fields.currency) {
    policyRows.push(["requests.fields.currency", fields.currency]);
  }

  body.appendChild(el("h3", t("requests.fields.title")));
  const fieldList = el("dl", null, { class: "request-field-list" });
  for (const [key, value] of policyRows) {
    fieldList.appendChild(el("dt", t(key)));
    const filled = value !== null && value !== undefined && value !== "";
    const dd = el("dd", filled ? String(value) : t("requests.fields.notProvided"));
    if (!filled) dd.classList.add("missing");
    fieldList.appendChild(dd);
  }
  body.appendChild(fieldList);

  // Files: the broker's own and the office's, all printable.
  body.appendChild(el("h3", t("requests.documents")));
  if ((full.documents || []).length === 0) {
    body.appendChild(el("p", t("requests.noDocuments"), { class: "doc-empty" }));
  } else {
    body.appendChild(documentList(full, full.documents));
  }


  // Conversation, oldest first.
  const messages = Array.isArray(full.messages)
    ? full.messages
    : full.lastMessage
      ? [full.lastMessage]
      : [];
  if (messages.length > 0) {
    const list = el("ul", null, { class: "conversation" });
    for (const message of messages) {
      // The broker's opening message carries the client info block, which is
      // already shown above: only its own words belong in the conversation.
      const text =
        message.direction === "client"
          ? requestMessageText(message.text)
          : message.text || "";
      if (!text) continue;
      const item = el("li", null, {
        class: message.direction === "employee" ? "is-employee" : "",
      });
      const who =
        message.direction === "employee"
          ? `${t("requests.office")}${message.author ? ` · ${message.author}` : ""}`
          : t("requests.you");
      item.appendChild(
        el("span", `${who} · ${formatDateTime(message.at)}`, { class: "meta" })
      );
      item.appendChild(document.createTextNode(text));
      list.appendChild(item);
    }
    body.appendChild(list);
  }

  // Reply, unless the request was withdrawn.
  if (full.status !== "cancelled") {
    const replyRow = el("div", null, { class: "reply-row" });
    const replyInput = el("input", null, {
      type: "text",
      placeholder: t("requests.replyPlaceholder"),
      "aria-label": t("requests.replyPlaceholder"),
    });
    const replyButton = el("button", t("requests.sendMessage"), { type: "button" });
    const sendReply = async () => {
      const text = replyInput.value.trim();
      if (!text) return;
      replyButton.disabled = true;
      try {
        await api(`/client/requests/${full.id}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        replyInput.value = "";
        toast(t("requests.messageSent"), "success");
        await loadRequests({ silent: true });
        closeModal();
      } catch (err) {
        toast((err && err.message) || t("requests.messageFailed"), "error");
      } finally {
        replyButton.disabled = false;
      }
    };
    replyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") void sendReply();
    });
    replyButton.addEventListener("click", () => void sendReply());
    replyRow.appendChild(replyInput);
    replyRow.appendChild(replyButton);
    body.appendChild(replyRow);
  }

  // Cancel: only while the office has not decided.
  const actions = el("div", null, { class: "details-actions" });
  actions.appendChild(el("span"));
  if (full.status === "pending") {
    const cancelButton = el("button", t("requests.cancelRequest"), {
      class: "danger",
      type: "button",
    });
    cancelButton.addEventListener("click", async () => {
      if (!window.confirm(t("requests.cancelConfirm"))) return;
      cancelButton.disabled = true;
      try {
        await api(`/client/requests/${full.id}/cancel`, { method: "POST" });
        closeModal();
        await loadRequests({ silent: true });
      } catch (err) {
        cancelButton.disabled = false;
        toast((err && err.message) || t("requests.cancelFailed"), "error");
      }
    });
    actions.appendChild(cancelButton);
  }
  body.appendChild(actions);

  openModal(requestTitle(full), body);
}


// ---------------------------------------------------------------------------
// New request
// ---------------------------------------------------------------------------

// Files are read here (not through a bridge): the renderer can read a picked
// file with FileReader, which keeps the main process out of it entirely.
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read "${file.name}"`));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve({
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        base64: comma >= 0 ? result.slice(comma + 1) : result,
      });
    };
    reader.readAsDataURL(file);
  });
}

function openNewRequest() {
  const form = el("form", null, { class: "request-form", autocomplete: "off" });
  const errorLine = el("p", null, { class: "form-error", role: "alert" });

  // Everything the form collects, keyed by the names in requestFields.js, plus
  // the field wrappers so a failed check can outline the right one.
  const fieldNodes = {};
  const controls = {};
  let messageInput = null;
  let dropArea = null;

  function readValues() {
    const values = {};
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      values[definition.key] = control ? String(control.value || "").trim() : "";
    }
    values.message = messageInput ? messageInput.value.trim() : "";
    return values;
  }

  function formSection(title, hint) {
    const section = el("div", null, { class: "form-section" });
    const head = el("div", null, { class: "form-section-head" });
    head.appendChild(el("h3", title));
    section.appendChild(head);
    if (hint) section.appendChild(el("p", hint, { class: "form-hint" }));
    return section;
  }

  function addField(definition, grid) {
    const field = el("div", null, {
      class: `field${definition.required ? " is-required" : ""}`,
    });
    const id = `New-${definition.key}`;
    const label = el("label", t(definition.labelKey), { for: id });
    if (definition.required) {
      label.appendChild(el("span", "*", { class: "required-mark", "aria-hidden": "true" }));
    }
    field.appendChild(label);

    let control;
    if (definition.type === "select") {
      control = el("select", null, { id });
      control.appendChild(el("option", "—", { value: "" }));
      for (const option of definition.options) {
        control.appendChild(el("option", option, { value: option }));
      }
    } else if (definition.type === "date") {
      // The employee client's own calendar (renderer/dateField.js): dd/mm/yyyy
      // on screen, an ISO day through `.value`.
      control = createDateField({ mode: "date", id });
    } else {
      const attrs = { id, autocomplete: definition.autocomplete || "off" };
      if (definition.type === "number") {
        attrs.type = "number";
        attrs.inputmode = "numeric";
        attrs.min = "1";
      } else {
        attrs.type = "text";
      }
      if (definition.maxLength) attrs.maxlength = String(definition.maxLength);
      control = el("input", null, attrs);
    }

    field.appendChild(control);
    grid.appendChild(field);
    fieldNodes[definition.key] = field;
    controls[definition.key] = control;
  }

  function setInvalid(key, invalid) {
    const field = fieldNodes[key];
    if (field) field.classList.toggle("is-invalid", invalid);
    const control = controls[key];
    if (control && control.setAttribute) {
      if (invalid) control.setAttribute("aria-invalid", "true");
      else control.removeAttribute("aria-invalid");
    }
  }

  function clearInvalid() {
    for (const key of Object.keys(fieldNodes)) setInvalid(key, false);
    if (dropArea) dropArea.classList.remove("is-invalid");
  }

  // --- Client and vehicle -------------------------------------------------
  const infoSection = formSection(t("requests.fields.infoTitle"));
  const infoGrid = el("div", null, { class: "form-grid" });
  for (const definition of REQUEST_INFO_FIELDS) addField(definition, infoGrid);
  infoSection.appendChild(infoGrid);
  form.appendChild(infoSection);

  // --- Policy details -----------------------------------------------------
  // The same values the office form offers, so nothing has to be mapped there.
  const policySection = formSection(t("requests.fields.title"), t("requests.fields.hint"));
  policySection.appendChild(
    el("p", t("requests.form.requiredHint"), { class: "form-hint required-hint" })
  );
  const policyGrid = el("div", null, { class: "form-grid" });
  for (const definition of REQUEST_POLICY_FIELDS) addField(definition, policyGrid);
  policySection.appendChild(policyGrid);

  // The subject is composed, never typed: show exactly what the office will see.
  const subjectPreview = el("p", null, { class: "subject-preview", "aria-live": "polite" });
  policySection.appendChild(subjectPreview);
  form.appendChild(policySection);

  function refreshSubject() {
    const values = readValues();
    // Nothing to preview until the three values the subject is made of exist;
    // an empty "Subject:" line reading "Duration: , Starting Date: , …" would
    // only look broken.
    const complete = ["duration", "startDate", "blancNumber"].every(
      (key) => String(values[key] || "").trim() !== ""
    );
    subjectPreview.textContent = complete
      ? fmt(t("requests.form.subjectPreview"), { subject: buildRequestSubject(values) })
      : "";
    subjectPreview.classList.toggle("is-empty", !complete);
  }
  form.addEventListener("input", refreshSubject);
  form.addEventListener("change", refreshSubject);


  // --- Files (at least one) -----------------------------------------------
  const filesSection = formSection(
    t("requests.form.files"),
    t("requests.form.filesNote")
  );
  filesSection.classList.add("form-section-files");
  const fileCounter = el("span", null, { class: "files-counter" });
  const filesHead = filesSection.querySelector(".form-section-head");
  if (filesHead) filesHead.appendChild(fileCounter);

  const fileInput = el("input", null, {
    id: "NewFiles",
    type: "file",
    multiple: "multiple",
    hidden: "hidden",
  });

  dropArea = el("div", null, { class: "drop-area", role: "button", tabindex: "0" });
  const dropIcon = el("span", null, { class: "drop-icon", "aria-hidden": "true" });
  dropIcon.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M12 16V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/></svg>';
  dropArea.appendChild(dropIcon);
  dropArea.appendChild(el("span", t("requests.form.dropTitle"), { class: "drop-title" }));
  dropArea.appendChild(
    el(
      "span",
      fmt(t("requests.form.dropHint"), {
        n: MIN_FILES,
        max: MAX_FILES,
        size: Math.round(MAX_FILE_BYTES / (1024 * 1024)),
      }),
      { class: "drop-hint" }
    )
  );
  const fileList = el("ul", null, { class: "form-files drop-files" });
  dropArea.appendChild(fileList);

  const pickedFiles = [];

  function updateFileState() {
    fileCounter.textContent = `${pickedFiles.length} / ${MAX_FILES}`;
    dropArea.classList.toggle("has-files", pickedFiles.length > 0);
    if (pickedFiles.length > 0) dropArea.classList.remove("is-invalid");
  }

  function renderPickedFiles() {
    fileList.replaceChildren();
    pickedFiles.forEach((file, index) => {
      const item = el("li");
      const kind = documentKind(file.mimeType, file.filename);
      item.dataset.kind = kind;
      const icon = el("span", null, { class: "doc-icon" });
      icon.innerHTML = documentIconSvg(kind);
      item.appendChild(icon);
      item.appendChild(el("span", file.filename, { class: "doc-name" }));
      item.appendChild(el("span", formatFileSize(file.size), { class: "doc-size" }));
      const remove = el("button", "✕", {
        class: "drop-remove",
        type: "button",
        title: t("requests.form.removeFile"),
        "aria-label": `${t("requests.form.removeFile")}: ${file.filename}`,
      });
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        pickedFiles.splice(index, 1);
        renderPickedFiles();
      });
      item.appendChild(remove);
      fileList.appendChild(item);
    });
    updateFileState();
  }

  async function addFiles(files) {
    errorLine.textContent = "";
    // Captured before the first await, so clearing the input cannot empty it.
    for (const file of Array.from(files || [])) {
      if (pickedFiles.length >= MAX_FILES) {
        errorLine.textContent = fmt(t("requests.form.tooManyFiles"), { n: MAX_FILES });
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        errorLine.textContent = fmt(t("requests.form.fileTooBig"), {
          name: file.name,
          size: Math.round(MAX_FILE_BYTES / (1024 * 1024)),
        });
        continue;
      }
      try {
        pickedFiles.push(await readFileAsBase64(file));
      } catch (err) {
        errorLine.textContent = (err && err.message) || String(err);
      }
    }
    renderPickedFiles();
  }

  dropArea.addEventListener("click", (event) => {
    // The remove buttons live inside the drop area: they are not a request to
    // open the file picker.
    if (event.target.closest(".form-files")) return;
    fileInput.click();
  });
  dropArea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });
  for (const name of ["dragenter", "dragover"]) {
    dropArea.addEventListener(name, (event) => {
      event.preventDefault();
      dropArea.classList.add("is-dragover");
    });
  }
  for (const name of ["dragleave", "dragend"]) {
    dropArea.addEventListener(name, () => dropArea.classList.remove("is-dragover"));
  }
  dropArea.addEventListener("drop", (event) => {
    event.preventDefault();
    dropArea.classList.remove("is-dragover");
    void addFiles(event.dataTransfer ? event.dataTransfer.files : null);
  });
  fileInput.addEventListener("change", () => {
    void addFiles(fileInput.files);
    fileInput.value = "";
  });

  filesSection.appendChild(dropArea);
  filesSection.appendChild(fileInput);
  updateFileState();

  // --- Files + message, side by side --------------------------------------
  // Both are optional-but-bulky, so they share a row: the form then fits on a
  // normal screen without scrolling.
  const messageSection = el("div", null, { class: "form-section form-section-message" });
  const messageHead = el("div", null, { class: "form-section-head" });
  messageHead.appendChild(el("h3", t("requests.form.message")));
  messageHead.appendChild(
    el("span", t("requests.form.messageOptional"), { class: "optional-mark" })
  );
  messageSection.appendChild(messageHead);

  const messageField = el("div", null, { class: "field wide" });
  messageInput = el("textarea", null, {
    id: "NewMessage",
    maxlength: "5000",
    rows: "3",
    placeholder: t("requests.form.messagePlaceholder"),
    "aria-label": t("requests.form.message"),
  });
  messageField.appendChild(messageInput);
  messageSection.appendChild(messageField);

  const fileRow = el("div", null, { class: "form-pair" });
  fileRow.appendChild(filesSection);
  fileRow.appendChild(messageSection);
  form.appendChild(fileRow);

  // --- Actions ------------------------------------------------------------
  form.appendChild(errorLine);
  const actions = el("div", null, { class: "form-actions" });
  const cancelButton = el("button", t("cancel"), { class: "secondary", type: "button" });
  cancelButton.addEventListener("click", closeModal);
  const sendButton = el("button", t("requests.form.send"), { type: "submit" });
  actions.appendChild(cancelButton);
  actions.appendChild(sendButton);
  form.appendChild(actions);

  function describeError(error) {
    const values = Object.assign({}, error.values || {});
    if (error.labelKey) values.field = t(error.labelKey);
    return fmt(t(error.messageKey), values);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorLine.textContent = "";
    clearInvalid();

    const values = readValues();
    const errors = validateRequestValues(values, pickedFiles);
    if (errors.length > 0) {
      for (const error of errors) {
        if (error.key === "documents") {
          dropArea.classList.add("is-invalid");
          continue;
        }
        setInvalid(error.key, true);
      }
      errorLine.textContent = describeError(errors[0]);
      const first = errors[0];
      const target =
        first.key === "documents" ? dropArea : controls[first.key] || dropArea;
      if (target && typeof target.focus === "function") target.focus();
      return;
    }

    const payload = buildRequestPayload(values, pickedFiles);
    // The server answers a repeated id with the request it already stored, so a
    // retry after a dropped answer can never create a second request.
    payload.clientMessageId = `req-${Date.now().toString(36)}-${Math.random()
      .toString(16)
      .slice(2, 8)}`;

    sendButton.disabled = true;
    sendButton.textContent = t("requests.form.sending");
    const result = await submitRequest(payload);
    if (result.ok) {
      closeModal();
      toast(
        result.queued ? t("requests.form.queued") : t("requests.form.sent"),
        result.queued ? "" : "success"
      );
      await loadRequests({ silent: true });
      return;
    }
    sendButton.disabled = false;
    sendButton.textContent = t("requests.form.send");
    errorLine.textContent = result.error;
  });

  refreshSubject();
  openModal(t("requests.new"), form);
}


// ---------------------------------------------------------------------------
// Sending, and the offline queue
//
// A request is only ever "sent" when the server answered. If the connection
// fails, the whole payload is kept here (with its ClientMessageId) and retried -
// so a broker on a dead link does not have to type anything again, and the
// server can never end up with two copies of the same request.
// ---------------------------------------------------------------------------

function isNetworkError(err) {
  if (!err) return false;
  if (err.status) return false;
  return err instanceof TypeError || err.name === "AbortError";
}

async function submitRequest(payload) {
  try {
    await api("/client/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: true };
  } catch (err) {
    if (isNetworkError(err)) {
      // A request carries at least one file now, so the local copy can be large:
      // say so instead of promising a delivery that will never happen.
      if (!queueRequest(payload)) {
        return { ok: false, error: t("requests.form.queueFailed") };
      }
      logEvent("requests", "queued a request while the connection was down");
      return { ok: true, queued: true };
    }
    console.error("The request was refused:", err);
    return { ok: false, error: (err && err.message) || t("serverError") };
  }
}

function readQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_QUEUE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(list) {
  try {
    localStorage.setItem(DRAFT_QUEUE_KEY, JSON.stringify(list.slice(-20)));
    return true;
  } catch {
    // Storage full or blocked: the caller must tell the broker the request was
    // not kept, instead of pretending it will be sent later.
    return false;
  }
}

function queueRequest(payload) {
  const queue = readQueue();
  queue.push({ payload, attempts: 0, queuedAt: Date.now() });
  return writeQueue(queue);
}

// Try every queued request once. A connection failure stops the pass (the rest
// will be tried next time); a refusal from the server is logged and the entry is
// dropped after a few attempts, because retrying a rejected request forever
// would only hide the reason.
async function flushQueuedRequests() {
  const queue = readQueue();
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
  writeQueue(left);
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

