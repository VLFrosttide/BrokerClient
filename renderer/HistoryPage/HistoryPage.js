"use strict";

// The History tab: the policies THIS broker sold, filtered the way the office's
// "Insurances by date" screen filters them.
//
// Everything comes from GET /client/insurances, whose scope is the session's
// broker and nothing else: the page never names a broker, so neither a mistyped
// URL nor a hand-edited query can reach another broker's policies (see
// historyFilters.js - buildHistoryQuery only knows filters).
//
// A broker who registered without prices sees the same table without the price
// column and without a total; the server sends Price = null for those accounts.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const Nav = document.getElementById("Nav");
const LogoutButton = document.getElementById("LogoutButton");
const LangSwitchHost = document.getElementById("LangSwitch");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();
const HISTORY_STORAGE_KEY = "historySearch";
const REQUEST_PAGE = "renderer/RequestPage/RequestPage.html";

// The open filters and the chosen sort survive a reload of the tab (and the app),
// so coming back to History does not start from scratch. They are the ONLY things
// stored: the rows are always read again from the server.
const state = {
  filters: Object.assign(defaultHistoryRange(), {
    date: "",
    author: "",
    policyNumber: "",
    blancNumber: "",
    carNumber: "",
    payment: "",
    annulled: false,
  }),
  sort: { key: "CreationDate", dir: "desc" },
  rows: [],
  // The accounts this broker may filter by - sent by the server with the rows
  // (see historyFilters.js), because only the server can say who REQUESTED a
  // policy. `authorsKnown` is false only when an older server did not send the
  // list at all: the field then says so instead of pretending to filter.
  authors: [],
  authorsKnown: false,
  totals: { count: 0, priced: 0, price: null, otherCurrency: 0 },
  broker: null,
  limit: HISTORY_PAGE_LIMIT,
  loading: true,
  error: "",
  // A persistent explanation under the filters (a policy whose request is in
  // permanent storage). `null` when there is nothing to say.
  notice: null,
};

restoreSearch();

function restoreSearch() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || "null");
  } catch {
    saved = null;
  }
  if (!saved || typeof saved !== "object") return;
  if (saved.filters && typeof saved.filters === "object") {
    for (const key of Object.keys(state.filters)) {
      if (saved.filters[key] !== undefined) state.filters[key] = saved.filters[key];
    }
  }
  if (
    saved.sort &&
    typeof saved.sort === "object" &&
    HISTORY_SORT_KEYS.includes(saved.sort.key)
  ) {
    state.sort = {
      key: saved.sort.key,
      dir: saved.sort.dir === "asc" ? "asc" : "desc",
    };
  }
}

function rememberSearch() {
  try {
    localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify({ filters: state.filters, sort: state.sort })
    );
  } catch {
    // storage blocked: the tab still works, it just forgets
  }
}

// ---------------------------------------------------------------------------
// Header and tabs
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("history.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);
}

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/** Whether the account may see prices (decided by the server, not here). */
function pricesVisible() {
  return !(state.broker && state.broker.hidePrices);
}

async function loadHistory() {
  state.notice = null;
  const errors = validateHistoryFilters(state.filters);
  if (errors.length > 0) {
    state.error = t(errors[0].messageKey);
    state.rows = [];
    state.loading = false;
    refreshResults();
    markInvalidFilters(errors);
    return;
  }
  markInvalidFilters([]);

  state.loading = true;
  state.error = "";
  refreshResults();
  const seq = ++loadSeq;

  try {
    const data = await api(
      `/client/insurances${buildHistoryQuery(state.filters, {
        limit: HISTORY_PAGE_LIMIT,
      })}`
    );
    // A slower answer from an older search must not overwrite the newer one.
    if (seq !== loadSeq) return;
    state.rows = Array.isArray(data.insurances) ? data.insurances : [];
    state.totals = data.totals || state.totals;
    state.broker = data.broker || state.broker;
    state.limit = Number(data.limit) || HISTORY_PAGE_LIMIT;
    // The accounts the author field may offer. The server sends them with the
    // rows (it is the only place that knows who REQUESTED a policy), scoped to
    // this broker's session, so nothing else can end up in the list.
    state.authorsKnown = Array.isArray(data.authors);
    state.authors = state.authorsKnown ? historyAuthorSuggestions(data.authors) : [];
    // The account's price visibility decides whether the Bills tab exists at all
    // (renderer/appShell.js). This page is told it here, so the pills are drawn
    // again only when the answer actually changed.
    const sawPrices = brokerSeesPrices();
    rememberPriceVisibility(Boolean(state.broker && state.broker.hidePrices));
    if (brokerSeesPrices() !== sawPrices) renderBrokerNav(Nav, "history");
    refreshAuthorSuggestions();
    applyAuthorAvailability();
  } catch (err) {
    if (seq !== loadSeq) return;
    console.error("Failed to load the history:", err);
    state.rows = [];
    state.error = (err && err.message) || t("serverError");
  } finally {
    if (seq === loadSeq) {
      state.loading = false;
      refreshResults();
    }
  }
}

let loadSeq = 0;


// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

let filterInputs = null;

// The <datalist> of the author field. It is refilled whenever the server sends a
// new list of the accounts this broker may filter by.
let authorSuggestions = null;

/** The accounts the server allows, as the field's suggestions. */
function refreshAuthorSuggestions() {
  if (!authorSuggestions) return;
  authorSuggestions.replaceChildren(
    ...state.authors.map((name) => el("option", null, { value: name }))
  );
}

/** Whether the broker is narrowing the list by the account that requested it. */
function authorFilterText() {
  return historyText(state.filters.author);
}

/**
 * Say so when this server cannot filter by author.
 *
 * The author list arrives with the rows; a server that does not send it cannot
 * answer the filter either (the parameter would be ignored and the table would
 * look unfiltered), so the field is disabled with an explanation instead of
 * silently doing nothing. It is applied again after every load, because the
 * filter bar is drawn before the first answer arrives.
 */
function applyAuthorAvailability(field) {
  // The filter bar is built before it is in the page, so the field can be passed
  // in; after a load it is looked up by id instead.
  const input = field || document.getElementById("HistoryAuthorInput");
  if (!input) return;
  const unavailable = !state.authorsKnown && !state.loading && !state.error;
  input.disabled = unavailable;
  input.title = unavailable ? t("history.authorUnavailable") : "";
  input.placeholder = unavailable
    ? t("history.authorUnavailable")
    : t("history.authorPlaceholder");
}


