"use strict";

// The Bills tab: what this broker owes for the payment periods the office closed,
// and the balance those bills are settled against.
//
// Two requests, both scoped by the server:
//
//   GET /account            the account's own broker link (users.BrokerId) and
//                           whether it may see prices at all
//   GET /brokers/:id/bills  that broker's bills, newest period first, with the
//                           outstanding total, the balance and the period the
//                           office last closed (Requests/BrokerBills.js)
//
// The id is this account's own, and the endpoint refuses any other broker for a
// broker-linked login, so the page cannot reach a colleague's bills even by hand.
//
// The page is READ-ONLY on purpose: paying a bill records money on the broker's
// balance, which is the office's job (POST /brokers/:id/bills/pay is for its own
// screens). A broker reads here, and asks the office about a figure they doubt.
//
// Bills are in EUROS only (the broker business runs in EUR), so nothing asks for a
// currency: the amounts are printed by renderer/money.js like every other screen.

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
  bills: [],
  broker: null,
  outstanding: { total: 0, count: 0, oldestPeriodStart: null, lastUnpaidId: null },
  period: null,
  billingEnabled: true,
  // The server says this account works without prices: bills are not offered at
  // all (the tab is not drawn either - see renderer/appShell.js).
  hidden: false,
  loading: true,
  error: "",
};

// ---------------------------------------------------------------------------
// Header, navigation, language
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("bills.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);
}

