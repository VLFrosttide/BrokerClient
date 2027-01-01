"use strict";

// One request, on its own page.
//
// The board only lists cards: every card opens this page. It shows the status,
// the conversation, the files and the answer - and, when there is something to
// do, the form: an empty one for a new request, and the correction form for a
// rejection that can still be fixed (see requestsStatus.js for the two hours).
//
// RequestsPage.js opens it and leaves the request id in localStorage
// (pageHandoff.js), because the window loads pages without a query string. The
// request itself is then read from the server, which is the source of truth for
// what may still be done with it.

const Content = document.getElementById("Content");
const HeaderSub = document.getElementById("HeaderSub");
const LangSwitchHost = document.getElementById("LangSwitch");
const LogoutButton = document.getElementById("LogoutButton");

const REQUESTS_PAGE = "renderer/RequestsPage/RequestsPage.html";
const HISTORY_PAGE = "renderer/HistoryPage/HistoryPage.html";

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

const state = {
  // "new" (nothing exists yet), "edit" (the form: a rejection being corrected,
  // or a pending request nobody has started on) or "view" (read-only).
  mode: "new",
  // What saving sends: "pending" (PUT - the new details) or "resubmit" (the
  // rejection sent again); "" for a brand-new request.
  submitMode: "",
  // The request's own length: "express" (all the Bulins facts) or "standard"
  // (policy details and files only). A new request starts with the board's saved
  // choice and can be switched; an existing one keeps the mode it was sent with
  // and only shows it.
  requestMode: DEFAULT_REQUEST_MODE,
  request: null,
  // The office holds the request (or took it while this page was open): what the
  // page is read-only for.
  claimLost: false,
  // Who holds it when it is not this page: "office" or "broker" (another
  // computer of the same broker).
  claimHeldBy: "",
  // Where the page was opened from: "requests" (the board) or "history".
  // The Back button returns there.
  origin: "requests",
  // An EMAIL policy of the History tab: a policy the office wrote without a
  // stored client request. It has no /client/requests/:id, so the page opens it
  // by its blanc number and shows its details and files read-only.
  policy: null,
  policyDocuments: [],
  // The blanc number the page was asked to open, so the heading can name it
  // while it loads (and if it turns out to be gone).
  policyBlancNumber: "",
  // The request has been moved to permanent storage: the server answered 410
  // and there is nothing to show but the explanation.
  archived: null,
  // A scan read out of Desktop\Scans, waiting for the new-request form to be
  // built from it (src/scans.js -> main.js -> ScansTake): { name, mimeType,
  // size, base64, fields, suspicious }. Taken once - a re-render (a language
  // change) must not fill from it again.
  scanPrefill: null,
  loading: false,
  error: "",
};

// The form currently on screen, so a re-render (a language change) can put back
// what the broker had typed instead of throwing it away.
let mountedForm = null;

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

function loadPage(target) {
  if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
    window.bridge.LoadNewPage(target);
    return;
  }
  window.location.href = target;
}

/**
 * Back to the board, with a toast for it to show (it is the page that appears,
 * so it is the page that shows the message).
 *
 * @param {{key: string, type?: string}} [flash]
 */
function goBack(flash) {
  // Leaving the page gives its lease back: the office (and the board) may treat
  // the request as work again at once, instead of waiting for it to run out.
  releaseClaim();
  if (flash && flash.key) storeFlashToast(flash.key, flash.type || "");
  loadPage(state.origin === "history" ? HISTORY_PAGE : REQUESTS_PAGE);
}