/** The filters, as inputs. Each carries the field it updates. */
function filterBar() {
  const bar = el("div", null, { class: "history-filters" });
  const fields = new Map();
  filterInputs = fields;

  const addField = (key, labelKey, input, extraClass) => {
    const wrapper = el("label", null, {
      class: `history-field${extraClass ? ` ${extraClass}` : ""}`,
    });
    wrapper.dataset.key = key;
    wrapper.appendChild(el("span", t(labelKey)));
    wrapper.appendChild(input);
    bar.appendChild(wrapper);
    fields.set(key, wrapper);
    return input;
  };

  const textInput = (key, labelKey, maxLength) => {
    const input = el("input", null, {
      type: "text",
      value: state.filters[key] || "",
      maxlength: String(maxLength),
      autocomplete: "off",
      spellcheck: "false",
    });
    input.addEventListener("input", () => {
      state.filters[key] = input.value;
      rememberSearch();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      void loadHistory();
    });
    return addField(key, labelKey, input);
  };

  // The employee client's own dd/mm/yyyy field with its calendar
  // (renderer/dateField.js) - never a native date input, which Chromium paints in
  // the operating system's order (MM/DD/YYYY on this machine). `.value` is the
  // ISO day the query needs, and the field fires "change" on its hidden value
  // holder when a day is typed or picked, so the search runs by itself.
  const dateInput = (key, labelKey) => {
    const input = createDateField({
      mode: "date",
      value: state.filters[key] || "",
      id: `History-${key}`,
    });
    input.addEventListener("change", () => {
      state.filters[key] = input.value;
      rememberSearch();
      void loadHistory();
    });
    return addField(key, labelKey, input);
  };

  dateInput("date", "history.singleDay");
  dateInput("dateFrom", "history.dateFrom");
  dateInput("dateTo", "history.dateTo");
  textInput("policyNumber", "history.policyNumber", 40);
  textInput("blancNumber", "history.blancNumber", 20);
  textInput("carNumber", "history.carNumber", 20);

  // The AUTHOR - who REQUESTED the policy: the login of this broker that sent
  // the request the policy answers (never the office account that saved it). The
  // server answers it, so the field is part of the search like the numbers above:
  // Enter or a picked suggestion runs it. Its suggestions come from the response
  // (state.authors), which is read with the session's broker id - another
  // broker's accounts can never appear there.
  const author = el("input", null, {
    type: "text",
    id: "HistoryAuthorInput",
    value: state.filters.author || "",
    list: "HistoryAuthorOptions",
    placeholder: t("history.authorPlaceholder"),
    "aria-label": t("history.author"),
    maxlength: "45",
    autocomplete: "off",
    spellcheck: "false",
  });
  authorSuggestions = el("datalist", null, { id: "HistoryAuthorOptions" });
  author.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void loadHistory();
  });
  // Picking a suggestion fills the field with one of the accounts the server
  // offered, so that search runs at once - the way picking a day in the calendar
  // does. Typing does not: Enter or the Search button asks.
  author.addEventListener("input", () => {
    const value = author.value.trim();
    const picked = state.authors.some(
      (name) => name.toLowerCase() === value.toLowerCase()
    );
    if (!picked) return;
    state.filters.author = author.value;
    rememberSearch();
    void loadHistory();
  });
  // A suggestion picked from the list (or the field left after typing) runs the
  // search by itself, the way picking a day in the calendar does.
  author.addEventListener("change", () => {
    state.filters.author = author.value;
    rememberSearch();
    void loadHistory();
  });
  addField("author", "history.author", author);
  bar.appendChild(authorSuggestions);
  refreshAuthorSuggestions();
  applyAuthorAvailability(author);

  const payment = el("select");
  payment.appendChild(el("option", t("history.any"), { value: "" }));
  for (const value of HISTORY_PAYMENT_TYPES) {
    payment.appendChild(el("option", t(historyPaymentKey(value)), { value }));
  }
  payment.value = state.filters.payment || "";
  payment.addEventListener("change", () => {
    state.filters.payment = payment.value;
    rememberSearch();
    void loadHistory();
  });
  addField("payment", "history.payment", payment);

  // "Annulled only", as the pill every other checkbox in the app wears.
  const annulledInput = el("input", null, { type: "checkbox" });
  annulledInput.checked = state.filters.annulled === true;
  annulledInput.addEventListener("change", () => {
    state.filters.annulled = annulledInput.checked;
    rememberSearch();
    void loadHistory();
  });
  const annulledPill = el("label", null, { class: "checkbox-toggle" });
  annulledPill.appendChild(annulledInput);
  annulledPill.appendChild(document.createTextNode(t("history.annulledOnly")));
  bar.appendChild(annulledPill);
  fields.set("annulled", annulledPill);

  const actions = el("div", null, { class: "history-actions" });
  const clearButton = el("button", t("history.clear"), {
    type: "button",
    class: "secondary",
  });
  clearButton.addEventListener("click", () => {
    Object.assign(state.filters, defaultHistoryRange(), {
      date: "",
      author: "",
      policyNumber: "",
      blancNumber: "",
      carNumber: "",
      payment: "",
      annulled: false,
    });
    rememberSearch();
    render();
    void loadHistory();
  });
  const applyButton = el("button", t("history.search"), { type: "button" });
  applyButton.addEventListener("click", () => void loadHistory());

  // The export saves what the table is showing (see exportHistory below), so it
  // sits with the two filters' buttons rather than in a bar of its own.
  const exportButton = el("button", t("history.export"), {
    type: "button",
    class: "secondary",
    title: t("history.exportHint"),
  });
  exportButton.addEventListener("click", () => void exportHistory(exportButton));

  actions.appendChild(clearButton);
  actions.appendChild(applyButton);
  actions.appendChild(exportButton);
  bar.appendChild(actions);

  return bar;
}

/** Outline the fields the last search could not accept. */
function markInvalidFilters(errors) {
  if (!filterInputs) return;
  for (const wrapper of filterInputs.values()) {
    wrapper.classList.remove("is-invalid");
  }
  for (const error of errors || []) {
    const wrapper = filterInputs.get(error.key);
    if (wrapper) wrapper.classList.add("is-invalid");
  }
}

function render() {
  renderHeader();
  renderBrokerNav(Nav, "history");

  // No page head and no refresh button: the filters ARE the page (they sit at the
  // top and the table fills the rest of the window), and a search runs by itself -
  // a refresh would only repeat what picking a filter already does.
  const results = el("div", null, { id: "HistoryResults" });

  Content.replaceChildren(filterBar(), results);
  refreshResults();
}

// ---------------------------------------------------------------------------
// The results
// ---------------------------------------------------------------------------

// The columns of the table. `prices` marks the one an account may not see: it is
// left out entirely (not blanked) when the server says prices are hidden.
// `type` and `width` are for the Excel export (renderer/HistoryPage.js ->
// src/xlsx.js): the day goes into the file as a real date and the price as a real
// number, so the column can be added up in Excel.
//
// `FromClientRequest` is the server's flag for what a policy answers - a request
// this broker sent from the client, or a policy the office wrote without one (an
// emailed enquiry). The column (`history.columns.source`) prints those two words,
// and a server that sends no flag leaves the cell to the table's own dash.
const HISTORY_COLUMNS = [
  { key: "CreationDate", labelKey: "history.columns.date", type: "date", width: 12 },
  { key: "PolicyNumber", labelKey: "history.columns.policy", width: 20 },
  { key: "BlancNumber", labelKey: "history.columns.blanc", number: true, width: 12 },
  { key: "CarNumber", labelKey: "history.columns.car", width: 15 },
  {
    key: "FromClientRequest",
    labelKey: "history.columns.source",
    width: 14,
  },
  {
    key: "Price",
    labelKey: "history.columns.price",
    number: true,
    prices: true,
    type: "money",
    width: 12,
  },
  { key: "PaymentType", labelKey: "history.columns.payment", width: 14 },
  { key: "Annulled", labelKey: "history.columns.status", width: 12 },
  // The actions column: one X per live policy, shown on hover. It has no
  // cell in the Excel export (see historyExportSheet).
  { key: "AnnulRequest", labelKey: "history.columns.actions", width: 14, actions: true },
];

