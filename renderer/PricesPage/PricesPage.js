"use strict";

// The Set Prices tab: what the broker charges his customer by card for each
// type of insurance (vehicle type x duration), and the credit each price leaves
// him.
//
// Two calls, both scoped by the server to this account's own broker:
//
//   GET /client/prices   the grid, the office's price per cell ("ours"), the
//                        broker's saved prices, and the card constants
//   PUT /client/prices   save the prices - each must be more than the base cost
//                        of its cell: our price + 1.00 tax + the card fee
//
// The leftover next to a price is total - base cost: what lands on the broker's
// balance as credit when the customer pays. It is calculated here from the card
// constants the server sent, with the same formula the server validates with
// (InsuranceServer/Requests/BrokerPrices.js) - the server still has the last
// word on save.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const Nav = document.getElementById("Nav");
const LogoutButton = document.getElementById("LogoutButton");
const LangSwitchHost = document.getElementById("LangSwitch");

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

const state = {
  loading: true,
  error: "",
  hidden: false,
  types: [],
  durations: [],
  ours: {},
  saved: {},
  // "Auto:15" -> the text in that cell's box (kept while the page re-renders).
  draft: {},
  card: { tax: 1, feePercent: 1.5, feeFixed: 0.25 },
  saving: false,
};

const TYPE_LABEL_KEYS = {
  Auto: "requests.options.vehicleType.automobile",
  Motor: "requests.options.vehicleType.motor",
  Bus: "requests.options.vehicleType.bus",
  Trailer: "requests.options.vehicleType.trailer",
};

// ---------------------------------------------------------------------------
// The base cost of one price
// ---------------------------------------------------------------------------

const draftKey = (type, duration) => `${type}:${Number(duration)}`;
const taxCents = () => Math.round(state.card.tax * 100);
const fixedCents = () => Math.round(state.card.feeFixed * 100);

/** What Stripe keeps from `totalCents` (percent, then the fixed part). */
function feeCentsFor(totalCents) {
  return (
    Math.round(totalCents * (state.card.feePercent / 100)) + fixedCents()
  );
}

/** The smallest total (in cents) that is strictly MORE than its base cost. */
function minimumTotalCents(ourCents) {
  const net = ourCents + taxCents() + fixedCents();
  let guess = Math.ceil(net / (1 - state.card.feePercent / 100));
  const base = (total) => ourCents + taxCents() + feeCentsFor(total);
  while (base(guess) >= guess) guess += 1;
  while (guess > 0 && base(guess - 1) < guess - 1) guess -= 1;
  return guess;
}

/** The office's price for one cell, or null when it has none. */
function ourPriceFor(type, duration) {
  const row = state.ours && state.ours[type];
  if (!row) return null;
  const value = Number(row[String(Number(duration))]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The verdict of one cell's box: { unavailable } (the office has no price
 * there), { empty }, { invalid }, { below, minimumCents } or
 * { ok, leftoverCents }.
 */
function cellVerdict(type, duration, raw) {
  const ourPrice = ourPriceFor(type, duration);
  if (ourPrice === null) return { unavailable: true };
  const text = String(raw === undefined || raw === null ? "" : raw).trim();
  if (!text) return { empty: true };
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return { invalid: true };
  const ourCents = Math.round(ourPrice * 100);
  const totalCents = Math.round(value * 100);
  const baseCents = ourCents + taxCents() + feeCentsFor(totalCents);
  if (totalCents <= baseCents) {
    return { below: true, minimumCents: minimumTotalCents(ourCents) };
  }
  return { ok: true, leftoverCents: totalCents - baseCents };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

function typeLabel(type) {
  const key = TYPE_LABEL_KEYS[type];
  return key ? t(key) : String(type || "");
}

function durationLabel(days) {
  if (Number(days) === 15) return t("requests.options.duration.days15");
  if (Number(days) === 30) return t("requests.options.duration.month1");
  if (Number(days) === 90) return t("requests.options.duration.months3");
  return fmt(t("prices.days"), { n: Number(days) });
}

// ---------------------------------------------------------------------------
// Header, navigation, language
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("prices.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);
}

function renderNav() {
  renderBrokerNav(Nav, "prices");
}

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function loadPrices() {
  state.loading = true;
  state.error = "";
  state.hidden = false;
  render();

  try {
    const data = await api("/client/prices");
    state.types = Array.isArray(data && data.grid && data.grid.types)
      ? data.grid.types
      : [];
    state.durations = Array.isArray(data && data.grid && data.grid.durations)
      ? data.grid.durations
      : [];
    state.ours = (data && data.ours) || {};
    state.saved = (data && data.prices) || {};
    if (data && data.card) state.card = data.card;

    // The boxes start with what the broker saved last time.
    state.draft = {};
    for (const type of state.types) {
      for (const duration of state.durations) {
        const row = state.saved[type];
        const value = row ? row[String(Number(duration))] : undefined;
        if (
          value !== undefined &&
          value !== null &&
          String(value).trim() !== ""
        ) {
          state.draft[draftKey(type, duration)] = String(Number(value));
        }
      }
    }
  } catch (err) {
    if (err && err.code === "prices_hidden") {
      state.hidden = true;
    } else {
      console.error("Failed to load the prices:", err);
      state.error = (err && err.message) || t("prices.error");
    }
  } finally {
    state.loading = false;
    render();
  }
}


// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function render() {
  renderHeader();
  renderNav();

  const toolbar = el("div", null, { class: "page-head" });
  const heading = el("div", null, { class: "page-heading" });
  heading.appendChild(el("h2", t("prices.title")));
  toolbar.appendChild(heading);
  Content.replaceChildren(toolbar, body());
}

/** The grid, the note and the Save button - or what stands in for them. */
function body() {
  if (state.hidden) return priceMessage(t("prices.hidden"));
  if (state.loading) return priceMessage(t("prices.loading"));
  if (state.error) {
    const box = priceMessage(state.error, "error");
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => void loadPrices());
    box.appendChild(retry);
    return box;
  }

  const holder = el("div", null, { class: "prices-body" });
  holder.appendChild(el("p", t("prices.subtitle"), { class: "prices-note" }));
  holder.appendChild(priceTable());
  holder.appendChild(priceActions());
  return holder;
}