function renderNav() {
  renderBrokerNav(Nav, "bills");
}

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/** "01/12/2026" in the broker's own language; the raw value if it is unusable. */
function formatBillDay(value) {
  if (!value) return "";
  const day = String(value).slice(0, 10);
  const date = new Date(`${day}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return day;
  const locale = getLang() === "en" ? "en-GB" : getLang() === "tr" ? "tr-TR" : "bg-BG";
  try {
    return date.toLocaleDateString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return day;
  }
}

async function loadBills(options) {
  const silent = Boolean(options && options.silent);
  if (!silent) {
    state.loading = true;
    state.error = "";
    state.hidden = false;
    render();
  }

  try {
    const account = await api("/account");
    // What the pills are drawn from (renderer/appShell.js).
    rememberPriceVisibility(Boolean(account && account.hidePrices));
    if (account && account.hidePrices) {
      state.hidden = true;
      return;
    }

    const brokerId = Number(account && account.brokerId) || getBrokerId();
    if (!Number.isInteger(brokerId) || brokerId <= 0) {
      throw new Error(t("bills.error"));
    }

    const data = await api(`/brokers/${brokerId}/bills`);
    state.bills = Array.isArray(data.bills) ? data.bills : [];
    state.broker = data.broker || null;
    state.outstanding = data.outstanding || state.outstanding;
    state.period = data.period || null;
    state.billingEnabled = data.billingEnabled !== false;
  } catch (err) {
    console.error("Failed to load the bills:", err);
    state.bills = [];
    state.error = (err && err.message) || t("bills.error");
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
  heading.appendChild(el("h2", t("bills.title")));
  const unpaid = Number(state.outstanding && state.outstanding.count) || 0;
  if (!state.hidden && unpaid > 0) {
    heading.appendChild(
      el("span", fmt(t("bills.outstandingCount"), { n: unpaid }), { class: "count-chip" })
    );
  }
  toolbar.appendChild(heading);
  toolbar.appendChild(el("div", null, { class: "spacer" }));

  Content.replaceChildren(toolbar, body());
}

/** The summary, the table and whatever stands in for them. */
function body() {
  if (state.hidden) {
    // Not "no bills yet": bills are not this account's business at all.
    return billEmpty(t("bills.hidden"), "", false);
  }
  if (state.loading) {
    return billSkeleton();
  }
  if (state.error) {
    const box = billEmpty(state.error, "error");
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => void loadBills());
    box.appendChild(retry);
    return box;
  }

  const holder = el("div", null, { class: "bills-body" });
  holder.appendChild(billSummary());
  if (state.bills.length === 0) {
    holder.appendChild(billEmpty(t("bills.empty"), ""));
    return holder;
  }
  holder.appendChild(billTable());
  return holder;
}

/** "Outstanding €120,00 · Balance €40,00 · Period ends 15/12/2026". */
function billSummary() {
  const box = el("div", null, { class: "bills-summary", "aria-live": "polite" });
  const outstanding = Number(state.outstanding && state.outstanding.total) || 0;
  const balance = Number(state.broker && state.broker.CashBalance) || 0;

  const figure = (labelKey, value, className) => {
    const item = el("div", null, {
      class: `bills-figure${className ? ` ${className}` : ""}`,
    });
    item.appendChild(el("span", t(labelKey), { class: "bills-figure-label" }));
    item.appendChild(el("strong", value, { class: "bills-figure-value" }));
    return item;
  };

  box.appendChild(
    figure(
      "bills.outstanding",
      formatEuro(outstanding, getLang()),
      outstanding > 0 ? "is-due" : "is-settled"
    )
  );
  box.appendChild(figure("bills.balance", formatEuro(balance, getLang())));

  const periodEnd = state.period && state.period.periodEnd;
  if (periodEnd) {
    const item = figure("bills.period", formatBillDay(periodEnd));
    item.appendChild(el("span", t("bills.periodHint"), { class: "bills-figure-note" }));
    box.appendChild(item);
  }

  // Billing switched off on the server: the figures above are what is known, but
  // nothing new is billed until the office turns it on. Said plainly rather than
  // leaving a broker wondering why the list stopped growing.
  if (!state.billingEnabled) {
    box.appendChild(el("p", t("bills.notEnabled"), { class: "bills-note" }));
  }
  return box;
}

/** One bill of the list: the period, what it charges, and whether it is paid. */
function billRow(bill) {
  const tr = el("tr", null, { class: bill.status === "paid" ? "is-paid" : "is-open" });

  const period = el("td");
  period.appendChild(
    el("span", `${formatBillDay(bill.periodStart)} – ${formatBillDay(bill.periodEnd)}`, {
      class: "bills-period",
    })
  );
  if (Number(bill.carriedOver)) {
    period.appendChild(
      el(
        "span",
        fmt(t("bills.carriedOver"), { amount: formatEuro(bill.carriedOver, getLang()) }),
        { class: "bills-cell-note" }
      )
    );
  }
  tr.appendChild(period);

  const policies = el("td", null, { class: "is-number" });
  policies.appendChild(document.createTextNode(String(Number(bill.policyCount) || 0)));
  if (Number(bill.annulledCount)) {
    policies.appendChild(
      el("span", fmt(t("bills.annulled"), { n: bill.annulledCount }), {
        class: "bills-cell-note",
      })
    );
  }
  tr.appendChild(policies);

  tr.appendChild(el("td", formatEuro(bill.charges, getLang()) || "—", { class: "is-number" }));
  tr.appendChild(
    el("td", Number(bill.refund) ? formatEuro(bill.refund, getLang()) : "—", {
      class: "is-number",
    })
  );

  const amount = el("td", null, { class: "is-number bills-amount" });
  amount.appendChild(el("strong", formatEuro(bill.amount, getLang())));
  if (bill.originalAmount !== null && bill.originalAmount !== undefined) {
    amount.appendChild(
      el(
        "span",
        fmt(t("bills.adjusted"), { amount: formatEuro(bill.originalAmount, getLang()) }),
        { class: "bills-cell-note", title: bill.adjustReason || "" }
      )
    );
  }
  tr.appendChild(amount);

  const status = el("td");
  const paid = bill.status === "paid";
  status.appendChild(
    el("span", t(paid ? "bills.status.paid" : "bills.status.open"), {
      class: `bills-status ${paid ? "is-paid" : "is-open"}`,
    })
  );
  if (paid && bill.paidAt) {
    status.appendChild(
      el("span", fmt(t("bills.paidAt"), { date: formatDateTime(bill.paidAt) }), {
        class: "bills-cell-note",
      })
    );
  }
  tr.appendChild(status);

  return tr;
}

function billTable() {
  const columns = [
    "bills.columns.period",
    "bills.columns.policies",
    "bills.columns.charges",
    "bills.columns.refund",
    "bills.columns.amount",
    "bills.columns.status",
  ];

  const wrapper = el("div", null, { class: "bills-table-wrap" });
  const table = el("table", null, { class: "bills-table" });

  const head = el("thead");
  const headRow = el("tr");
  for (const key of columns) headRow.appendChild(el("th", t(key)));
  head.appendChild(headRow);
  table.appendChild(head);

  const body = el("tbody");
  for (const bill of state.bills) body.appendChild(billRow(bill));
  table.appendChild(body);

  wrapper.appendChild(table);
  return wrapper;
}

/** A quiet, centred explanation: empty, refused, or failed. */
function billEmpty(message, kind, withHint) {
  const box = el("div", null, { class: `bills-empty${kind ? ` ${kind}` : ""}` });
  box.appendChild(el("p", message));
  if (kind !== "error" && withHint !== false) {
    box.appendChild(el("p", t("bills.emptyHint"), { class: "muted" }));
  }
  return box;
}

function billSkeleton() {
  const box = el("div", null, { class: "bills-table-wrap" });
  for (let i = 0; i < 6; i++) {
    box.appendChild(el("div", null, { class: "bills-skeleton" }));
  }
  box.setAttribute("aria-busy", "true");
  box.title = t("bills.loading");
  return box;
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

void loadBills();

// Coming back to the window after the office closed a period: read the list again
// instead of making the broker reopen the tab. The refresh is silent - the old
// figures stay on screen until the new answer is in, so the page does not blink
// every time the window is focused.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void loadBills({ silent: true });
});