/** The columns this account may see: a hidden-prices account gets no price. */
function visibleHistoryColumns(columns) {
  return (columns || []).filter((column) => !column.prices || pricesVisible());
}

/** "08/12/2026" in the broker's own language; the raw value if it is unusable. */
function formatHistoryDay(value) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return "";
  const locale = getLang() === "en" ? "en-GB" : getLang() === "tr" ? "tr-TR" : "bg-BG";
  try {
    return date.toLocaleDateString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return String(value).slice(0, 10);
  }
}

/** The text of one cell, before the empty-dash rule. */
function historyCellText(column, row) {
  const value = row ? row[column.key] : "";
  switch (column.key) {
    case "CreationDate":
      return formatHistoryDay(value);
    case "FromClientRequest": {
      const source = historyRowSource(row);
      return source ? t(historySourceKey(source)) : "";
    }
    case "Price":
      return formatEuro(value, getLang());
    case "PaymentType":
      return t(historyPaymentKey(value));
    case "PolicyNumber":
    case "BlancNumber":
    case "CarNumber":
      return value === null || value === undefined ? "" : String(value);
    default:
      return "";
  }
}

/**
 * The status cell: a small pill, so an annulled policy is unmistakable and a
 * policy whose annulment still waits for the office is visibly pending.
 */
function historyStatusCell(row) {
  if (historyRowAnnulled(row)) {
    return el("span", t("history.statusAnnulled"), {
      class: "history-status is-annulled",
    });
  }
  if (historyRowAnnulPending(row)) {
    return el("span", t("history.statusAnnulPending"), {
      class: "history-status is-annul-pending",
      title: t("history.annulPendingHint"),
    });
  }
  return el("span", t("history.statusLive"), {
    class: "history-status is-live",
  });
}

/** One header cell: clicking it sorts by that column, again to flip the order. */
function historyHeaderCell(column) {
  const active = state.sort.key === column.key;
  const suffix = active ? (state.sort.dir === "asc" ? " ▲" : " ▼") : "";
  const cell = el("th", `${t(column.labelKey)}${suffix}`, {
    class: "sortable",
  });
  if (active) {
    cell.setAttribute(
      "aria-sort",
      state.sort.dir === "asc" ? "ascending" : "descending"
    );
  }
  cell.addEventListener("click", () => {
    if (state.sort.key === column.key) {
      state.sort.dir = state.sort.dir === "desc" ? "asc" : "desc";
    } else {
      state.sort = { key: column.key, dir: "desc" };
    }
    rememberSearch();
    refreshResults();
  });
  return cell;
}

/**
 * The table for the rows the server sent, in the order the clicked column asks
 * for.
 *
 * @returns {HTMLElement}
 */
function historyTable() {
  const visibleColumns = visibleHistoryColumns(HISTORY_COLUMNS);

  const wrapper = el("div", null, { class: "history-table-wrap" });
  const table = el("table", null, { class: "history-table" });

  const head = el("thead");
  const headRow = el("tr");
  for (const column of visibleColumns) {
    // The X column is an action, not a fact: its header never sorts.
    headRow.appendChild(
      column.actions
        ? el("th", t(column.labelKey), { class: "history-annul-head" })
        : historyHeaderCell(column)
    );
  }
  head.appendChild(headRow);
  table.appendChild(head);

  const body = el("tbody");
  for (const entry of sortHistoryRows(state.rows, state.sort)) {
    // Annulled is red; a policy whose annulment still waits for the admin's
    // decision is amber - it is NOT annulled yet (nothing was refunded).
    const tr = el("tr", null, {
      class: historyRowAnnulled(entry)
        ? "history-row-annulled"
        : historyRowAnnulPending(entry)
          ? "row-annul-pending"
          : "",
    });
    const requestId = Number(entry && entry.RequestId);
    const hasRequest = Number.isInteger(requestId) && requestId > 0;
    // An email policy (FromClientRequest = 0) has no stored client request, so
    // there is no RequestId to open; its files and details are opened by blanc
    // number instead (GET /client/insurances/:blancNumber).
    const blancNumber = String((entry && entry.BlancNumber) || "").trim();
    const emailPolicy = !hasRequest && blancNumber && historyRowSource(entry) === "email";
    if (hasRequest || emailPolicy) {
      const archived = hasRequest && Number(entry && entry.RequestArchived) === 1;
      const hint = archived
        ? t("history.archivedHint")
        : hasRequest
          ? t("history.openRequestHint")
          : t("history.openEmailHint");
      tr.classList.add("is-openable");
      if (archived) tr.classList.add("is-archived");
      tr.tabIndex = 0;
      tr.setAttribute("role", "button");
      tr.title = hint;
      tr.setAttribute(
        "aria-label",
        `${hint}: ${entry.PolicyNumber || entry.BlancNumber || ""}`.trim()
      );
      tr.addEventListener("click", () => openHistoryRequest(entry));
      tr.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openHistoryRequest(entry);
      });
    } else {
      tr.title = t("history.noStoredRequest");
    }
    for (const column of visibleColumns) {
      if (column.actions) {
        const cell = el("td", null, { class: "history-annul-cell history-actions-cell" });
        const payButton = historyPayButton(entry);
        if (payButton) cell.appendChild(payButton);
        const button = historyAnnulButton(entry);
        if (button) cell.appendChild(button);
        tr.appendChild(cell);
        continue;
      }
      if (column.key === "Annulled") {
        const cell = el("td");
        cell.appendChild(historyStatusCell(entry));
        tr.appendChild(cell);
        continue;
      }
      const text = historyCellText(column, entry);
      const cell = el("td", text || "—", {
        class: column.number ? "is-number" : "",
      });
      if (!text) cell.classList.add("muted");
      tr.appendChild(cell);
    }
    body.appendChild(tr);
  }
  table.appendChild(body);
  wrapper.appendChild(table);
  return wrapper;
}

/**
 * "12 policies · €1 240,00", plus what the search could not add up.
 *
 * The figures are the server's own: every filter - the author included - was
 * applied by GET /client/insurances, so `state.totals` describes exactly the rows
 * in `state.rows`.
 */
/**
 * Open the stored request of one policy - or, for an email policy, the policy
 * itself with its files - or explain why there is nothing to open.
 *
 * A live request goes to its own page, which re-reads it from the server (the
 * source of truth) and shows its files for review / re-print. An archived one
 * gets a persistent notice instead: its files are in permanent storage and the
 * app cannot show them. An email policy has no RequestId but its files are
 * stored under its blanc number, so the same page opens it by blanc. A policy
 * that never came from a client request or an email says so.
 *
 * @param {Object} row  One policy as GET /client/insurances returned it.
 */