/** A quiet, centred explanation: loading, refused, hidden or failed. */
function priceMessage(message, kind) {
  const box = el("div", null, {
    class: `prices-message${kind ? ` ${kind}` : ""}`,
  });
  box.appendChild(el("p", message));
  return box;
}

function priceTable() {
  const wrapper = el("div", null, { class: "prices-table-wrap" });
  const table = el("table", null, { class: "prices-table" });

  const head = el("thead");
  const headRow = el("tr");
  headRow.appendChild(el("th", t("prices.columns.type")));
  for (const duration of state.durations) {
    headRow.appendChild(el("th", durationLabel(duration)));
  }
  head.appendChild(headRow);
  table.appendChild(head);

  const tbody = el("tbody");
  for (const type of state.types) {
    const tr = el("tr");
    tr.appendChild(el("th", typeLabel(type), { class: "prices-type" }));
    for (const duration of state.durations) {
      tr.appendChild(priceCell(type, duration));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrapper.appendChild(table);
  return wrapper;
}

/** One cell: the office's price, the broker's box and the leftover it gives. */
function priceCell(type, duration) {
  const td = el("td");
  const cell = el("div", null, { class: "prices-cell" });
  td.appendChild(cell);

  const ourPrice = ourPriceFor(type, duration);
  if (ourPrice === null) {
    cell.appendChild(el("span", t("prices.noInsurancePrice"), { class: "prices-empty" }));
    return td;
  }
  cell.appendChild(
    el(
      "span",
      fmt(t("prices.insurancePrice"), { amount: formatEuro(ourPrice, getLang()) }),
      { class: "prices-our" }
    )
  );

  const key = draftKey(type, duration);
  const input = el("input", null, {
    type: "number",
    step: "0.01",
    min: "0",
    inputmode: "decimal",
    class: "prices-input",
    "aria-label": `${typeLabel(type)} - ${durationLabel(duration)}`,
  });
  input.value = state.draft[key] || "";
  const note = el("span", "\u2014", { class: "prices-leftover" });

  const refresh = () => {
    const verdict = cellVerdict(type, duration, state.draft[key]);
    note.className = "prices-leftover";
    if (verdict.ok) {
      note.classList.add("is-ok");
      note.textContent = fmt(t("prices.leftover"), {
        amount: formatEuro(verdict.leftoverCents / 100, getLang()),
      });
    } else if (verdict.below) {
      note.classList.add("is-bad");
      note.textContent = fmt(t("prices.minimum"), {
        amount: formatEuro(verdict.minimumCents / 100, getLang()),
      });
    } else if (verdict.invalid) {
      note.classList.add("is-bad");
      note.textContent = t("prices.invalidPrice");
    } else {
      note.textContent = "\u2014";
    }
  };

  input.addEventListener("input", () => {
    state.draft[key] = input.value;
    refresh();
  });

  cell.appendChild(input);
  cell.appendChild(note);
  refresh();
  return td;
}

function priceActions() {
  const bar = el("div", null, { class: "prices-actions" });
  const save = el("button", state.saving ? t("prices.saving") : t("prices.save"), {
    type: "button",
  });
  save.disabled = state.saving;
  save.addEventListener("click", () => void savePrices());
  bar.appendChild(save);
  return bar;
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

async function savePrices() {
  if (state.saving) return;

  const prices = {};
  for (const type of state.types) {
    for (const duration of state.durations) {
      const key = draftKey(type, duration);
      const raw = state.draft[key];
      const verdict = cellVerdict(type, duration, raw);
      if (verdict.unavailable || verdict.empty) continue;
      if (verdict.invalid || verdict.below) {
        toast(t("prices.fixErrors"), "error");
        return;
      }
      if (!prices[type]) prices[type] = {};
      prices[type][String(Number(duration))] = Number(
        String(raw).trim().replace(",", ".")
      );
    }
  }

  state.saving = true;
  render();
  try {
    const data = await api("/client/prices", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prices }),
    });
    if (data && data.prices) state.saved = data.prices;
    toast(t("prices.saved"), "success");
  } catch (err) {
    console.error("Failed to save the prices:", err);
    toast((err && err.message) || t("prices.saveFailed"), "error");
  } finally {
    state.saving = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

void loadPrices();