async function handleBack() {
  if (mountedForm && mountedForm.isDirty()) {
    const leave = await appConfirm(t("requests.form.leaveConfirm"), {
      title: t("requests.form.leaveTitle"),
      confirmLabel: t("requests.form.leave"),
      danger: true,
    });
    if (!leave) return;
  }
  goBack();
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader() {
  HeaderSub.textContent = username;
  HeaderSub.title = username;
  LangSwitchHost.replaceChildren(
    buildLangSwitch(() => {
      renderHeader();
      // Re-render with what is on screen, not with the request as it was when
      // the page opened: changing the language must not cost the typing.
      render();
    }).node
  );
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// The lease: who may change this request right now
// ---------------------------------------------------------------------------
// A PENDING request can still be corrected, but only while the office has not
// started on it. Opening the card takes a short lease on it (see the server's
// db/brokerRequests.js), which is renewed while the page is open and given back
// when it closes:
//
//   * the office's dashboard then shows the card as "the broker is editing this",
//     so nobody starts on details that are about to change;
//   * an employee who is already working on it holds the lease, and the request
//     opens read-only with the reason instead of a form that would fight them.
const CLAIM_RENEW_MS = 60000;
let claimTimer = null;

/** Take (or renew) the lease. False when somebody else has it or it is decided. */
async function takeClaim() {
  if (!state.request) return false;
  try {
    const data = await api(`/client/requests/${state.request.id}/claim`, {
      method: "POST",
    });
    if (data && data.request) state.request = data.request;
    return true;
  } catch (err) {
    if (err && err.status === 409) {
      // Who is on it decides what the page says: an employee filling in the
      // policy, or this broker's own other computer.
      state.claimHeldBy = err.code === "claimed_by_office" ? "office" : "broker";
      return false;
    }
    // An older server has no such endpoint (404), and a dropped connection is
    // not a refusal: the form opens, and the server refuses the save if somebody
    // else holds the lease by then.
    console.warn("Could not take the request's lease:", err);
    return true;
  }
}

function stopClaimRenewal() {
  if (claimTimer) {
    clearInterval(claimTimer);
    claimTimer = null;
  }
}

/** Keep the lease alive while this page is open. */
function startClaimRenewal() {
  stopClaimRenewal();
  claimTimer = setInterval(() => void renewClaim(), CLAIM_RENEW_MS);
}

async function renewClaim() {
  if (!state.request || state.mode !== "edit") return;
  try {
    await api(`/client/requests/${state.request.id}/claim`, { method: "POST" });
  } catch (err) {
    if (!err || err.status !== 409) return;
    // The office started on it (this page's lease had run out). The form is
    // stale from now on: say so, hand the lease back and show the request as it
    // is.
    stopClaimRenewal();
    toast(t("requests.editLost"), "error");
    await reloadRequest();
  }
}

/** Give the lease back: the page is closing, or the work is saved. */
function releaseClaim() {
  stopClaimRenewal();
  if (!state.request) return;
  api(`/client/requests/${state.request.id}/claim`, { method: "DELETE" }).catch(
    () => {}
  );
}

/**
 * Decide what this page can DO with the request, and take its lease when the
 * answer is "change it":
 *
 *   rejected and still correctable   → the correction form (send it again)
 *   pending and nobody started on it → the edit form (save the new details)
 *   anything else                    → read-only, with the reason
 */
async function enterMode() {
  const request = state.request;
  if (!request) return;
  state.claimLost = false;
  state.claimHeldBy = "";
  if (canResubmitRequest(request)) {
    // A rejection is nobody's work but the broker's, so no lease is taken.
    state.mode = "edit";
    state.submitMode = "resubmit";
    return;
  }
  if (normalizeRequestStatus(request.status) === "pending") {
    if (await takeClaim()) {
      state.mode = "edit";
      state.submitMode = "pending";
      startClaimRenewal();
      return;
    }
    state.claimLost = true;
  }
  state.mode = "view";
}

// Loading
// ---------------------------------------------------------------------------

/** An existing request keeps the mode it was sent with; an old one is express. */
function applyRequestMode(request) {
  const info = request ? parseBrokerInfo(request.body) : {};
  state.requestMode = normalizeRequestMode(info.mode);
}

// ---------------------------------------------------------------------------
// The mode switch
// ---------------------------------------------------------------------------

function requestModeName(mode) {
  return t(
    normalizeRequestMode(mode) === REQUEST_MODE_STANDARD
      ? "requests.mode.standard"
      : "requests.mode.express"
  );
}

function requestModeHint(mode) {
  return t(
    normalizeRequestMode(mode) === REQUEST_MODE_STANDARD
      ? "requests.mode.standardHint"
      : "requests.mode.expressHint"
  );
}

/** A small pill for a read-only request: which mode it was sent with. */
function requestModeChip(mode) {
  const current = normalizeRequestMode(mode);
  const chip = el("span", requestModeName(current), {
    class: `request-mode-chip is-${current}`,
  });
  chip.title = requestModeHint(current);
  return chip;
}

/** Switch a NEW request's mode at once: no question, the form just changes. */
function switchRequestMode(mode) {
  // An already sent request keeps the mode it was sent with: only the empty
  // form of a new request may switch.
  if (state.mode !== "new") return;
  const next = normalizeRequestMode(mode);
  if (next === state.requestMode) return;
  state.requestMode = next;
  storeRequestMode(next);
  // A re-render keeps the policy values; the client/car fields simply have no
  // place in Standard and come back empty if the broker switches back.
  render();
}

/** Both names, the active one highlighted; clicking one switches a NEW request's form. */
function requestModeSwitch() {
  const host = el("div", null, {
    class: "request-mode-switch",
    role: "group",
    "aria-label": t("requests.mode.title"),
  });
  for (const mode of REQUEST_MODES) {
    const active = state.requestMode === mode;
    const button = el("button", null, {
      type: "button",
      class: active ? "request-mode-option is-active" : "request-mode-option",
      "aria-pressed": active ? "true" : "false",
    });
    button.dataset.mode = mode;
    button.appendChild(
      el("span", requestModeName(mode), { class: "request-mode-name" })
    );
    button.appendChild(
      el("span", requestModeHint(mode), { class: "request-mode-hint" })
    );
    button.addEventListener("click", () => switchRequestMode(mode));
    host.appendChild(button);
  }
  return host;
}

async function loadRequest(id) {
  state.loading = true;
  state.error = "";
  state.archived = null;
  render();
  try {
    const data = await api(`/client/requests/${id}`);
    state.request = data.request || null;
    if (!state.request) throw new Error(t("requests.gone"));
    applyRequestMode(state.request);
    // Looking at it is reading it: the office's unread marker is cleared.
    if (state.request.unreadForBroker) {
      api(`/client/requests/${id}/seen`, { method: "POST" }).catch(() => {});
    }
    await enterMode();
  } catch (err) {
    console.error("Failed to load the request:", err);
    if (err && err.status === 410 && err.code === "archived") {
      // Its files were moved to permanent storage: nothing can be shown or
      // printed, and retrying would only fail again.
      state.archived = (err.data && err.data.request) || {};
      state.request = null;
      state.error = "";
    } else {
      const gone = err && err.status === 404;
      state.error = gone ? t("requests.gone") : (err && err.message) || t("serverError");
    }
  } finally {
    state.loading = false;
    render();
  }
}

/**
 * Load one of this broker's policies by its blanc number - the History tab's
 * email policies (a policy without a stored client request).
 *
 * The endpoint is session-scoped (GET /client/insurances/:blancNumber): the
 * policy's details and the files stored for it come together, read-only.
 */
async function loadPolicy(blancNumber) {
  state.loading = true;
  state.error = "";
  state.policy = null;
  state.policyDocuments = [];
  state.policyBlancNumber = String(blancNumber || "").trim();
  render();
  try {
    const data = await api(`/client/insurances/${encodeURIComponent(blancNumber)}`);
    state.policy = data && data.policy ? data.policy : null;
    state.policyDocuments = Array.isArray(data && data.documents) ? data.documents : [];
    if (!state.policy) throw new Error(t("requests.emailPolicyGone"));
  } catch (err) {
    console.error("Failed to load the policy:", err);
    const gone = err && err.status === 404;
    state.error = gone
      ? t("requests.emailPolicyGone")
      : (err && err.message) || t("serverError");
  } finally {
    state.loading = false;
    render();
  }
}

// Re-read the request after an action that changed it (a reply, a cancel), so
// the page shows what the server now has.
async function reloadRequest() {
  if (!state.request) return;
  const id = state.request.id;
  try {
    const data = await api(`/client/requests/${id}`);
    if (!data.request) {
      goBack({ key: "requests.gone" });
      return;
    }
    state.request = data.request;
    applyRequestMode(state.request);
    await enterMode();
  } catch (err) {
    if (err && err.status === 404) {
      goBack({ key: "requests.gone" });
      return;
    }
    if (err && err.status === 410 && err.code === "archived") {
      state.archived = (err.data && err.data.request) || {};
      state.request = null;
      state.error = "";
      render();
      return;
    }
    console.error("Failed to reload the request:", err);
  }
  render();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function render() {
  renderHeader();

  let preserved = mountedForm ? mountedForm.readValues() : null;
  mountedForm = null;

  const head = el("div", null, { class: "page-head" });
  const backTarget =
    state.origin === "history" ? t("history.title") : t("requests.title");
  const back = el("button", "← " + backTarget, {
    class: "secondary small",
    type: "button",
  });
  back.addEventListener("click", () => void handleBack());
  head.appendChild(back);

  const heading = el("div", null, { class: "page-heading" });
  const request = state.request;
  const policy = state.policy;
  heading.appendChild(
    el(
      "h2",
      state.archived
        ? t("requests.archivedTitle")
        : policy
          ? policyTitle(policy)
          : state.mode === "policy" && state.policyBlancNumber
            ? `${t("history.columns.blanc")} ${state.policyBlancNumber}`
            : request
              ? requestTitle(request)
              : t("requests.new"),
      { class: "request-page-title" }
    )
  );
  if (request) heading.appendChild(requestStatusBadges(request));
  head.appendChild(heading);
  head.appendChild(el("div", null, { class: "spacer" }));
  // Only a NEW request can switch its mode: once it has been sent, the mode it
  // was sent with is the office's fact, and the page only shows it.
  if (!state.loading && state.mode === "new") {
    head.appendChild(requestModeSwitch());
  } else if (request && !state.archived) {
    head.appendChild(requestModeChip(state.requestMode));
  }

  const body = el("div", null, { class: "request-page" });
  Content.replaceChildren(head, body);

  if (state.loading) {
    body.appendChild(el("p", t("loading"), { class: "muted" }));
    return;
  }
  if (state.archived) {
    body.appendChild(archivedNotice(state.archived));
    return;
  }
  if (state.error) {
    body.appendChild(el("p", state.error, { class: "form-error", role: "alert" }));
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => goBack());
    body.appendChild(retry);
    return;
  }

  // An email policy has no request form, conversation or actions: it is the
  // policy's details and its files, read-only.
  if (policy) {
    body.appendChild(emailPolicyView(policy));
    return;
  }

  // --- The banner: why the form is here, or why it is not -------------------
  if (request && state.mode === "edit") {
    body.appendChild(
      state.submitMode === "pending" ? pendingEditNote() : resubmitBanner(request)
    );
  } else if (request && state.claimLost) {
    // Read-only because the office is filling in the policy that answers it.
    body.appendChild(officeWorkingNote());
  } else if (request && isStaleRequest(request)) {
    body.appendChild(el("p", t("requests.staleHint"), { class: "request-stale-note" }));
  }

  // --- Card pre-payment, before the office has created the policy ----------
  // A saved request can already carry a paid (or still open) card payment. The
  // block stays on the page for every state: the office's answer does not erase
  // what the customer paid.
  if (request) {
    const payment = requestPaymentSection(request);
    if (payment) body.appendChild(payment);
  }

  // --- The form, or what the broker sent read-only -------------------------
  if (state.mode === "new" || state.mode === "edit") {
    const editingPending = state.mode === "edit" && state.submitMode === "pending";
    const form = buildRequestForm({
      request: state.mode === "edit" ? request : null,
      // The form asks for what this mode requires (and shows only its groups).
      mode: state.requestMode,
      // A NEW request may be sent straight into its card payment. Once a
      // request exists, the Card payment block on its own page is the entry.
      allowTakePayment:
        state.mode === "new" &&
        (typeof brokerSeesPrices !== "function" || brokerSeesPrices()),
      // The form hands over the payload; a correction (or a pending edit) needs
      // the request it belongs to as well, so both are bound to it here.
      submit:
        state.mode !== "edit"
          ? createRequest
          : editingPending
            ? (payload) => updateRequest(request, payload)
            : (payload) => resubmitRequest(request, payload),
      done: handleFormDone,
      // A re-render keeps what was typed, so it is still unsaved work.
      dirty: Boolean(preserved),
      // A pending request is SAVED, not sent again: nothing is re-opened.
      submitKey: editingPending ? "requests.form.save" : "",
      savingKey: editingPending ? "requests.form.saving" : "",
    });
    mountedForm = form;
    body.appendChild(form.node);
    if (state.scanPrefill) {
      // A scan read out of Desktop\Scans fills this new request (applyScanFill).
      // It is taken here, once, and what was on screen before is not put back
      // over it.
      const scanPrefill = state.scanPrefill;
      state.scanPrefill = null;
      form.applyScanFill(scanPrefill);
      preserved = null;
    }
    if (preserved) form.applyValues(preserved);
    form.focusFirstEmpty();
  } else {
    body.appendChild(readOnlyDetails(request, state.requestMode));
  }

  // --- The conversation ----------------------------------------------------
  if (request) {
    const thread = conversationList(request);
    if (thread) body.appendChild(thread);
  }

  // --- Files the form does not already show --------------------------------
  if (request) {
    const documents = documentSection(request);
    if (documents) body.appendChild(documents);
  }

  // --- Reply, and what can be done with the request ------------------------
  if (request) {
    // While the form is open it owns the only Send button: saving it submits
    // the request and returns to the board. A second "Send" in the conversation
    // would only write a message and leave the broker on the page, which is the
    // wrong thing to expect from the button in front of them.
    if (
      request.status !== "cancelled" &&
      !requestIsFinished(request) &&
      state.mode !== "edit"
    ) {
      body.appendChild(replyRow(request));
    }
    body.appendChild(pageActions(request));
  }
}

// ---------------------------------------------------------------------------
// A request that has left the database
// ---------------------------------------------------------------------------

/**
 * The explanation a broker gets when the server answers 410: the request's files
 * were moved to permanent storage, so there is nothing to open or print here.
 * Deliberately a block of its own (not a toast): this is the end of the story for
 * that request, and it stays on the screen until the broker leaves.
 *
 * @param {Object} info  The `request` summary the server sent with the 410.
 * @returns {HTMLElement}
 */
function archivedNotice(info) {
  const data = info && typeof info === "object" ? info : {};
  const box = el("div", null, { class: "request-archived", role: "alert" });
  const icon = el("span", null, { class: "request-archived-icon", "aria-hidden": "true" });
  icon.innerHTML =
    '<svg viewBox="0 0 24 24" focusable="false"><path d="M4 7h16v13H4z"/><path d="M2 4h20v3H2z"/><path d="M10 11h4"/></svg>';
  box.appendChild(icon);
  box.appendChild(el("h3", t("requests.archivedTitle")));
  box.appendChild(el("p", t("requests.archivedBody")));
  const facts = [];
  if (data.subject) facts.push(String(data.subject));
  if (data.insuranceBlancNumber) {
    facts.push(
      `${t("history.columns.blanc")}: ${data.insuranceBlancNumber}`
    );
  }
  if (facts.length > 0) {
    box.appendChild(el("p", facts.join(" · "), { class: "request-archived-meta" }));
  }
  return box;
}

// ---------------------------------------------------------------------------
// An email policy (opened from History)
// ---------------------------------------------------------------------------
// The office can write a policy for an enquiry that came by email instead of a
// client request. It has no RequestId, but its files are stored under the same
// blanc number, so GET /client/insurances/:blancNumber opens it read-only.

/** The heading of an email policy: its policy number (or the blanc). */
function policyTitle(policy) {
  const number = String((policy && policy.PolicyNumber) || "").trim();
  const blanc = String((policy && policy.BlancNumber) || "").trim();
  if (number) return `${t("history.columns.policy")} ${number}`;
  if (blanc) return `${t("history.columns.blanc")} ${blanc}`;
  return t("history.title");
}

/** The stored duration (days) as the translated duration option. */
function policyDurationDisplay(value) {
  const days = Number(value);
  if (days === 15) {
    return requestOptionLabel("requests.options.duration.days15", "15 дена");
  }
  if (days === 30) {
    return requestOptionLabel("requests.options.duration.month1", "1 месец");
  }
  if (days === 90) {
    return requestOptionLabel("requests.options.duration.months3", "3 месеца");
  }
  if (Number.isFinite(days) && days > 0) return String(days);
  return value ? String(value) : "";
}

/** A policy's payment type in the broker's language. */
function policyPaymentLabel(value) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  if (text.toLowerCase() === "cash") return t("history.payment.Cash");
  if (text.toLowerCase() === "card") return t("history.payment.Card");
  if (text.toLowerCase() === "broker") return t("history.payment.Broker");
  return text || t("history.payment.other");
}

/** The email policy read-only: its details and the files stored for it. */
function emailPolicyView(policy) {
  const host = el("div", null, { class: "request-readonly" });
  host.appendChild(
    el("p", t("requests.emailPolicyNote"), { class: "request-edit-note" })
  );

  host.appendChild(el("h3", t("requests.fields.title")));
  const list = el("dl", null, { class: "request-field-list" });
  const add = (labelKey, value) => {
    const text = value === undefined || value === null ? "" : String(value).trim();
    if (!text) return;
    list.appendChild(el("dt", t(labelKey)));
    list.appendChild(el("dd", text));
  };
  add("history.columns.policy", policy.PolicyNumber);
  add("history.columns.blanc", policy.BlancNumber);
  add("history.columns.car", policy.CarNumber);
  add(
    "requests.fields.vehicleType",
    requestFieldDisplayValue("vehicleType", policy.Otomobil)
  );
  add(
    "requests.fields.startDate",
    policy.StartDate ? requestDayDisplay(policy.StartDate) : ""
  );
  add("requests.fields.duration", policyDurationDisplay(policy.Duration));
  add(
    "history.columns.date",
    policy.CreationDate ? formatDateTime(policy.CreationDate) : ""
  );
  add("history.columns.payment", policyPaymentLabel(policy.PaymentType));
  if (policy.Price !== null && policy.Price !== undefined && policy.Price !== "") {
    add(
      "history.columns.price",
      typeof formatEuro === "function"
        ? formatEuro(policy.Price, getLang())
        : `${policy.Price} ${policy.CurrencyType || ""}`.trim()
    );
  }
  list.appendChild(el("dt", t("history.columns.status")));
  list.appendChild(
    el(
      "dd",
      t(
        Number(policy.Annulled) === 1
          ? "history.statusAnnulled"
          : "history.statusLive"
      )
    )
  );
  host.appendChild(list);

  const documents = Array.isArray(state.policyDocuments) ? state.policyDocuments : [];
  if (documents.length === 0) {
    host.appendChild(el("p", t("requests.noDocuments"), { class: "muted" }));
    return host;
  }
  const docsHost = el("div", null, { class: "request-docs-block" });
  docsHost.appendChild(el("h3", t("requests.documents")));
  const policyRequest = {
    id: `policy-${String(policy.BlancNumber || "").trim()}`,
    policyBlancNumber: String(policy.BlancNumber || "").trim(),
    // Not "approved": printing an email policy's file never moves a request.
    status: "",
    documents,
  };
  docsHost.appendChild(documentList(policyRequest, documents));
  host.appendChild(docsHost);
  return host;
}

// ---------------------------------------------------------------------------
// The read-only view of a request
// ---------------------------------------------------------------------------

/** The request as the office got it: client info, car info, insurance details. */
function readOnlyDetails(request, mode) {
  const current = normalizeRequestMode(mode);
  const host = el("div", null, { class: "request-readonly" });
  const info = requestInfo(request);
  const fields = request.fields || {};

  for (const group of requestGroupsForMode(current)) {
    host.appendChild(el("h3", t(group.labelKey)));
    const list = el("dl", null, { class: "request-field-list" });
    for (const definition of group.fields) {
      list.appendChild(el("dt", t(definition.labelKey)));
      let value = "";
      const source = group.key === "insurance" ? fields : info;
      if (group.key === "insurance") {
        value = fields[definition.key];
        if (definition.key === "startDate" && value) {
          value = requestDayDisplay(value);
        }
      } else {
        value = info[definition.key];
      }
      const filled = value !== null && value !== undefined && String(value).trim() !== "";
      const shown = filled ? requestFieldDisplayValue(definition.key, value) : "";
      const dd = el("dd", filled ? shown : t("requests.fields.notProvided"));
      if (!filled) {
        dd.classList.add(
          requestFieldRequired(definition, current, source) ? "missing" : "is-quiet"
        );
      }
      list.appendChild(dd);
    }
    // Older requests may still carry the two fields the form no longer asks for.
    if (group.key === "insurance") {
      for (const [key, value] of [
        ["requests.fields.policyNumber", fields.policyNumber],
        ["requests.fields.currency", fields.currency],
      ]) {
        if (!value) continue;
        list.appendChild(el("dt", t(key)));
        list.appendChild(el("dd", String(value)));
      }
    }
    host.appendChild(list);
  }
  return host;
}

/** Why the request was rejected, and how long is left to fix it. */
function resubmitBanner(request) {
  const banner = el("div", null, { class: "request-resubmit" });
  const reason = officeMessageText(request);
  if (reason) {
    banner.appendChild(
      el("p", fmt(t("requests.resubmitReason"), { text: reason }), {
        class: "request-resubmit-reason",
      })
    );
  }
  const deadline = requestResubmitDeadline(request);
  if (deadline) {
    banner.appendChild(
      el(
        "p",
        fmt(t("requests.resubmitDeadline"), { time: formatDateTime(deadline) }),
        { class: "request-resubmit-deadline" }
      )
    );
  }
  return banner;
}


/** Why the form of a NOT-yet-decided request is here, and what saving does. */
function pendingEditNote() {
  return el("p", t("requests.editPending"), { class: "request-edit-note" });
}

/** Why a pending request opens read-only: somebody else is changing it. */
function officeWorkingNote() {
  return el(
    "p",
    t(
      state.claimHeldBy === "broker"
        ? "requests.editingElsewhere"
        : "requests.officeWorkingHint"
    ),
    { class: "request-edit-note is-busy" }
  );
}


/** The conversation, oldest first. */
function conversationList(request) {
  const messages = Array.isArray(request.messages)
    ? request.messages
    : request.lastMessage
      ? [request.lastMessage]
      : [];
  const items = [];
  // The broker's OPENING message is the request itself: its body is the client
  // and vehicle block (already shown above as details) plus, when the broker
  // typed nothing of its own, the composed subject - which the title and the
  // facts above already say. It is left out rather than repeated as a message
  // nobody wrote; a real note under that block is still listed.
  const openingIndex = messages.findIndex(
    (message) => message && message.direction !== "employee"
  );
  const subject = String(request.subject || "").trim();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    const text =
      message.direction === "client"
        ? requestMessageText(message.text)
        : message.text || "";
    if (!text) continue;
    if (index === openingIndex && text === subject) continue;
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
    items.push(item);
  }
  if (items.length === 0) return null;

  const host = el("div", null, { class: "request-thread-block" });
  host.appendChild(el("h3", t("requests.conversation")));
  const list = el("ul", null, { class: "conversation" });
  for (const item of items) list.appendChild(item);
  host.appendChild(list);
  return host;
}