function openHistoryRequest(row) {
  const id = Number(row && row.RequestId);
  const hasRequest = Number.isInteger(id) && id > 0;
  if (!hasRequest) {
    const blancNumber = String((row && row.BlancNumber) || "").trim();
    if (blancNumber && historyRowSource(row) === "email") {
      state.notice = null;
      if (!storePolicyPageTarget(blancNumber, { origin: "history" })) {
        toast(t("history.pageUnavailable"), "error");
        return;
      }
      loadBrokerPage(REQUEST_PAGE);
      return;
    }
    if (state.notice) {
      state.notice = null;
      refreshResults();
    }
    toast(t("history.noStoredRequest"), "error");
    return;
  }
  if (Number(row.RequestArchived) === 1) {
    state.notice = {
      policyNumber: String(row.PolicyNumber || "").trim(),
      blancNumber: String(row.BlancNumber || "").trim(),
    };
    refreshResults();
    return;
  }
  if (!storeRequestPageTarget(id, { origin: "history" })) {
    toast(t("history.pageUnavailable"), "error");
    return;
  }
  loadBrokerPage(REQUEST_PAGE);
}

// ---------------------------------------------------------------------------
// Annulment requests
//
// The X on a live row asks the office to annul that policy. It is only a
// REQUEST: the card goes to the office's Annulment tab, where an admin decides
// the tax and who is at fault, and nothing is refunded before that. The server
// flags the policy AnnulPending in the same transaction, so the row turns amber
// and the X disappears until that decision (or the 24-hour expiry).
// ---------------------------------------------------------------------------

let annulDialogOpen = false;

/**
 * The X of one row, or null when the policy cannot be annulled any more (it is
 * annulled, a request is already waiting, or the row has no blanc number).
 * Hidden until the row is hovered or the button is focused (HistoryPage.css).
 */
function historyAnnulButton(row) {
  if (!historyRowAnnullable(row)) return null;
  const button = el("button", "✕", {
    // The shared hover row action of app.css: hidden until the row is hovered
    // or the button is reached with the keyboard.
    class: "row-hover-x",
    type: "button",
    title: t("history.annulButton"),
    "aria-label": t("history.annulButton"),
  });
  // The row itself opens the stored request on click / Enter. Asking for an
  // annulment is a different action, so its events must not reach the row.
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    void requestAnnulment(row);
  });
  button.addEventListener("keydown", (event) => event.stopPropagation());
  return button;
}

/**
 * The photos picked for an annulment request, drawn into the dialog: one row
 * per photo with its name, size and a remove button. `onRemove(index)` takes
 * that photo off the list; the caller draws the list again.
 *
 * @param {HTMLElement} fileList    The <ul> the rows go into.
 * @param {HTMLElement} fileCounter The "n / max" line.
 * @param {Array} pickedFiles       The photos picked so far.
 * @param {Function} onRemove       Called with the index of the row's X.
 */
function renderAnnulFiles(fileList, fileCounter, pickedFiles, onRemove) {
  fileList.replaceChildren();
  pickedFiles.forEach((file, index) => {
    const item = el("li", null, { class: "history-annul-file" });
    item.appendChild(el("span", file.filename, { class: "doc-name" }));
    item.appendChild(el("span", formatFileSize(file.size), { class: "doc-size" }));
    const remove = el("button", "✕", {
      class: "file-remove",
      type: "button",
      title: t("history.annulRemovePhoto"),
      "aria-label": `${t("history.annulRemovePhoto")}: ${file.filename}`,
    });
    remove.addEventListener("click", () => onRemove(index));
    item.appendChild(remove);
    fileList.appendChild(item);
  });
  fileCounter.textContent = `${pickedFiles.length} / ${MAX_REQUEST_FILES}`;
}

/**
 * Ask why the policy is being annulled and which photos go with it. Resolves
 * `{ reason, documents }`, or null when the broker closes the question. It wears
 * the app's themed dialog (app.css: confirm-backdrop / confirm-dialog) with a
 * textarea and a file picker in it.
 */
