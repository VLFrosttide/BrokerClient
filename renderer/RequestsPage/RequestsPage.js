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

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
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
    class: "secondary nav-btn active",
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
  toolbar.appendChild(el("h2", t("requests.title")));
  const countPending = Number(state.counts.pending) || 0;
  if (countPending > 0) {
    toolbar.appendChild(
      el("span", `${countPending} ${t("requests.status.pending").toLowerCase()}`, {
        class: "muted",
      })
    );
  }
  const spacer = el("div", null, { class: "spacer" });
  toolbar.appendChild(spacer);
  const newButton = el("button", t("requests.new"), { type: "button" });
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
  wrapper.appendChild(field);
  return wrapper;
}

function cardsContainer() {
  const host = el("div", null, { id: "RequestCardsHost" });

  if (state.loading) {
    host.appendChild(el("p", t("loading"), { class: "muted" }));
    return host;
  }
  if (state.error) {
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => void loadRequests());
    const message = el("p", state.error, { class: "muted" });
    host.appendChild(message);
    host.appendChild(retry);
    return host;
  }

  const searching = requestsSearchTokens(state.query).length > 0;
  const matches = searching
    ? state.requests.filter((request) => requestMatchesSearch(request, state.query))
    : state.requests;

  if (searching && matches.length === 0) {
    host.appendChild(
      el("p", fmt(t("requests.searchNoResults"), { q: state.query.trim() }), {
        class: "muted",
      })
    );
    return host;
  }
  if (state.requests.length === 0) {
    host.appendChild(el("p", t("requests.empty"), { class: "muted" }));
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

function requestCard(request) {
  const status = normalizeRequestStatus(request.status);
  const card = el("div", null, { class: `request-card is-${status}` });

  const open = el("button", null, { class: "request-card-open", type: "button" });

  const badge = el("span", t(requestBadgeKey(request)), { class: "request-badge" });
  if (status === "approved") badge.classList.add("is-approved");
  if (status === "rejected") badge.classList.add("is-rejected");
  if (
    request.lastMessage &&
    request.lastMessage.direction === "employee" &&
    request.lastMessage.text
  ) {
    badge.classList.add("is-office");
  }
  open.appendChild(badge);

  open.appendChild(
    el("span", request.subject || t("requests.title"), {
      class: "request-card-title",
    })
  );

  const fieldList = policyFieldList(request);
  if (fieldList) open.appendChild(fieldList);

  // The office's answer, when it is the newest thing on the card.
  if (
    request.lastMessage &&
    request.lastMessage.direction === "employee" &&
    request.lastMessage.text
  ) {
    const preview = String(request.lastMessage.text).replace(/\s+/g, " ").trim();
    open.appendChild(
      el("span", preview.length > 120 ? `${preview.slice(0, 117)}…` : preview, {
        class: "request-card-subject",
      })
    );
  }

  const time = el("span", null, { class: "request-card-time" });
  time.appendChild(el("span", formatDateTime(request.createdAt || request.updatedAt)));
  if (request.handledByName) time.appendChild(el("span", request.handledByName));
  open.appendChild(time);

  open.addEventListener("click", () => openDetails(request));
  card.appendChild(open);

  // Documents are on the card itself: the broker must be able to print an
  // approved file without opening anything.
  if (Array.isArray(request.documents) && request.documents.length > 0) {
    card.appendChild(documentList(request, request.documents));
  }

  return card;
}

// The policy details the broker reported. Only the ones it actually sent are
// listed; what is missing is the office's job and is named in the details view.
function policyFieldList(request) {
  const fields = request.fields || {};
  const rows = [
    ["requests.fields.carNumber", fields.carNumber],
    ["requests.fields.policyNumber", fields.policyNumber],
    ["requests.fields.blancNumber", fields.blancNumber],
    ["requests.fields.duration", fields.duration],
    ["requests.fields.vehicleType", fields.vehicleType],
    ["requests.fields.startDate", fields.startDate],
    ["requests.fields.currency", fields.currency],
  ];
  const filled = rows.filter(
    ([, value]) => value !== null && value !== undefined && value !== ""
  );
  if (filled.length === 0) return null;

  const list = el("dl", null, { class: "request-field-list" });
  for (const [key, value] of filled) {
    list.appendChild(el("dt", t(key)));
    list.appendChild(el("dd", String(value)));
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
  ModalBackdrop.classList.add("hidden");
  ModalBody.replaceChildren();
}

ModalClose.addEventListener("click", closeModal);
ModalBackdrop.addEventListener("click", (event) => {
  if (event.target === ModalBackdrop) closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !ModalBackdrop.classList.contains("hidden")) {
    closeModal();
  }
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

  const badge = el("span", t(requestStatusKey(full.status)), { class: "request-badge" });
  if (full.status === "approved") badge.classList.add("is-approved");
  if (full.status === "rejected") badge.classList.add("is-rejected");
  body.appendChild(badge);

  // Policy details, with what the broker did not send marked in red.
  const fields = full.fields || {};
  const rows = [
    ["requests.fields.carNumber", fields.carNumber],
    ["requests.fields.policyNumber", fields.policyNumber],
    ["requests.fields.blancNumber", fields.blancNumber],
    ["requests.fields.duration", fields.duration],
    ["requests.fields.vehicleType", fields.vehicleType],
    ["requests.fields.startDate", fields.startDate],
    ["requests.fields.currency", fields.currency],
  ];
  const fieldList = el("dl", null, { class: "request-field-list" });
  for (const [key, value] of rows) {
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
      item.appendChild(document.createTextNode(message.text || ""));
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

  openModal(full.subject || t("requests.title"), body);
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

  // --- Subject and message ------------------------------------------------
  const main = el("div", null, { class: "form-section" });
  const mainGrid = el("div", null, { class: "form-grid" });

  const subjectField = el("div", null, { class: "field wide" });
  subjectField.appendChild(el("label", t("requests.form.subject"), { for: "NewSubject" }));
  const subjectInput = el("input", null, {
    id: "NewSubject",
    type: "text",
    maxlength: "150",
    placeholder: t("requests.form.subjectPlaceholder"),
  });
  subjectField.appendChild(subjectInput);
  mainGrid.appendChild(subjectField);

  const messageField = el("div", null, { class: "field wide" });
  messageField.appendChild(el("label", t("requests.form.message"), { for: "NewMessage" }));
  const messageInput = el("textarea", null, {
    id: "NewMessage",
    placeholder: t("requests.form.messagePlaceholder"),
  });
  messageField.appendChild(messageInput);
  mainGrid.appendChild(messageField);
  main.appendChild(mainGrid);
  form.appendChild(main);

  // --- Policy details -----------------------------------------------------
  // The same values the office form offers, so nothing has to be mapped there.
  const details = el("div", null, { class: "form-section" });
  details.appendChild(el("h3", t("requests.fields.title")));
  details.appendChild(el("p", t("requests.fields.hint"), { class: "form-hint" }));
  const detailGrid = el("div", null, { class: "form-grid" });

  function textField(key, options = {}) {
    const field = el("div", null, { class: "field" });
    const id = `New-${key}`;
    field.appendChild(el("label", t(key), { for: id }));
    const input = el("input", null, {
      id,
      type: options.type || "text",
      maxlength: "50",
    });
    field.appendChild(input);
    detailGrid.appendChild(field);
    return input;
  }

  function selectField(key, values) {
    const field = el("div", null, { class: "field" });
    const id = `New-${key}`;
    field.appendChild(el("label", t(key), { for: id }));
    const select = el("select", null, { id });
    select.appendChild(el("option", "—", { value: "" }));
    for (const value of values) {
      select.appendChild(el("option", value, { value }));
    }
    field.appendChild(select);
    detailGrid.appendChild(field);
    return select;
  }

  const carNumber = textField("requests.fields.carNumber");
  const policyNumber = textField("requests.fields.policyNumber");
  const blancNumber = textField("requests.fields.blancNumber", { type: "number" });
  const duration = selectField("requests.fields.duration", [
    "15 дена",
    "1 месец",
    "3 месеца",
  ]);
  const vehicleType = selectField("requests.fields.vehicleType", [
    "Automobile",
    "Motor",
    "Bus",
    "Trailer",
  ]);
  const startDate = textField("requests.fields.startDate", { type: "date" });
  const currency = selectField("requests.fields.currency", ["EUR", "TRY"]);

  details.appendChild(detailGrid);
  form.appendChild(details);


  // --- Files --------------------------------------------------------------
  const filesSection = el("div", null, { class: "form-section" });
  filesSection.appendChild(el("h3", t("requests.form.files")));
  const fileInput = el("input", null, {
    id: "NewFiles",
    type: "file",
    multiple: "multiple",
    hidden: "hidden",
  });
  const addFilesButton = el("button", t("requests.form.addFiles"), {
    class: "secondary small",
    type: "button",
  });
  const fileList = el("ul", null, { class: "form-files" });
  const pickedFiles = [];

  function renderPickedFiles() {
    fileList.replaceChildren();
    pickedFiles.forEach((file, index) => {
      const item = el("li");
      const icon = el("span", null, { class: "doc-icon" });
      icon.innerHTML = documentIconSvg(documentKind(file.mimeType, file.filename));
      item.appendChild(icon);
      item.appendChild(el("span", file.filename, { class: "doc-name" }));
      item.appendChild(el("span", formatFileSize(file.size), { class: "doc-size" }));
      const remove = el("button", t("requests.form.removeFile"), {
        class: "secondary small",
        type: "button",
      });
      remove.addEventListener("click", () => {
        pickedFiles.splice(index, 1);
        renderPickedFiles();
      });
      item.appendChild(remove);
      fileList.appendChild(item);
    });
  }

  addFilesButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    errorLine.textContent = "";
    for (const file of Array.from(fileInput.files || [])) {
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
    fileInput.value = "";
    renderPickedFiles();
  });

  filesSection.appendChild(addFilesButton);
  filesSection.appendChild(fileInput);
  filesSection.appendChild(fileList);
  form.appendChild(filesSection);

  // --- Actions ------------------------------------------------------------
  form.appendChild(errorLine);
  const actions = el("div", null, { class: "form-actions" });
  const cancelButton = el("button", t("cancel"), { class: "secondary", type: "button" });
  cancelButton.addEventListener("click", closeModal);
  const sendButton = el("button", t("requests.form.send"), { type: "submit" });
  actions.appendChild(cancelButton);
  actions.appendChild(sendButton);
  form.appendChild(actions);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorLine.textContent = "";

    const subject = subjectInput.value.trim();
    if (!subject) {
      errorLine.textContent = t("requests.form.subjectRequired");
      subjectInput.focus();
      return;
    }

    const payload = {
      subject,
      body: messageInput.value.trim(),
      carNumber: carNumber.value.trim(),
      policyNumber: policyNumber.value.trim(),
      blancNumber: blancNumber.value.trim(),
      duration: duration.value,
      vehicleType: vehicleType.value,
      startDate: startDate.value,
      currency: currency.value,
      documents: pickedFiles.map((file) => ({
        filename: file.filename,
        mimeType: file.mimeType,
        base64: file.base64,
      })),
      // The server answers a repeated id with the request it already stored, so
      // a retry after a dropped answer can never create a second request.
      clientMessageId: `req-${Date.now().toString(36)}-${Math.random()
        .toString(16)
        .slice(2, 8)}`,
    };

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
      queueRequest(payload);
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
  } catch {
    // storage blocked: the request is lost, but the broker was told so
  }
}

function queueRequest(payload) {
  const queue = readQueue();
  queue.push({ payload, attempts: 0, queuedAt: Date.now() });
  writeQueue(queue);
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

