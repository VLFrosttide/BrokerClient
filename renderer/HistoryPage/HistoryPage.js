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

// The open filters and the chosen sort survive a reload of the tab (and the app),
// so coming back to History does not start from scratch. They are the ONLY things
// stored: the rows are always read again from the server.
const state = {
  filters: Object.assign(defaultHistoryRange(), {
    date: "",
    policyNumber: "",
    blancNumber: "",
    carNumber: "",
    kind: "",
    payment: "",
    annulled: false,
  }),
  sort: { key: "CreationDate", dir: "desc" },
  rows: [],
  totals: { count: 0, priced: 0, price: null, otherCurrency: 0 },
  broker: null,
  limit: HISTORY_PAGE_LIMIT,
  loading: true,
  error: "",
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

  const kind = el("select");
  kind.appendChild(el("option", t("history.any"), { value: "" }));
  for (const value of HISTORY_KINDS) {
    kind.appendChild(el("option", t(historyKindKey(value)), { value }));
  }
  kind.value = state.filters.kind || "";
  kind.addEventListener("change", () => {
    state.filters.kind = kind.value;
    rememberSearch();
    void loadHistory();
  });
  addField("kind", "history.kind", kind);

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
      policyNumber: "",
      blancNumber: "",
      carNumber: "",
      kind: "",
      payment: "",
      annulled: false,
    });
    rememberSearch();
    render();
    void loadHistory();
  });
  const applyButton = el("button", t("history.search"), { type: "button" });
  applyButton.addEventListener("click", () => void loadHistory());
  actions.appendChild(clearButton);
  actions.appendChild(applyButton);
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

  const toolbar = el("div", null, { class: "page-head" });
  const heading = el("div", null, { class: "page-heading" });
  heading.appendChild(el("h2", t("history.title")));
  toolbar.appendChild(heading);
  toolbar.appendChild(el("div", null, { class: "spacer" }));

  const refresh = el("button", t("refresh"), { type: "button", class: "secondary" });
  refresh.addEventListener("click", () => void loadHistory());
  toolbar.appendChild(refresh);

  const note = el("p", null, { class: "history-note", id: "HistoryNote" });
  const results = el("div", null, { id: "HistoryResults" });

  Content.replaceChildren(toolbar, note, filterBar(), results);
  applyNote();
  refreshResults();
}

// ---------------------------------------------------------------------------
// The results
// ---------------------------------------------------------------------------

// The columns of the table. `prices` marks the one an account may not see: it is
// left out entirely (not blanked) when the server says prices are hidden.
const HISTORY_COLUMNS = [
  { key: "CreationDate", labelKey: "history.columns.date" },
  { key: "PolicyNumber", labelKey: "history.columns.policy" },
  { key: "BlancNumber", labelKey: "history.columns.blanc", number: true },
  { key: "CarNumber", labelKey: "history.columns.car" },
  { key: "Kind", labelKey: "history.columns.kind" },
  { key: "Price", labelKey: "history.columns.price", number: true, prices: true },
  { key: "PaymentType", labelKey: "history.columns.payment" },
  { key: "Annulled", labelKey: "history.columns.status" },
];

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
    case "Kind":
      return t(historyKindKey(value));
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

/** The status cell: a small pill, so an annulled policy is unmistakable. */
function historyStatusCell(row) {
  const annulled = historyRowAnnulled(row);
  return el("span", t(annulled ? "history.statusAnnulled" : "history.statusLive"), {
    class: `history-status ${annulled ? "is-annulled" : "is-live"}`,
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

function historyTable() {
  const visibleColumns = HISTORY_COLUMNS.filter(
    (column) => !column.prices || pricesVisible()
  );

  const wrapper = el("div", null, { class: "history-table-wrap" });
  const table = el("table", null, { class: "history-table" });

  const head = el("thead");
  const headRow = el("tr");
  for (const column of visibleColumns) headRow.appendChild(historyHeaderCell(column));
  head.appendChild(headRow);
  table.appendChild(head);

  const body = el("tbody");
  for (const entry of sortHistoryRows(state.rows, state.sort)) {
    const tr = el("tr", null, {
      class: historyRowAnnulled(entry) ? "history-row-annulled" : "",
    });
    for (const column of visibleColumns) {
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

/** The line under the heading: whose history this is, and what is hidden. */
function applyNote() {
  const note = document.getElementById("HistoryNote");
  if (!note) return;
  const parts = [];
  if (state.broker && (state.broker.name || state.broker.code)) {
    parts.push(
      state.broker.code
        ? `${state.broker.name} (${state.broker.code})`
        : String(state.broker.name)
    );
  }
  if (state.broker && state.broker.hidePrices) {
    parts.push(t("history.pricesHidden"));
  }
  note.textContent = parts.join(" · ");
  note.style.display = parts.length ? "" : "none";
}

/** "12 policies · €1 240,00", plus what the search could not add up. */
function historyTotals() {
  const box = el("div", null, { class: "history-totals", "aria-live": "polite" });
  const count = Number(state.totals && state.totals.count) || 0;

  const countText = el("span");
  countText.appendChild(document.createTextNode(`${t("history.totalsCount")} `));
  countText.appendChild(el("strong", String(count)));
  box.appendChild(countText);

  // A hidden-prices account gets no sum at all: the server sends null, so there
  // is no figure to print (and "0,00" would be a lie).
  if (pricesVisible() && state.totals && state.totals.price !== null) {
    const priceText = el("span");
    priceText.appendChild(document.createTextNode(`${t("history.totalsSum")} `));
    priceText.appendChild(el("strong", formatEuro(state.totals.price, getLang())));
    box.appendChild(priceText);
  }

  const other = Number(state.totals && state.totals.otherCurrency) || 0;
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
  applyNote();

  if (state.loading) {
    host.replaceChildren(historySkeleton());
    return;
  }
  if (state.error) {
    host.replaceChildren(historyEmpty(state.error, "error"));
    return;
  }
  if (state.rows.length === 0) {
    host.replaceChildren(historyEmpty(t("history.empty")));
    return;
  }
  host.replaceChildren(historyTable(), historyTotals());
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function init() {
  render();
  void loadHistory();
  // Coming back to the window after the office wrote a policy: read it again,
  // instead of making the broker press Refresh.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void loadHistory();
  });
}

init();