function promptAnnulmentReason(row) {
  if (annulDialogOpen) return Promise.resolve(null);
  if (typeof document === "undefined" || !document.body) {
    return Promise.resolve(null);
  }
  annulDialogOpen = true;

  const policy = String((row && row.PolicyNumber) || "").trim();
  const blanc = String((row && row.BlancNumber) || "").trim();
  const car = String((row && row.CarNumber) || "").trim();
  const pickedFiles = [];

  return new Promise((resolve) => {
    const backdrop = el("div", null, { class: "confirm-backdrop" });
    const dialog = el("div", null, {
      class: "confirm-dialog history-annul-dialog",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "AnnulDialogTitle",
    });

    const header = el("div", null, { class: "confirm-header" });
    header.appendChild(
      el("span", "✕", { class: "confirm-icon danger", "aria-hidden": "true" })
    );
    header.appendChild(
      el("h2", t("history.annulTitle"), {
        class: "confirm-title",
        id: "AnnulDialogTitle",
      })
    );
    dialog.appendChild(header);
    dialog.appendChild(
      el(
        "p",
        fmt(t("history.annulPolicy"), {
          policy: policy || "—",
          blanc: blanc || "—",
          car: car || "—",
        }),
        { class: "confirm-message" }
      )
    );

    const label = el("label", null, {
      class: "history-annul-label",
      for: "AnnulReasonInput",
    });
    label.appendChild(el("span", t("history.annulReason")));
    const textarea = el("textarea", null, {
      id: "AnnulReasonInput",
      class: "history-annul-textarea",
      rows: "4",
      maxlength: "2000",
      placeholder: t("history.annulReasonPlaceholder"),
    });
    label.appendChild(textarea);
    dialog.appendChild(label);
    const faultLabel = el("label", t("requests.refund.fault"), {
      class: "history-annul-label",
      for: "AnnulFaultInput",
    });
    const faultSelect = el("select", null, {
      id: "AnnulFaultInput",
      class: "request-refund-fault",
    });
    for (const fault of ["broker", "worker", "client", "none"]) {
      faultSelect.appendChild(
        el("option", t(`requests.refund.fault.${fault}`), { value: fault })
      );
    }
    faultLabel.appendChild(faultSelect);
    dialog.appendChild(faultLabel);
    const faultHint = el("p", t("requests.refund.fault.brokerHint"), {
      class: "request-refund-fault-hint",
    });
    faultSelect.addEventListener("change", () => {
      faultHint.textContent = t(
        `requests.refund.fault.${faultSelect.value || "none"}Hint`
      );
    });
    dialog.appendChild(faultHint);

    // --- Photos -------------------------------------------------------------
    // Optional: an annulment without a picture is still a valid request, so
    // nothing here blocks the send button. The same rule as the request form
    // (renderer/requestFields.js): pictures and PDFs, at most MAX_REQUEST_FILES,
    // MAX_REQUEST_FILE_BYTES each. The server turns a PDF into its page
    // pictures, so the office always receives pictures it can open.
    const filesHead = el("div", null, { class: "history-annul-files-head" });
    filesHead.appendChild(
      el("span", t("history.annulPhotos"), { class: "history-annul-label-text" })
    );
    const fileCounter = el("span", null, { class: "history-annul-files-count" });
    filesHead.appendChild(fileCounter);
    dialog.appendChild(filesHead);

    const fileInput = el("input", null, {
      id: "AnnulFilesInput",
      type: "file",
      accept: REQUEST_FILE_ACCEPT,
      multiple: "multiple",
    });
    fileInput.hidden = true;

    const addButton = el("button", t("history.annulAddPhotos"), {
      class: "secondary small",
      type: "button",
    });
    addButton.addEventListener("click", () => fileInput.click());

    const fileList = el("ul", null, { class: "history-annul-file-list" });
    const errorLine = el("p", null, {
      class: "history-annul-files-error",
      role: "alert",
    });

    // The dialog draws its photos through the page's own helper (renderAnnulFiles
    // at the top of this file); this closure only says which list to draw.
    const drawFiles = () =>
      renderAnnulFiles(fileList, fileCounter, pickedFiles, (index) => {
        pickedFiles.splice(index, 1);
        drawFiles();
      });

    async function addFiles(files) {
      errorLine.textContent = "";
      const problems = [];
      const refused = [];
      // Captured before the first await, so clearing the input cannot empty it.
      for (const file of Array.from(files || [])) {
        // The picker's `accept` is only a hint, so the same rule runs here.
        if (!isAcceptedRequestFile({ filename: file.name, mimeType: file.type })) {
          refused.push(file.name);
          continue;
        }
        if (pickedFiles.length >= MAX_REQUEST_FILES) {
          problems.push(fmt(t("requests.form.tooManyFiles"), { n: MAX_REQUEST_FILES }));
          break;
        }
        if (file.size > MAX_REQUEST_FILE_BYTES) {
          problems.push(
            fmt(t("requests.form.fileTooBig"), {
              name: file.name,
              size: Math.round(MAX_REQUEST_FILE_BYTES / (1024 * 1024)),
            })
          );
          continue;
        }
        try {
          pickedFiles.push(await readAnnulFileAsBase64(file));
          drawFiles();
        } catch (err) {
          problems.push((err && err.message) || String(err));
        }
      }
      if (refused.length > 0) {
        problems.unshift(
          fmt(t("requests.form.fileUnsupported"), { files: refused.join(", ") })
        );
      }
      errorLine.textContent = problems.join(" ");
    }

    fileInput.addEventListener("change", () => {
      void addFiles(fileInput.files);
      fileInput.value = "";
    });

    const filesBlock = el("div", null, { class: "history-annul-files" });
    filesBlock.appendChild(addButton);
    filesBlock.appendChild(fileInput);
    filesBlock.appendChild(fileList);
    filesBlock.appendChild(errorLine);
    dialog.appendChild(filesBlock);
    drawFiles();

    const actions = el("div", null, { class: "confirm-actions" });
    const cancelButton = el("button", t("confirmCancel"), {
      class: "secondary",
      type: "button",
    });
    const sendButton = el("button", t("history.annulSend"), { type: "button" });
    sendButton.disabled = true;
    textarea.addEventListener("input", () => {
      sendButton.disabled = textarea.value.trim() === "";
    });

    let closed = false;
    const close = (value) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", keydown, true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      annulDialogOpen = false;
      resolve(value);
    };
    // Capture phase: the page's own Escape handling must not also fire.
    const keydown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(null);
    };

    cancelButton.addEventListener("click", () => close(null));
    sendButton.addEventListener("click", () => {
      const reason = textarea.value.trim();
      if (!reason) return;
      close({
        reason,
        documents: pickedFiles.slice(),
        fault: faultSelect.value || "none",
      });
    });
    actions.appendChild(cancelButton);
    actions.appendChild(sendButton);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(null);
    });
    document.addEventListener("keydown", keydown, true);
    document.body.appendChild(backdrop);
    textarea.focus();
  });
}