/**
 * The files of the request that the form does not already show.
 *
 * While the broker is correcting the request, its own files live in the form's
 * attachment list (where they can be removed); only the office's answer is
 * listed here, printable. A read-only request lists everything.
 */
function documentSection(request) {
  const documents = (request.documents || []).filter((document) => {
    if (state.mode === "edit" && document.direction !== "employee") return false;
    return true;
  });
  if (documents.length === 0) return null;

  const host = el("div", null, { class: "request-docs-block" });
  host.appendChild(el("h3", t("requests.documents")));
  host.appendChild(
    documentList(request, documents, (updated) => {
      // A print can finish the request: reload so the page shows the finished
      // badge and stops offering actions that no longer apply. An ordinary
      // print keeps its row state ("printed") instead of repainting the page.
      if (requestIsFinished(updated)) void reloadRequest();
    })
  );
  return host;
}

/** Write on the request - the way back for a rejection that has expired. */
function replyRow(request) {
  const row = el("div", null, { class: "reply-row" });
  const input = el("input", null, {
    type: "text",
    id: "ReplyInput",
    placeholder: t("requests.replyPlaceholder"),
    "aria-label": t("requests.replyPlaceholder"),
  });
  const button = el("button", t("requests.sendMessage"), { type: "button" });

  const send = async () => {
    const text = input.value.trim();
    if (!text) return;
    button.disabled = true;
    try {
      await api(`/client/requests/${request.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      input.value = "";
      toast(t("requests.messageSent"), "success");
      await reloadRequest();
    } catch (err) {
      button.disabled = false;
      toast((err && err.message) || t("requests.messageFailed"), "error");
    }
  };

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void send();
  });
  button.addEventListener("click", () => void send());
  row.appendChild(input);
  row.appendChild(button);
  return row;
}


/** What can be done with the request: withdraw, finish or delete it. */
function pageActions(request) {
  const actions = el("div", null, { class: "details-actions" });
  actions.appendChild(el("span"));

  if (request.status === "pending" && !requestClaimedByOffice(request)) {
    const cancelButton = el("button", t("requests.cancelRequest"), {
      class: "secondary",
      type: "button",
    });
    cancelButton.addEventListener("click", async () => {
      if (!window.confirm(t("requests.cancelConfirm"))) return;
      cancelButton.disabled = true;
      try {
        await api(`/client/requests/${request.id}/cancel`, { method: "POST" });
        toast(t("requests.withdrawn"), "success");
        await reloadRequest();
      } catch (err) {
        cancelButton.disabled = false;
        toast((err && err.message) || t("requests.cancelFailed"), "error");
      }
    });
    actions.appendChild(cancelButton);
  }

  // An approved request is not deleted: it is finished (or already is), and the
  // History tab keeps it readable even after it leaves the Finished tab.
  if (normalizeRequestStatus(request.status) === "approved") {
    if (!requestIsFinished(request)) {
      const finishButton = el("button", t("requests.finish"), {
        class: "secondary",
        type: "button",
      });
      finishButton.addEventListener("click", () =>
        void finishRequest(request, finishButton)
      );
      actions.appendChild(finishButton);
    }
    return actions;
  }

  const deleteButton = el("button", t("requests.delete"), {
    class: "danger",
    type: "button",
  });
  deleteButton.addEventListener("click", () => void deleteRequest(request, deleteButton));
  actions.appendChild(deleteButton);

  return actions;
}

/**
 * Move an approved request to the Finished tab. The server keeps the policy and
 * the files; the page reloads itself and shows the finished badge.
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
    await api(`/client/requests/${request.id}/finish`, { method: "POST" });
    toast(t("requests.finishedToast"), "success");
    await reloadRequest();
  } catch (err) {
    console.error("Failed to finish the request:", err);
    if (button) button.disabled = false;
    toast((err && err.message) || t("requests.finishFailed"), "error");
  }
}

// Deleting is the broker's own decision about their own request, and it is not
// reversible: the dialog asks first, in the app's own colours (appConfirm), and
// only then is the request removed - from the board AND from the office
// dashboard, which is told by the server.
async function deleteRequest(request, button) {
  // Defensive: the page only offers Finish for an approved request, but a stale
  // page must not be able to delete one through this path either.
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
    goBack({ key: "requests.deleted", type: "success" });
  } catch (err) {
    console.error("Failed to delete a request:", err);
    if (button) button.disabled = false;
    // The office is filling in the policy that answers it: nothing was removed.
    // A plain refusal ("not_removed") means the server answered but kept the
    // request, so the page stays and says the deletion failed instead of going
    // back to a board that would still show the card.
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
    if (busy || refused) await reloadRequest();
  }
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/**
 * Send a NEW request.
 *
 * A request is only "sent" when the server answered: if the connection fails the
 * payload is queued here (requestQueue.js) and the board delivers it later, so a
 * broker on a dead link does not have to type anything again.
 */
async function createRequest(payload) {
  const body = Object.assign({}, payload);
  // The server answers a repeated id with the request it already stored, so a
  // retry after a dropped answer can never create a second request.
  body.clientMessageId = `req-${Date.now().toString(36)}-${Math.random()
    .toString(16)
    .slice(2, 8)}`;
  try {
    const data = await api("/client/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // The saved request lets "Send & take payment" open its payment dialog at
    // once. An older server that answers without the request still saves it;
    // the caller then returns to the board as before.
    return {
      ok: true,
      request: data && data.request ? data.request : null,
    };
  } catch (err) {
    if (isNetworkError(err)) {
      if (!queueRequest(body)) {
        return { ok: false, error: t("requests.form.queueFailed") };
      }
      logEvent("requests", "queued a request while the connection was down");
      return { ok: true, queued: true };
    }
    console.error("The request was refused:", err);
    return { ok: false, error: (err && err.message) || t("serverError") };
  }
}

/**
 * Send the SAME request again, corrected.
 *
 * This is never queued: the request is still there, rejected and unchanged, so
 * nothing can be lost - and a correction whose deadline has passed by the time
 * it is delivered would only be refused. The broker is told instead.
 */
async function resubmitRequest(request, payload) {
  try {
    await api(`/client/requests/${request.id}/resubmit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: true };
  } catch (err) {
    if (isNetworkError(err)) {
      return { ok: false, error: t("requests.resubmitOffline") };
    }
    // 409: it stopped being rejected (the office decided it again, or the two
    // hours ran out while the form was open).
    const refused = err && err.status === 409;
    console.error("The request could not be sent again:", err);
    return {
      ok: false,
      stale: refused,
      error: refused
        ? t("requests.resubmitExpired")
        : (err && err.message) || t("requests.resubmitFailed"),
    };
  }
}

/**
 * Save the new details of a PENDING request nobody has started on.
 *
 * Not queued, for the same reason a correction is not: the request is still
 * there and unchanged, so refusing (the office began while this page was open)
 * loses nothing - the broker is told and can try again later.
 */
async function updateRequest(request, payload) {
  try {
    await api(`/client/requests/${request.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { ok: true };
  } catch (err) {
    if (isNetworkError(err)) {
      return { ok: false, error: t("requests.resubmitOffline") };
    }
    // 409: the office started working on it, or it was decided meanwhile.
    const refused = err && err.status === 409;
    console.error("The request could not be saved:", err);
    const lost = err && err.code === "claimed_by_office";
    return {
      ok: false,
      stale: refused,
      error: refused
        ? t(lost ? "requests.editLost" : "requests.editExpired")
        : (err && err.message) || t("requests.resubmitFailed"),
    };
  }
}

/** The form was answered by the server: leave, with a toast for the board. */
function handleFormDone(result) {
  if (result && result.ok) {
    // The lease is over either way: the request was saved, or the form is done.
    releaseClaim();
    if (state.mode === "edit") {
      goBack({
        key:
          state.submitMode === "pending"
            ? "requests.editSaved"
            : "requests.form.sentAgain",
        type: "success",
      });
      return;
    }
    // "Send & take payment": the request is already saved on the server. Stay
    // on its page (the same one the board opens) and start the card-payment
    // dialog straight away instead of making the broker hunt for the button.
    if (result.takePayment && result.request && result.request.id) {
      state.request = result.request;
      state.origin = "requests";
      applyRequestMode(state.request);
      void enterMode()
        .then(() => {
          render();
          if (state.request) promptRequestPayment(state.request);
        })
        .catch((err) => {
          console.error("Could not open the card payment for the new request:", err);
          toast(t("history.payFailed"), "error");
          goBack({ key: "requests.form.sent", type: "success" });
        });
      return;
    }
    goBack({
      key: result.queued ? "requests.form.queued" : "requests.form.sent",
      type: result.queued ? "" : "success",
    });
    return;
  }
  if (result && result.stale) {
    // It stopped being editable while the form was open: the page shows what it
    // is now (read-only, or expired).
    void reloadRequest();
  }
}


// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

/**
 * Build the request form.
 *
 * With `config.request` it is the correction form of a rejected request:
 * everything the broker sent is filled in, and the request's own attachments are
 * listed so they can be removed or replaced. Without it, a new request.
 *
 * The form knows nothing about the server: `config.submit(payload)` sends it and
 * `config.done(result)` decides what happens next - which is how one form serves
 * both "send a request" and "send it again".
 *
 * @param {{request?: Object, submit: Function, done: Function}} config
 * @returns {{node: HTMLElement, readValues: Function, applyValues: Function,
 *   isDirty: Function, focusFirstEmpty: Function}}
 */
function buildRequestForm(config) {
  const cfg = config || {};
  const editing = cfg.request && cfg.request.id ? cfg.request : null;
  const mode = normalizeRequestMode(cfg.mode);
  // What the button says: "Send request" for a new one, "Send again" for a
  // corrected rejection, "Save changes" for a pending request being edited.
  const submitKey =
    cfg.submitKey || (editing ? "requests.form.resend" : "requests.form.send");
  const savingKey =
    cfg.savingKey || (editing ? "requests.form.resending" : "requests.form.sending");
  const editingFields = (editing && editing.fields) || {};
  const editingInfo = editing ? parseBrokerInfo(editing.body) : {};
  // The broker's own words, as they were sent. They go back into the message box,
  // so sending a correction again does not quietly drop the note the office has
  // already read.
  const editingMessage = editing ? requestMessageText(editing.body || "") : "";

  // The request's OWN files. The office's answer is not the broker's upload, so
  // it is not listed here and cannot be removed.
  const keptFiles = editing
    ? (editing.documents || []).filter((document) => document.direction !== "employee")
    : [];
  // Their ids, once the broker takes them off.
  const removedIds = new Set();

  let dirty = Boolean(cfg.dirty);
  const markDirty = () => {
    dirty = true;
  };

  const form = el("form", null, { class: "request-form", autocomplete: "off" });
  const errorLine = el("p", null, { class: "form-error", role: "alert" });
  const fieldNodes = {};
  const controls = {};
  const requiredMarks = {};
  const optionalMarks = {};
  const pickedFiles = [];
  let dropArea = null;
  let fileCounter = null;
  let fileList = null;
  // The message box, once its section is built: it is the only control that can
  // also be filled from the request itself (the words it was sent with).
  let messageControl = null;

  function readValues() {
    const values = {};
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      // A field the mode does not show has no control: leaving it out (rather
      // than storing "") lets the other mode keep its default (the country, the
      // alarm) when the form is switched back.
      if (control) values[definition.key] = String(control.value || "").trim();
    }
    return values;
  }

  /**
   * Whether the form holds anything worth keeping.
   *
   * A form that was only TOUCHED is not work: a click into a select and out
   * again, a letter typed and deleted, a file added and removed leave the form
   * blank again, and leaving it must not make the broker confirm losing nothing.
   * Only what would actually be thrown away counts - a filled field, a file still
   * attached, or an attachment of the request the broker has just taken off.
   *
   * @returns {boolean}
   */
  function hasContent() {
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      const value = control ? String(control.value || "").trim() : "";
      if (!value) continue;
      // A value the form started with (the country's Турция) is not work the
      // broker did: a blank form must still leave without a confirmation.
      if (definition.defaultValue && value === definition.defaultValue) continue;
      return true;
    }
    if (pickedFiles.length > 0) return true;
    return removedIds.size > 0;
  }

  function applyValues(values) {
    if (!values) return;
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      const value = values[definition.key];
      // An empty value is restored too: the broker may have cleared a field
      // that starts filled (the country), and the old value coming back would
      // be undoing their edit.
      if (control && value !== undefined && value !== null) {
        control.value = value;
      }
      // The model list belongs to the make: fill it before the model is set.
      if (definition.key === "carBrand") {
        syncVehicleFields({ keepValue: true });
      }
    }
    // The message box is filled even when it is now empty: the broker may have
    // cleared it before switching language, and the old note coming back would
    // be undoing their edit.
    if (
      messageControl &&
      values.message !== undefined &&
      values.message !== null
    ) {
      messageControl.value = values.message;
    }
    refreshConditionalFields();
    refreshRequiredMarks();
    refreshSubject();
  }

  function addField(definition, grid, options) {
    const opts = options || {};
    const required = requestFieldRequired(definition, mode, {});
    const field = el("div", null, {
      class: `field${required ? " is-required" : ""}`,
    });
    const id = `New-${definition.key}`;
    const label = el("label", t(definition.labelKey), { for: id });
    const requiredMark = el("span", "*", {
      class: "required-mark",
      "aria-hidden": "true",
    });
    requiredMark.hidden = !required;
    label.appendChild(requiredMark);
    if (opts.markOptional) {
      // "Optional" on its own, with the form's hint above saying what that
      // buys: these are the facts that make the office's own form quicker.
      const optionalMark = el("span", t("requests.form.optionalMark"), {
        class: "optional-mark",
      });
      optionalMark.hidden = required;
      optionalMarks[definition.key] = optionalMark;
      label.appendChild(optionalMark);
    }
    requiredMarks[definition.key] = requiredMark;
    field.appendChild(label);

    let control;
    if (definition.type === "country") {
      const countryOptions =
        typeof definition.options === "function"
          ? definition.options(typeof currentLang === "string" ? currentLang : "bg")
          : definition.options;
      control = createCountryField({
        id,
        options: countryOptions,
        placeholder: t("requests.form.countryPlaceholder"),
        noMatch: t("requests.form.countryNoMatch"),
        toggleLabel: t("requests.form.countryToggle"),
      });
    } else if (definition.type === "searchable") {
      const list =
        typeof definition.options === "function"
          ? definition.options(typeof currentLang === "string" ? currentLang : "bg")
          : definition.options;
      control = createSearchableField({
        id,
        options: Array.isArray(list) ? list : [],
        placeholder: definition.placeholderKey ? t(definition.placeholderKey) : "",
        noMatch: definition.noMatchKey ? t(definition.noMatchKey) : "",
        toggleLabel: definition.toggleKey ? t(definition.toggleKey) : "",
      });
    } else if (definition.type === "select") {
      control = el("select", null, { id });
      control.appendChild(el("option", "—", { value: "" }));
      const selectOptions =
        typeof definition.options === "function"
          ? definition.options(typeof currentLang === "string" ? currentLang : "bg")
          : definition.options;
      for (const option of selectOptions || []) {
        const value = typeof option === "string" ? option : option.value;
        const text = typeof option === "string" ? option : option.label || option.value;
        control.appendChild(el("option", text, { value }));
      }
    } else if (definition.type === "date") {
      // The employee client's own calendar (renderer/dateField.js): dd/mm/yyyy
      // on screen, an ISO day through `.value`.
      control = createDateField({ mode: "date", id });
    } else if (definition.type === "textarea") {
      // The one place the broker writes freely: a note to the office, so it gets
      // rows and keeps its line breaks (the payload sends them on untouched).
      control = el("textarea", null, {
        id,
        rows: String(definition.rows || 4),
        autocomplete: definition.autocomplete || "off",
      });
      if (definition.maxLength) {
        control.setAttribute("maxlength", String(definition.maxLength));
      }
      if (definition.placeholderKey) {
        control.setAttribute("placeholder", t(definition.placeholderKey));
      }
    } else {
      const attrs = { id, autocomplete: definition.autocomplete || "off" };
      if (definition.type === "number") {
        attrs.type = "number";
        attrs.inputmode = "numeric";
        attrs.min = String(definition.min || 1);
        if (definition.max) attrs.max = String(definition.max);
      } else {
        attrs.type = "text";
        if (definition.inputMode) attrs.inputmode = definition.inputMode;
      }
      if (definition.maxLength) attrs.maxlength = String(definition.maxLength);
      control = el("input", null, attrs);
    }

    field.appendChild(control);
    grid.appendChild(field);
    fieldNodes[definition.key] = field;
    controls[definition.key] = control;
    // After a failed submit marks the field red, the first real interaction
    // with it clears the outline at once. Listen on the FIELD, not the raw
    // control: the date, country and searchable widgets put their editable
    // input inside a wrapper, and their events bubble through here. The next
    // submit still validates the value again.
    field.addEventListener("input", () => setInvalid(definition.key, false));
    field.addEventListener("change", () => setInvalid(definition.key, false));
  }

  /** Redraw the * / "optional" marks for what the mode (and the "other" choice) requires. */
  function refreshRequiredMarks() {
    const values = readValues();
    for (const definition of REQUEST_FIELDS) {
      const field = fieldNodes[definition.key];
      if (!field) continue;
      const required = requestFieldRequired(definition, mode, values);
      field.classList.toggle("is-required", Boolean(required));
      const mark = requiredMarks[definition.key];
      if (mark) mark.hidden = !required;
      const optional = optionalMarks[definition.key];
      if (optional) optional.hidden = Boolean(required);
    }
  }

  /** Show the free-text "other" input only while its select is on "other". */
  function refreshConditionalFields() {
    const values = readValues();
    for (const definition of REQUEST_FIELDS) {
      if (!definition.conditional) continue;
      const field = fieldNodes[definition.key];
      if (field) field.hidden = !requestFieldConditionMet(definition, values);
    }
  }

  /**
   * Keep Марка and Модел in step: a new make replaces the model list, a model
   * change reveals/hides the free-text model, and both redraw the required marks.
   *
   * @param {{keepValue?: boolean}} [options]  keepValue for a re-render/correction.
   */
  function syncVehicleFields(options) {
    const opts = options || {};
    const brand = controls.carBrand;
    const model = controls.carModel;
    if (model && typeof model.setOptions === "function") {
      const make = brand ? String(brand.value || "").trim() : "";
      model.setOptions(requestCarModelOptions(make), {
        keepValue: Boolean(opts.keepValue),
      });
    }
    if (!opts.keepValue) {
      const brandValue = brand ? String(brand.value || "").trim() : "";
      if (brandValue !== REQUEST_OTHER_MAKE && controls.carBrandOther) {
        controls.carBrandOther.value = "";
      }
      const modelValue = model ? String(model.value || "").trim() : "";
      if (modelValue !== REQUEST_OTHER_MODEL && controls.carModelOther) {
        controls.carModelOther.value = "";
      }
    }
    refreshConditionalFields();
    refreshRequiredMarks();
  }

  function wireVehicleFields() {
    const brand = controls.carBrand;
    if (brand) {
      brand.addEventListener("change", () => {
        if (controls.carBrandOther && brand.value !== REQUEST_OTHER_MAKE) {
          controls.carBrandOther.value = "";
        }
        syncVehicleFields();
      });
    }
    const model = controls.carModel;
    if (model) {
      model.addEventListener("change", () => {
        if (controls.carModelOther && model.value !== REQUEST_OTHER_MODEL) {
          controls.carModelOther.value = "";
        }
        refreshConditionalFields();
        refreshRequiredMarks();
      });
    }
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

  /** The date field, the selects and the inputs all take `.value`. */
  function controlValue(definition) {
    const stored = editingFields[definition.key];
    if (stored !== undefined && stored !== null && String(stored).trim() !== "") {
      return String(stored).trim();
    }
    return editingInfo[definition.key] || "";
  }


  // --- The fields ----------------------------------------------------------
  // The employee client's add-insurance form, in the same order and the same
  // shape: a grid of fields per group, the attachment drop area under them, and
  // the words that go with them at the bottom. A broker and the employee
  // answering them then look at the same request the same way.
  form.appendChild(
    el("p", t("requests.form.requiredHint"), {
      class: "form-hint required-hint",
    })
  );
  // Client info, car info, then the insurance details: one section each, the
  // same groups the read-only view uses. Standard shows only the insurance one.
  for (const group of requestGroupsForMode(mode)) {
    const section = el("fieldset", null, { class: "form-section" });
    section.appendChild(
      el("legend", t(group.labelKey), { class: "form-section-title" })
    );
    const grid = el("div", null, { class: "form-grid" });
    for (const definition of group.fields) {
      addField(definition, grid, { markOptional: group.optional });
    }
    section.appendChild(grid);
    form.appendChild(section);
  }
  // Марка controls the model list; the "other" inputs follow their selects.
  wireVehicleFields();

  // The subject is composed, never typed: show exactly what the office will see.
  const subjectPreview = el("p", null, {
    class: "subject-preview",
    "aria-live": "polite",
  });
  form.appendChild(subjectPreview);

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

  form.addEventListener("input", () => {
    markDirty();
    refreshSubject();
  });
  form.addEventListener("change", () => {
    markDirty();
    refreshSubject();
  });


  // --- Files ---------------------------------------------------------------
  // The same dashed drop area as the employee client's form, with the count of
  // what the request will carry.
  const filesBlock = el("div", null, { class: "form-files-block" });
  const filesHead = el("div", null, { class: "files-head" });
  filesHead.appendChild(
    el("span", t("requests.form.files"), { class: "files-title" })
  );
  fileCounter = el("span", null, { class: "files-counter" });
  filesHead.appendChild(fileCounter);
  filesBlock.appendChild(filesHead);
  filesBlock.appendChild(
    el("p", t("requests.form.filesNote"), { class: "form-hint" })
  );

  const fileInput = el("input", null, {
    id: "NewFiles",
    type: "file",
    multiple: "multiple",
    // The picker offers PDFs and pictures only. A drag & drop never sees this,
    // so the same rule runs again in addFiles (isAcceptedRequestFile).
    accept: REQUEST_FILE_ACCEPT,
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
        n: MIN_REQUEST_FILES,
        max: MAX_REQUEST_FILES,
        size: Math.round(MAX_REQUEST_FILE_BYTES / (1024 * 1024)),
      }),
      { class: "drop-hint" }
    )
  );
  fileList = el("ul", null, { class: "form-files drop-files" });
  dropArea.appendChild(fileList);

  function updateFileState() {
    // The files the request already carries count too: they are still sent with
    // it, so the limit and the "at least one file" rule see the whole set.
    const total = keptFiles.length + pickedFiles.length;
    if (fileCounter) fileCounter.textContent = `${total} / ${MAX_REQUEST_FILES}`;
    dropArea.classList.toggle("has-files", total > 0);
    if (total > 0) dropArea.classList.remove("is-invalid");
  }

  /**
   * One attachment row: icon, name, size, and a small X that removes it. The X
   * only appears on hover/focus (see .file-remove in RequestPage.css), so the
   * row stays quiet until the broker looks for it.
   *
   * @param {{filename: string, mimeType: string, size: number}} file
   * @param {Function} onRemove
   * @param {string} [note]  "Already attached", for a file the request carries.
   */
  function fileRow(file, onRemove, note) {
    const item = el("li", null, note ? { class: "is-kept" } : null);
    item.dataset.kind = documentKind(file.mimeType, file.filename);
    const icon = el("span", null, { class: "doc-icon" });
    icon.innerHTML = documentIconSvg(item.dataset.kind);
    item.appendChild(icon);
    item.appendChild(el("span", file.filename, { class: "doc-name" }));
    item.appendChild(el("span", formatFileSize(file.size), { class: "doc-size" }));
    if (note) item.appendChild(el("span", note, { class: "doc-kept" }));

    const remove = el("button", "✕", {
      class: "file-remove",
      type: "button",
      title: t("requests.form.removeAttachment"),
      "aria-label": `${t("requests.form.removeAttachment")}: ${file.filename}`,
    });
    remove.addEventListener("click", (event) => {
      // The row lives inside the drop area, which opens the file picker.
      event.preventDefault();
      event.stopPropagation();
      onRemove();
    });
    item.appendChild(remove);
    return item;
  }

  function renderFiles() {
    fileList.replaceChildren();
    for (const document of keptFiles.slice()) {
      fileList.appendChild(
        fileRow(
          document,
          () => {
            const index = keptFiles.indexOf(document);
            if (index >= 0) keptFiles.splice(index, 1);
            // Remembered, not deleted: the server removes it when the corrected
            // request is sent (and nothing happens if the broker leaves).
            removedIds.add(Number(document.id));
            markDirty();
            renderFiles();
          },
          t("requests.form.keepFiles")
        )
      );
    }
    pickedFiles.forEach((file, index) => {
      fileList.appendChild(
        fileRow(file, () => {
          pickedFiles.splice(index, 1);
          markDirty();
          renderFiles();
        })
      );
    });
    updateFileState();
  }


  async function addFiles(files) {
    errorLine.textContent = "";
    const problems = [];
    const refused = [];
    // Captured before the first await, so clearing the input cannot empty it.
    for (const file of Array.from(files || [])) {
      // The picker's `accept` is only a hint and a dropped file never sees it:
      // the rule is checked here, so both ways in behave the same.
      if (!isAcceptedRequestFile({ filename: file.name, mimeType: file.type })) {
        refused.push(file.name);
        continue;
      }
      if (keptFiles.length + pickedFiles.length >= MAX_REQUEST_FILES) {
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
        pickedFiles.push(await readFileAsBase64(file));
        markDirty();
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
    renderFiles();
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

  filesBlock.appendChild(dropArea);
  filesBlock.appendChild(fileInput);
  form.appendChild(filesBlock);

  // --- The broker's own words ---------------------------------------------
  // The LAST box on the form, under the files: the request is read top to
  // bottom - what is asked for, then the document, then the note that goes with
  // them - which is where the employee client puts its own reply. Optional, so a
  // broker with nothing to add is not held up by it; what is typed travels in
  // the body, under the info block, so the office reads it as the request's
  // opening message.
  const messageBlock = el("div", null, { class: "form-message" });
  // Straight into the block, not a grid: the box takes the whole row, the way
  // the employee client's own reply box does.
  addField(REQUEST_MESSAGE_FIELD, messageBlock);
  form.appendChild(messageBlock);
  messageControl = controls[REQUEST_MESSAGE_FIELD.key] || null;

  // A NEW request starts with the country most brokers insure in and with the
  // alarm on "Да", the portal's own default. A correction keeps exactly what the
  // request says: an old request without a country must not silently gain one
  // when it is sent again.
  if (!editing) {
    for (const definition of REQUEST_FIELDS) {
      if (!definition.defaultValue) continue;
      const control = controls[definition.key];
      if (control && String(control.value || "").trim() === "") {
        control.value = definition.defaultValue;
      }
    }
  }

  // What the request already says, so correcting a rejection is an edit instead
  // of typing everything again. It runs HERE, once every control exists (the
  // message box is the last one built); the page may overwrite it afterwards, as
  // a language change re-renders the form with what was on screen.
  if (editing) {
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      const value = controlValue(definition);
      if (control && value) control.value = value;
      // The models come from the make: load them before the model is set.
      if (definition.key === "carBrand" && controls.carModel) {
        syncVehicleFields({ keepValue: true });
      }
    }
    // The words the request was sent with are not one of the stored values: they
    // are read back out of the body, which is where the office reads them.
    if (messageControl && editingMessage) messageControl.value = editingMessage;
  }

  // Hide the "other" inputs whose select is not on "other", and draw the
  // required marks for this mode.
  syncVehicleFields({ keepValue: true });

  // --- Actions ------------------------------------------------------------
  form.appendChild(errorLine);
  let payButton = null;
  if (cfg.allowTakePayment) {
    form.appendChild(
      el("p", t("requests.form.payHint"), { class: "form-hint request-pay-hint" })
    );
  }
  const actions = el("div", null, { class: "form-actions" });
  const cancelButton = el("button", t("cancel"), { class: "secondary", type: "button" });
  cancelButton.addEventListener("click", () => void handleBack());
  const sendButton = el("button", t(submitKey), { type: "submit" });
  actions.appendChild(cancelButton);
  actions.appendChild(sendButton);
  // DOM order matters: Enter in a field activates the FIRST submit button
  // (sendButton), so the optional payment path is appended after it.
  if (cfg.allowTakePayment) {
    payButton = el("button", t("requests.form.sendPay"), {
      class: "secondary send-pay-button",
      type: "submit",
    });
    actions.appendChild(payButton);
  }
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
    const wantsPayment = Boolean(payButton && event.submitter === payButton);

    const values = readValues();
    // The files already on the request count: correcting a number must not force
    // the broker to upload the same document again.
    const errors = validateRequestValues(
      values,
      pickedFiles.concat(keptFiles),
      mode
    );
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

    const payload = buildRequestPayload(values, pickedFiles, mode);
    if (wantsPayment) {
      // The request starts as a hidden DRAFT: it becomes a real request only
      // when a remote link is created, or (for a local card payment) when the
      // paid webhook arrives. Until then neither side sees it; an abandoned or
      // failed attempt is deleted. The ordinary Send request sets neither flag.
      payload.paymentRequired = true;
      payload.draft = true;
    }
    if (editing && removedIds.size > 0) {
      // The attachments the broker took off. The server flags them when it
      // stores the correction, so the office sees only the current set.
      payload.removeDocumentIds = Array.from(removedIds);
    }

    sendButton.disabled = true;
    sendButton.textContent = t(savingKey);
    if (payButton) {
      payButton.disabled = true;
      payButton.textContent = t(savingKey);
    }
    const result = await cfg.submit(payload);
    if (result && result.ok) {
      if (wantsPayment) result.takePayment = true;
      // Leaving the page is done()'s business: it knows where to go and what to
      // say there.
      if (typeof cfg.done === "function") cfg.done(result);
      return;
    }
    sendButton.disabled = false;
    sendButton.textContent = t(submitKey);
    if (payButton) {
      payButton.disabled = false;
      payButton.textContent = t("requests.form.sendPay");
    }
    errorLine.textContent = (result && result.error) || t("serverError");
    if (typeof cfg.done === "function") cfg.done(result);
  });

  /**
   * Fill this form from a scan read out of Desktop\Scans. The certificate's
   * fields become the form's values (renderer/requestScanFill.js decides which
   * and how they match the portal's lists) and the document that was printed is
   * attached to the request: the page turned upright and cut to the
   * certificate's outline, so the office reads the readable page.
   *
   * @param {{name: string, attachment: {filename: string, mimeType: string,
   *   size: number, base64: string}, fields: Object, suspicious?: string[]}} prefill
   * @returns {boolean} whether any field was filled.
   */
  function applyScanFill(prefill) {
    const scan = prefill && typeof prefill === "object" ? prefill : null;
    if (!scan) return false;
    const fill = requestScanFillValues(scan.fields, scan.suspicious);
    applyValues(fill.fields);
    const attachment =
      scan.attachment && typeof scan.attachment === "object" ? scan.attachment : null;
    const name = String((attachment && attachment.filename) || "").trim();
    const total = keptFiles.length + pickedFiles.length;
    if (
      attachment &&
      name &&
      attachment.base64 &&
      total < MAX_REQUEST_FILES &&
      Number(attachment.size) <= MAX_REQUEST_FILE_BYTES &&
      isAcceptedRequestFile({ filename: name, mimeType: attachment.mimeType }) &&
      !pickedFiles.some((file) => file.filename === name)
    ) {
      pickedFiles.push({
        filename: name,
        mimeType: attachment.mimeType || "",
        size: Number(attachment.size) || 0,
        base64: String(attachment.base64),
      });
      renderFiles();
    }
    if (Object.keys(fill.fields).length > 0 || pickedFiles.length > 0) markDirty();
    return Object.keys(fill.fields).length > 0;
  }

  renderFiles();
  refreshSubject();

  return {
    node: form,
    readValues,
    applyValues,
    applyScanFill,
    // Unsaved WORK, not merely unsaved input events: a blank form leaves without
    // a confirmation (see hasContent).
    isDirty: () => dirty && hasContent(),
    // Only a form nobody has touched takes the focus: a re-render (a language
    // change) must not pull the caret away from where the broker is.
    focusFirstEmpty() {
      if (editing) return;
      // The country starts filled, so "the first field" is not necessarily
      // empty: find the first one that is, and put the caret there.
      const first = REQUEST_FIELDS.find((definition) => {
        if (definition.key === REQUEST_MESSAGE_FIELD.key) return false;
        const field = fieldNodes[definition.key];
        if (field && field.hidden) return false;
        const control = controls[definition.key];
        return control && String(control.value || "").trim() === "";
      });
      const control = first ? controls[first.key] : null;
      if (!control || typeof control.focus !== "function") return;
      try {
        control.focus();
      } catch {
        // the field may not take the focus yet
      }
    },
  };
}


// ---------------------------------------------------------------------------
// Files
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

// ---------------------------------------------------------------------------
// From a scan
// ---------------------------------------------------------------------------
// A scan dropped into Desktop\Scans is read by the main process (src/scans.js)
// and waits there for this page (main.js -> ScansTake). On the request page a
// scan that arrives while the page is already open is announced (ScanReady) and
// taken the same way.

/** The scan waiting in main, or null. Taken once: main forgets it. */
function takeScanPrefill() {
  if (!window.bridge || typeof window.bridge.ScansTake !== "function") {
    return Promise.resolve(null);
  }
  return window.bridge
    .ScansTake()
    .then((prefill) => (prefill && prefill.name ? prefill : null))
    .catch(() => null);
}

/**
 * Start a new request from a scan: the express form is the one that carries the
 * car facts the scan read, and whatever the page was showing (another request,
 * a rejection being corrected, its lease) is let go first.
 */
function applyScanPrefill(prefill) {
  releaseClaim();
  state.mode = "new";
  state.submitMode = "";
  state.request = null;
  state.policy = null;
  state.error = "";
  state.requestMode = REQUEST_MODE_EXPRESS;
  state.scanPrefill = prefill;
  render();
  toast(fmt(t("requests.form.scanFilled"), { name: prefill.name }), "success");
  // A value the reader itself was unsure of is named, so the broker looks at it.
  const suspect = requestScanFillValues(prefill.fields, prefill.suspicious).suspect;
  if (suspect.length > 0) {
    const labels = suspect
      .map((key) => {
        const field = typeof requestField === "function" ? requestField(key) : null;
        return field ? t(field.labelKey) : key;
      })
      .join(", ");
    toast(fmt(t("requests.form.scanCheck"), { fields: labels }), "");
  }
}

/**
 * A scan was read while this page was open (main.js -> ScanReady). A new form
 * nobody has touched takes it as it is; anything else - another request on
 * screen, words already typed - is asked about first, because filling a new
 * request from the scan throws that work away.
 */
async function handleScanReady() {
  if (!window.bridge || typeof window.bridge.ScansTake !== "function") return;
  const fresh = state.mode === "new" && mountedForm && !mountedForm.isDirty();
  if (!fresh) {
    const take = await appConfirm(t("requests.form.scanConfirm"), {
      title: t("requests.form.scanTitle"),
      confirmLabel: t("requests.form.scanYes"),
      danger: true,
    });
    if (!take) {
      // The scan fills nothing. Its paper copy has been printed and the file is
      // still in the Scans folder; taking it here is what forgets it in main.
      await takeScanPrefill();
      return;
    }
  }
  const prefill = await takeScanPrefill();
  if (prefill) applyScanPrefill(prefill);
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

function init() {
  renderHeader();
  // The update banner asks before it restarts the app: a broker halfway through
  // a request must not lose it. Registered ONCE, reading whatever form is on
  // screen - a re-render must not pile up checks.
  registerUnsavedWork(() => Boolean(mountedForm && mountedForm.isDirty()));
  // A page that is closed without a word gives its lease back too; one the
  // browser drops anyway is harmless - the lease simply runs out.
  window.addEventListener("pagehide", () => releaseClaim());
  // Which request this page is for. No target (or an unreadable one) means the
  // broker pressed "New request".
  const target = takeRequestPageTarget();
  if (target && target.policy) {
    // An email policy of the History tab: read-only, by its blanc number.
    state.origin = "history";
    state.mode = "policy";
    void loadPolicy(target.policy);
    return;
  }
  if (target && target.id) {
    state.origin = target.origin === "history" ? "history" : "requests";
    void loadRequest(target.id);
    return;
  }
  state.mode = "new";
  // The board's last choice is the default for a new request.
  state.requestMode = readRequestMode();
  // A scan read while this page is open is announced by main (ScanReady); one
  // read before it opened is waiting for it (ScansTake).
  if (window.bridge && typeof window.bridge.OnScanReady === "function") {
    window.bridge.OnScanReady(() => void handleScanReady());
  }
  void takeScanPrefill().then((prefill) => {
    if (prefill) applyScanPrefill(prefill);
    else render();
  });
}

init();