// Files are read here (not through a bridge): the renderer can read a picked
// file with FileReader, which keeps the main process out of it entirely. The
// same reader the request form uses (renderer/RequestPage/RequestPage.js).
function readAnnulFileAsBase64(file) {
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

/** Send the annulment request for one policy, then re-read the history. */
async function requestAnnulment(row) {
  const blancNumber = String((row && row.BlancNumber) || "").trim();
  if (!blancNumber) return;
  const answer = await promptAnnulmentReason(row);
  if (!answer) return;

  try {
    await api("/client/annulments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blancNumber,
        reason: answer.reason,
        fault: answer.fault,
        // Optional: the photos the broker attached. The server keeps them as
        // the card's documents, which the office decides the annulment with.
        documents: answer.documents,
        // A retry of the same click must not open a second card (the server
        // answers with the one already stored).
        clientMessageId: `annul-${blancNumber}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
      }),
    });
    toast(t("history.annulSent"), "success");
    void loadHistory();
  } catch (err) {
    console.error("Failed to request the annulment:", err);
    if (err && err.code === "ANNULMENT_ALREADY_REQUESTED") {
      toast(t("history.annulAlready"));
      void loadHistory();
      return;
    }
    toast((err && err.message) || t("history.annulFailed"), "error");
  }
}

// ---------------------------------------------------------------------------
// Card payments (Stripe Checkout)
//
// A live policy can be paid by card in two ways:
//
//   walk-in - the broker opens the hosted Stripe Checkout here (the system
//             browser on this PC) and the customer types the card at the desk;
//   remote  - the server creates the same Checkout Session and the broker
//             sends its link to the customer, who pays from their own phone
//             or computer.
//
// The total comes from the broker's saved card price (the Set Prices tab), so
// the page never sends an amount. The webhook credits the broker's balance;
// this dialog only follows the link (open -> paid) and never settles anything.
// ---------------------------------------------------------------------------

let payDialogOpen = false;

/** Whether a row may be paid by card: a live policy of an account that sees prices. */
function historyPayable(row) {
  if (!pricesVisible()) return false;
  if (historyRowAnnulled(row)) return false;
  return String((row && row.BlancNumber) || "").trim() !== "";
}

/** The row's "Take payment" button (opens the card-payment dialog). */
function historyPayButton(row) {
  if (!historyPayable(row)) return null;
  const button = el("button", t("history.payButton"), {
    class: "history-pay-button",
    type: "button",
    title: t("history.payButton"),
  });
  // The row itself opens the stored request on click / Enter: paying is a
  // different action and must not reach the row.
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    promptCardPayment(row);
  });
  button.addEventListener("keydown", (event) => event.stopPropagation());
  return button;
}

/** "€50,00", or the amount in the policy's own currency (TRY at the border). */
function formatPaymentMoney(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  const code = String(currency || "EUR").trim().toUpperCase() || "EUR";
  if (code === "EUR") return formatEuro(amount, getLang());
  const locale = getLang() === "en" ? "en-GB" : getLang() === "tr" ? "tr-TR" : "bg-BG";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

/** The endpoint that creates a Checkout Session for one of this broker's policies. */
function checkoutPath(blancNumber) {
  return `/client/insurances/${encodeURIComponent(String(blancNumber || "").trim())}/checkout`;
}

/** The broker's own payment links, optionally for one policy. */
async function loadPaymentLinks(blancNumber) {
  const query = blancNumber
    ? `?blancNumber=${encodeURIComponent(String(blancNumber).trim())}`
    : "";
  const data = await api(`/client/payment-links${query}`);
  return Array.isArray(data && data.links) ? data.links : [];
}

/**
 * The "Take payment" dialog for one policy: pay on this computer (walk-in) or
 * send a payment link (remote). The remote link is followed every few seconds
 * while the dialog is open, so it flips to "Paid" on its own.
 */
function promptCardPayment(row) {
  if (payDialogOpen) return;
  const blanc = String((row && row.BlancNumber) || "").trim();
  if (!blanc) return;
  if (!window.bridge || typeof window.bridge.OpenCheckout !== "function") {
    toast(t("history.payFailed"), "error");
    return;
  }
  payDialogOpen = true;

  const policy = String((row && row.PolicyNumber) || "").trim();
  const car = String((row && row.CarNumber) || "").trim();
  let closed = false;
  let busy = false;
  let link = null;
  let pollTimer = null;
  let optionButtons = [];

  const backdrop = el("div", null, { class: "confirm-backdrop" });
  const dialog = el("div", null, {
    class: "confirm-dialog history-pay-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "PayDialogTitle",
  });

  const header = el("div", null, { class: "confirm-header" });
  header.appendChild(
    el("span", "€", { class: "confirm-icon history-pay-icon", "aria-hidden": "true" })
  );
  header.appendChild(
    el("h2", t("history.payTitle"), {
      class: "confirm-title",
      id: "PayDialogTitle",
    })
  );
  dialog.appendChild(header);
  dialog.appendChild(
    el(
      "p",
      fmt(t("history.annulPolicy"), {
        policy: policy || "—",
        blanc: blanc || "—",
        car: car || "—",
      }),
      { class: "confirm-message history-pay-policy" }
    )
  );

  const body = el("div", null, { class: "history-pay-body" });
  dialog.appendChild(body);
  const status = el("p", null, { class: "history-pay-status", role: "status" });
  dialog.appendChild(status);

  const actions = el("div", null, { class: "confirm-actions" });
  const closeButton = el("button", t("history.payClose"), {
    class: "secondary",
    type: "button",
  });
  actions.appendChild(closeButton);
  dialog.appendChild(actions);
  backdrop.appendChild(dialog);

  const stopPoll = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    stopPoll();
    document.removeEventListener("keydown", keydown, true);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    payDialogOpen = false;
  };
  const keydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", keydown, true);

  const setOptionsDisabled = (disabled) => {
    for (const button of optionButtons) button.disabled = disabled;
  };

  const optionButton = (titleKey, hintKey, onPick) => {
    const button = el("button", null, {
      class: "history-pay-option",
      type: "button",
    });
    button.appendChild(
      el("strong", t(titleKey), { class: "history-pay-option-title" })
    );
    button.appendChild(
      el("span", t(hintKey), { class: "history-pay-option-hint" })
    );
    button.addEventListener("click", onPick);
    return button;
  };

  const renderStart = () => {
    body.replaceChildren();
    body.appendChild(el("p", t("history.payHint"), { class: "history-pay-hint" }));
    const walkIn = optionButton("history.payWalkIn", "history.payWalkInHint", () => {
      void startWalkIn();
    });
    const remote = optionButton("history.payRemote", "history.payRemoteHint", () => {
      void startRemote();
    });
    optionButtons = [walkIn, remote];
    body.appendChild(walkIn);
    body.appendChild(remote);
  };

  const showOpened = (data) => {
    body.replaceChildren();
    body.appendChild(el("p", t("history.payOpened"), { class: "history-pay-opened" }));
    const amount = formatPaymentMoney(data.totalAmount, data.currency);
    if (amount) {
      body.appendChild(
        el("p", fmt(t("history.payAmount"), { amount }), {
          class: "history-pay-amount",
        })
      );
    }
    status.textContent = "";
    status.className = "history-pay-status";
  };

  async function copyLinkText(url) {
    if (!url) return false;
    try {
      if (window.bridge && typeof window.bridge.CopyText === "function") {
        const result = await window.bridge.CopyText(String(url));
        if (result && result.ok === false) throw new Error(result.error || "");
      } else if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(String(url));
      } else {
        throw new Error(t("history.payLinkCopyFailed"));
      }
      toast(t("history.payLinkCopied"), "success");
      return true;
    } catch (err) {
      console.error("Could not copy the payment link:", err);
      toast(t("history.payLinkCopyFailed"), "error");
      return false;
    }
  }

  async function openCheckout(url) {
    if (!url) return;
    try {
      const result = await window.bridge.OpenCheckout(String(url));
      if (result && result.ok === false) {
        toast(result.error || t("history.payFailed"), "error");
      }
    } catch (err) {
      console.error("Could not open Stripe Checkout:", err);
      toast(t("history.payFailed"), "error");
    }
  }

  async function startWalkIn() {
    if (busy) return;
    busy = true;
    setOptionsDisabled(true);
    status.className = "history-pay-status";
    status.textContent = t("history.payOpening");
    try {
      const data = await api(checkoutPath(blanc), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "walk_in" }),
      });
      if (!data || !data.url) throw new Error(t("history.payFailed"));
      const opened = await window.bridge.OpenCheckout(String(data.url));
      if (opened && opened.ok === false) {
        throw new Error(opened.error || t("history.payFailed"));
      }
      busy = false;
      showOpened(data);
    } catch (err) {
      busy = false;
      setOptionsDisabled(false);
      console.error("Failed to start the card payment:", err);
      status.className = "history-pay-status is-error";
      status.textContent = (err && err.message) || t("history.payFailed");
    }
  }

  async function cancelLink() {
    if (busy || !link || !link.id) return;
    busy = true;
    try {
      const data = await api(`/client/payment-links/${Number(link.id)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      busy = false;
      toast(t("history.payLinkCancelledToast"), "success");
      showLink({ ...link, status: (data && data.status) || "cancelled" });
    } catch (err) {
      busy = false;
      console.error("Could not cancel the payment link:", err);
      toast((err && err.message) || t("history.payFailed"), "error");
    }
  }

  async function createRemoteLink() {
    if (busy) return;
    busy = true;
    stopPoll();
    status.className = "history-pay-status";
    status.textContent = t("history.payCreating");
    try {
      const data = await api(checkoutPath(blanc), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "remote" }),
      });
      if (!data || !data.url) throw new Error(t("history.payFailed"));
      // Automatic hand-off: copy the new link, close the dialog and stay on the
      // History dashboard (the copy toast is shown there). Only if the
      // clipboard fails do we fall back to the link view below.
      const copied = await copyLinkText(data.url);
      busy = false;
      if (copied) {
        close();
        return;
      }
      showLink({
        id: data.linkId,
        url: data.url,
        totalAmount: data.totalAmount,
        creditAmount: data.creditAmount,
        currency: data.currency,
        expiresAt: data.expiresAt,
        status: "open",
        channel: "remote",
      });
    } catch (err) {
      busy = false;
      console.error("Failed to create the payment link:", err);
      status.className = "history-pay-status is-error";
      status.textContent = (err && err.message) || t("history.payFailed");
      if (link) {
        if (link.status === "open") startPoll();
      } else {
        setOptionsDisabled(false);
      }
    }
  }

  async function startRemote() {
    if (busy) return;
    busy = true;
    setOptionsDisabled(true);
    status.className = "history-pay-status";
    status.textContent = t("history.payCreating");
    let existing = null;
    try {
      // A link that is still open for this policy is shown again instead of
      // making a new one every time the broker opens the dialog.
      try {
        const links = await loadPaymentLinks(blanc);
        existing = links.find(
          (item) => item.channel === "remote" && item.status === "open" && item.url
        );
      } catch (err) {
        console.warn("Could not read the payment links:", err);
      }
      busy = false;
      if (existing) {
        // The link was already created earlier: copy that same link and close
        // the dialog instead of showing it again.
        const copied = await copyLinkText(existing.url);
        if (copied) {
          close();
          return;
        }
        showLink(existing);
        return;
      }
      await createRemoteLink();
    } catch (err) {
      busy = false;
      setOptionsDisabled(false);
      console.error("Failed to create the payment link:", err);
      status.className = "history-pay-status is-error";
      status.textContent = (err && err.message) || t("history.payFailed");
    }
  }

  const startPoll = () => {
    stopPoll();
    pollTimer = setInterval(() => {
      void pollLink();
    }, 4000);
  };

  async function pollLink() {
    const shown = link;
    if (closed || !shown || !shown.id || shown.status !== "open") return;
    let links;
    try {
      links = await loadPaymentLinks(blanc);
    } catch (err) {
      return; // a failed poll is quiet: the next one tries again
    }
    if (closed || link !== shown) return;
    const fresh = links.find((item) => Number(item.id) === Number(shown.id));
    if (!fresh || fresh.status === shown.status) return;
    const becamePaid = fresh.status === "paid";
    const becameFailed = fresh.status === "failed";
    showLink({ ...shown, ...fresh });
    if (becamePaid) {
      toast(t("history.payLinkPaid"), "success");
      void loadHistory();
    } else if (becameFailed) {
      toast(t("history.payLinkFailed"), "error");
    }
  }

  const showLink = (next) => {
    link = next;
    stopPoll();
    body.replaceChildren();
    status.className = "history-pay-status";
    status.textContent = "";

    const amount = formatPaymentMoney(link.totalAmount, link.currency);
    if (amount) {
      body.appendChild(
        el("p", fmt(t("history.payAmount"), { amount }), {
          class: "history-pay-amount",
        })
      );
    }
    body.appendChild(el("p", t("history.payLinkHint"), { class: "history-pay-note" }));

    const box = el("div", null, { class: "history-pay-link-box" });
    // The link itself is the copy control: clicking it puts the URL on the
    // clipboard and closes the dialog again (the "link copied" note is shown
    // on the History page). A small always-visible hint inside the field and
    // the hand cursor say that it can be clicked; no separate Copy link button.
    const linkUrl = el("code", link.url || "", {
      class: "history-pay-link-url",
      role: "button",
      tabindex: link.url ? "0" : "-1",
      title: t("history.payLinkClickHint"),
      "data-copy-hint": t("history.payLinkClickHint"),
      "aria-label": `${t("history.payLinkCopy")}: ${link.url || ""}`,
    });
    const copyUrl = async () => {
      if (!link.url) return;
      const copied = await copyLinkText(link.url);
      if (copied) close();
    };
    linkUrl.addEventListener("click", () => void copyUrl());
    linkUrl.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      void copyUrl();
    });
    box.appendChild(linkUrl);

    const linkActions = el("div", null, { class: "history-pay-link-actions" });
    const openButton = el("button", t("history.payLinkOpen"), {
      class: "secondary",
      type: "button",
    });
    openButton.addEventListener("click", () => void openCheckout(link.url));
    const newButton = el("button", t("history.payLinkNew"), {
      class: "secondary",
      type: "button",
    });
    newButton.addEventListener("click", () => void createRemoteLink());
    const cancelButton = el("button", t("history.payLinkCancel"), {
      class: "secondary",
      type: "button",
    });
    cancelButton.addEventListener("click", () => void cancelLink());
    linkActions.appendChild(openButton);
    linkActions.appendChild(newButton);
    linkActions.appendChild(cancelButton);
    box.appendChild(linkActions);
    body.appendChild(box);

    const live = el("p", null, { class: "history-pay-link-state", role: "status" });
    const expiry = el("p", null, { class: "history-pay-link-expiry" });
    body.appendChild(live);
    body.appendChild(expiry);

    live.classList.toggle("is-paid", link.status === "paid");
    live.classList.toggle(
      "is-bad",
      link.status === "expired" ||
        link.status === "cancelled" ||
        link.status === "failed"
    );
    if (link.status === "paid") live.textContent = `✓ ${t("history.payLinkPaid")}`;
    else if (link.status === "expired") live.textContent = t("history.payLinkExpired");
    else if (link.status === "cancelled") live.textContent = t("history.payLinkCancelled");
    else if (link.status === "failed") live.textContent = t("history.payLinkFailed");
    else live.textContent = t("history.payLinkWaiting");
    expiry.textContent =
      link.status === "open" && link.expiresAt
        ? fmt(t("history.payLinkExpires"), {
            time: formatDateTime(link.expiresAt),
          })
        : "";
    newButton.hidden = !(
      link.status === "expired" ||
      link.status === "cancelled" ||
      link.status === "failed"
    );
    cancelButton.hidden = link.status !== "open";
    openButton.hidden = link.status === "paid" || link.status === "failed";
    if (link.status === "open" && link.id) startPoll();
  };

  renderStart();
  document.body.appendChild(backdrop);
}

/** The persistent notice above the table (an archived request), or null. */
function historyNotice() {
  if (!state.notice) return null;
  const box = el("div", null, { class: "history-notice", role: "alert" });
  const head = el("div", null, { class: "history-notice-head" });
  head.appendChild(el("h3", t("history.archivedTitle")));
  const dismiss = el("button", "✕", {
    class: "history-notice-dismiss",
    type: "button",
    title: t("history.archivedDismiss"),
    "aria-label": t("history.archivedDismiss"),
  });
  dismiss.addEventListener("click", () => {
    state.notice = null;
    refreshResults();
  });
  head.appendChild(dismiss);
  box.appendChild(head);
  box.appendChild(
    el(
      "p",
      fmt(t("history.archivedBody"), {
        policy: state.notice.policyNumber || "—",
        blanc: state.notice.blancNumber || "—",
      })
    )
  );
  return box;
}


function historyTotals() {
  const box = el("div", null, { class: "history-totals", "aria-live": "polite" });
  const totals = state.totals;
  const count = Number(totals && totals.count) || 0;

  const countText = el("span");
  countText.appendChild(document.createTextNode(`${t("history.totalsCount")} `));
  countText.appendChild(el("strong", String(count)));
  box.appendChild(countText);

  // A hidden-prices account gets no sum at all: the server sends null, so there
  // is no figure to print (and "0,00" would be a lie).
  if (pricesVisible() && totals && totals.price !== null && totals.price !== undefined) {
    const priceText = el("span");
    priceText.appendChild(document.createTextNode(`${t("history.totalsSum")} `));
    priceText.appendChild(el("strong", formatEuro(totals.price, getLang())));
    box.appendChild(priceText);
  }

  const other = Number(totals && totals.otherCurrency) || 0;
  if (other > 0) {
    box.appendChild(el("span", fmt(t("history.totalsOtherCurrency"), { n: other })));
  }
  // The server caps a page; saying so is better than a silent cut.
  if (state.rows.length >= state.limit) {
    box.appendChild(el("span", fmt(t("history.limitReached"), { n: state.limit })));
  }
  return box;
}

function historyEmpty(message, kind) {
  const box = el("div", null, { class: `history-empty${kind ? ` ${kind}` : ""}` });
  box.appendChild(el("p", message));
  if (kind !== "error") box.appendChild(el("p", t("history.emptyHint")));
  return box;
}

function historySkeleton() {
  const box = el("div", null, { class: "history-table-wrap" });
  for (let i = 0; i < 7; i++) {
    box.appendChild(el("div", null, { class: "history-skeleton" }));
  }
  return box;
}

/** Repaint what the search produced, without touching the filter inputs. */
function refreshResults() {
  const host = document.getElementById("HistoryResults");
  if (!host) return;

  if (state.loading) {
    host.replaceChildren(historySkeleton());
    return;
  }
  if (state.error) {
    host.replaceChildren(historyEmpty(state.error, "error"));
    return;
  }
  if (state.rows.length === 0) {
    // An author filter that matched nothing is its own answer: the account
    // exists, it simply has no policy in what the other filters allow.
    const author = authorFilterText();
    const notice = historyNotice();
    host.replaceChildren(
      ...(notice ? [notice] : []),
      historyEmpty(
        author
          ? fmt(t("history.authorNoResults"), { name: author })
          : t("history.empty")
      )
    );
    return;
  }
  const notice = historyNotice();
  host.replaceChildren(
    ...(notice ? [notice] : []),
    historyTable(),
    historyTotals()
  );
}

// ---------------------------------------------------------------------------
// Excel export
//
// The table is handed to the main process as a plain sheet description and it
// writes a real .xlsx (src/xlsx.js). Nothing is sent to the server: the file is
// the rows this page already has in hand, and the broker chooses where it goes in
// the save dialog.
// ---------------------------------------------------------------------------

/**
 * One cell of the export, typed the way the workbook writer understands: the day
 * as the ISO day it can turn into a date, a price as a number Excel can add up,
 * and the words the table shows ("Гранична", "Активна") for everything else.
 */
function historyExportValue(column, row) {
  const value = row ? row[column.key] : null;
  switch (column.key) {
    case "CreationDate":
      // The local calendar day of the timestamp, exactly as the cell prints it.
      // (historyDay() would read an empty value as 1970-01-01.)
      if (value === null || value === undefined || value === "") return "";
      return historyDay(value);
    case "FromClientRequest": {
      const source = historyRowSource(row);
      return source ? t(historySourceKey(source)) : "";
    }
    case "PaymentType":
      return t(historyPaymentKey(value));
    case "Annulled": {
      if (historyRowAnnulled(row)) return t("history.statusAnnulled");
      if (historyRowAnnulPending(row)) return t("history.statusAnnulPending");
      return t("history.statusLive");
    }
    case "Price": {
      const amount = Number(value);
      const missing =
        value === null || value === undefined || value === "" || !Number.isFinite(amount);
      return missing ? null : amount;
    }
    default:
      return value === null || value === undefined ? "" : String(value);
  }
}

/**
 * The sheet the export writes: the columns the table shows (a hidden-prices
 * account has no price column, so the file has none either), the rows the table is
 * showing - every filter, the author included, was applied by the server - in the
 * order it is sorted in, and the same totals that sit under it.
 */
function historyExportSheet() {
  // The annulment button is an action, not a fact: it has no cell in the file.
  const columns = visibleHistoryColumns(HISTORY_COLUMNS).filter(
    (column) => !column.actions
  );
  const rows = sortHistoryRows(state.rows, state.sort).map((row) =>
    columns.map((column) => historyExportValue(column, row))
  );
  return {
    name: t("history.exportSheetName"),
    columns: columns.map((column) => ({
      header: t(column.labelKey),
      type: column.type || "text",
      width: column.width,
    })),
    rows,
    footer: historyExportFooter(),
    notes: historyExportNotes(),
  };
}

/** The two figures under the table, as the workbook's own rows. */
function historyExportFooter() {
  const totals = state.totals;
  const count = Number(totals && totals.count) || 0;
  const footer = [
    { label: t("history.totalsCount"), value: count, type: "number" },
  ];
  // A hidden-prices account has no sum in the table either, so it has none here.
  if (pricesVisible() && totals && totals.price !== null && totals.price !== undefined) {
    footer.push({
      label: t("history.totalsSum"),
      value: totals.price,
      type: "money",
    });
  }
  return footer;
}

/** What the totals leave out - the same lines the table prints under them. */
function historyExportNotes() {
  const notes = [];
  const other = Number(state.totals && state.totals.otherCurrency) || 0;
  if (other > 0) notes.push(fmt(t("history.totalsOtherCurrency"), { n: other }));
  if (state.rows.length >= state.limit) {
    notes.push(fmt(t("history.limitReached"), { n: state.limit }));
  }
  return notes;
}

/** "history-2026-12-01_2026-12-10.xlsx": the file offered in the save dialog. */
function historyExportFileName() {
  const day = historyText(state.filters.date);
  const from = historyText(state.filters.dateFrom);
  const to = historyText(state.filters.dateTo);
  const range = day || (from && to ? `${from}_${to}` : from || to);
  return `history-${range || historyDay(new Date())}.xlsx`;
}

/**
 * Save what the table shows as an .xlsx. The main process builds and writes the
 * file (src/xlsx.js), so the only thing that can be said here is what happened:
 * a cancelled save dialog is not news, and a failure is a toast.
 */
async function exportHistory(button) {
  if (state.loading) return;
  if (state.rows.length === 0) {
    // Nothing on screen yet: say so instead of saving an empty workbook.
    toast(t("history.exportEmpty"));
    return;
  }
  if (!window.bridge || typeof window.bridge.ExportExcel !== "function") {
    toast(t("history.exportUnavailable"), "error");
    return;
  }

  const label = button.textContent;
  button.disabled = true;
  button.textContent = t("history.exporting");
  try {
    const result = await window.bridge.ExportExcel({
      filename: historyExportFileName(),
      sheet: historyExportSheet(),
    });
    if (result && result.canceled) return;
    if (!result || result.ok !== true) {
      throw new Error((result && result.error) || t("history.exportFailed"));
    }
    const saved = String(result.path || "").split(/[\\/]/).pop();
    toast(fmt(t("history.exportSaved"), { name: saved }), "success");
  } catch (err) {
    console.error("Failed to export the history:", err);
    toast((err && err.message) || t("history.exportFailed"), "error");
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function init() {
  render();
  // A message the request page left on its way back here ("request finished",
  // "request deleted", …).
  const flash = takeFlashToast();
  if (flash) toast(t(flash.key), flash.type || "");
  void loadHistory();
  // Coming back to the window after the office wrote a policy: read it again,
  // instead of making the broker run the search again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void loadHistory();
  });
}

init();
