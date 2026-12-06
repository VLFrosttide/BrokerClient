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

if (!requireLogin()) {
  throw new Error("Not logged in");
}

const username = getUsername();

const state = {
  // "new" (nothing exists yet), "edit" (a rejection being corrected) or "view"
  // (a request with nothing left to do on it).
  mode: "new",
  request: null,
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
  if (flash && flash.key) storeFlashToast(flash.key, flash.type || "");
  loadPage(REQUESTS_PAGE);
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
// Loading
// ---------------------------------------------------------------------------

async function loadRequest(id) {
  state.loading = true;
  state.error = "";
  render();
  try {
    const data = await api(`/client/requests/${id}`);
    state.request = data.request || null;
    if (!state.request) throw new Error(t("requests.gone"));
    state.mode = canResubmitRequest(state.request) ? "edit" : "view";
    // Looking at it is reading it: the office's unread marker is cleared.
    if (state.request.unreadForBroker) {
      api(`/client/requests/${id}/seen`, { method: "POST" }).catch(() => {});
    }
  } catch (err) {
    console.error("Failed to load the request:", err);
    const gone = err && err.status === 404;
    state.error = gone ? t("requests.gone") : (err && err.message) || t("serverError");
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
    state.mode = canResubmitRequest(state.request) ? "edit" : "view";
  } catch (err) {
    if (err && err.status === 404) {
      goBack({ key: "requests.gone" });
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

  const preserved = mountedForm ? mountedForm.readValues() : null;
  mountedForm = null;

  const head = el("div", null, { class: "page-head" });
  const back = el("button", "← " + t("requests.title"), {
    class: "secondary small",
    type: "button",
  });
  back.addEventListener("click", () => void handleBack());
  head.appendChild(back);

  const heading = el("div", null, { class: "page-heading" });
  const request = state.request;
  heading.appendChild(
    el("h2", request ? requestTitle(request) : t("requests.new"), {
      class: "request-page-title",
    })
  );
  if (request) heading.appendChild(requestStatusBadges(request));
  head.appendChild(heading);
  head.appendChild(el("div", null, { class: "spacer" }));

  const body = el("div", null, { class: "request-page" });
  Content.replaceChildren(head, body);

  if (state.loading) {
    body.appendChild(el("p", t("loading"), { class: "muted" }));
    return;
  }
  if (state.error) {
    body.appendChild(el("p", state.error, { class: "form-error", role: "alert" }));
    const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
    retry.addEventListener("click", () => goBack());
    body.appendChild(retry);
    return;
  }

  // --- The rejection banner ------------------------------------------------
  if (request && state.mode === "edit") {
    body.appendChild(resubmitBanner(request));
  } else if (request && isStaleRequest(request)) {
    body.appendChild(el("p", t("requests.staleHint"), { class: "request-stale-note" }));
  }

  // --- The form, or what the broker sent read-only -------------------------
  if (state.mode === "new" || state.mode === "edit") {
    const form = buildRequestForm({
      request: state.mode === "edit" ? request : null,
      submit: state.mode === "edit" ? resubmitRequest : createRequest,
      done: handleFormDone,
      // A re-render keeps what was typed, so it is still unsaved work.
      dirty: Boolean(preserved),
    });
    mountedForm = form;
    body.appendChild(form.node);
    if (preserved) form.applyValues(preserved);
    form.focusFirstEmpty();
  } else {
    body.appendChild(readOnlyDetails(request));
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
    if (request.status !== "cancelled") body.appendChild(replyRow(request));
    body.appendChild(pageActions(request));
  }
}

// ---------------------------------------------------------------------------
// The read-only view of a request
// ---------------------------------------------------------------------------

/** Client and vehicle, then the policy details - what the office was sent. */
function readOnlyDetails(request) {
  const host = el("div", null, { class: "request-readonly" });
  const info = requestInfo(request);
  const fields = request.fields || {};

  host.appendChild(el("h3", t("requests.fields.infoTitle")));
  const infoList = el("dl", null, { class: "request-field-list" });
  for (const definition of REQUEST_INFO_FIELDS) {
    infoList.appendChild(el("dt", t(definition.labelKey)));
    const value = info[definition.key];
    const dd = el("dd", value || t("requests.fields.notProvided"));
    if (!value) dd.classList.add("is-quiet");
    infoList.appendChild(dd);
  }
  host.appendChild(infoList);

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

  host.appendChild(el("h3", t("requests.fields.title")));
  const fieldList = el("dl", null, { class: "request-field-list" });
  for (const [key, value] of policyRows) {
    fieldList.appendChild(el("dt", t(key)));
    const filled = value !== null && value !== undefined && value !== "";
    const dd = el("dd", filled ? String(value) : t("requests.fields.notProvided"));
    if (!filled) dd.classList.add("missing");
    fieldList.appendChild(dd);
  }
  host.appendChild(fieldList);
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


/** The conversation, oldest first. */
function conversationList(request) {
  const messages = Array.isArray(request.messages)
    ? request.messages
    : request.lastMessage
      ? [request.lastMessage]
      : [];
  const items = [];
  for (const message of messages) {
    // The broker's opening message carries the client info block, which is shown
    // on its own: only its own words belong in the conversation.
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
  host.appendChild(documentList(request, documents));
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


/** What can be done with the request: withdraw it, or delete it. */
function pageActions(request) {
  const actions = el("div", null, { class: "details-actions" });
  actions.appendChild(el("span"));

  if (request.status === "pending") {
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

  const deleteButton = el("button", t("requests.delete"), {
    class: "danger",
    type: "button",
  });
  deleteButton.addEventListener("click", () => void deleteRequest(request, deleteButton));
  actions.appendChild(deleteButton);

  return actions;
}

// Deleting is the broker's own decision about their own request, and it is not
// reversible: the dialog asks first, in the app's own colours (appConfirm), and
// only then is the request removed - from the board AND from the office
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
    goBack({ key: "requests.deleted", type: "success" });
  } catch (err) {
    console.error("Failed to delete a request:", err);
    if (button) button.disabled = false;
    toast((err && err.message) || t("requests.deleteFailed"), "error");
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
    await api("/client/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { ok: true };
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

/** The form was answered by the server: leave, with a toast for the board. */
function handleFormDone(result) {
  if (result && result.ok) {
    if (state.mode === "edit") {
      goBack({ key: "requests.form.sentAgain", type: "success" });
      return;
    }
    goBack({
      key: result.queued ? "requests.form.queued" : "requests.form.sent",
      type: result.queued ? "" : "success",
    });
    return;
  }
  if (result && result.stale) {
    // The two hours ran out while the form was open: the page shows it expired.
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
  const editingFields = (editing && editing.fields) || {};
  const editingInfo = editing ? parseBrokerInfo(editing.body) : {};
  // The broker's own words, as they were sent. The form has no message box of
  // its own any more - writing to the office happens in the conversation - but a
  // correction still carries the same body, so the opening message is not lost
  // by sending the request again.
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
  const pickedFiles = [];
  let dropArea = null;
  let fileCounter = null;
  let fileList = null;

  function readValues() {
    const values = {};
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      values[definition.key] = control ? String(control.value || "").trim() : "";
    }
    // There is no message box to read: a new request says nothing here, and a
    // correction keeps the words it was sent with.
    values.message = editingMessage;
    return values;
  }

  function applyValues(values) {
    if (!values) return;
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      const value = values[definition.key];
      if (control && value !== undefined && value !== null && value !== "") {
        control.value = value;
      }
    }
    refreshSubject();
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
      label.appendChild(
        el("span", "*", { class: "required-mark", "aria-hidden": "true" })
      );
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

  /** The date field, the selects and the inputs all take `.value`. */
  function controlValue(definition) {
    const stored = editingFields[definition.key];
    if (stored !== undefined && stored !== null && String(stored).trim() !== "") {
      return String(stored).trim();
    }
    return editingInfo[definition.key] || "";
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
  const subjectPreview = el("p", null, {
    class: "subject-preview",
    "aria-live": "polite",
  });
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

  // What the request already says, so correcting a rejection is an edit instead
  // of typing everything again. The page may overwrite it afterwards (a language
  // change re-renders the form with what was on screen).
  if (editing) {
    for (const definition of REQUEST_FIELDS) {
      const control = controls[definition.key];
      const value = controlValue(definition);
      if (control && value) control.value = value;
    }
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
  const filesSection = formSection(
    t("requests.form.files"),
    t("requests.form.filesNote")
  );
  filesSection.classList.add("form-section-files");
  fileCounter = el("span", null, { class: "files-counter" });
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
    // Captured before the first await, so clearing the input cannot empty it.
    for (const file of Array.from(files || [])) {
      if (keptFiles.length + pickedFiles.length >= MAX_REQUEST_FILES) {
        errorLine.textContent = fmt(t("requests.form.tooManyFiles"), {
          n: MAX_REQUEST_FILES,
        });
        break;
      }
      if (file.size > MAX_REQUEST_FILE_BYTES) {
        errorLine.textContent = fmt(t("requests.form.fileTooBig"), {
          name: file.name,
          size: Math.round(MAX_REQUEST_FILE_BYTES / (1024 * 1024)),
        });
        continue;
      }
      try {
        pickedFiles.push(await readFileAsBase64(file));
        markDirty();
      } catch (err) {
        errorLine.textContent = (err && err.message) || String(err);
      }
    }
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

  filesSection.appendChild(dropArea);
  filesSection.appendChild(fileInput);

  // Attachments are the only bulky part of the form left, so they take the row:
  // writing to the office is done in the conversation below, not here.
  form.appendChild(filesSection);

  // --- Actions ------------------------------------------------------------
  form.appendChild(errorLine);
  const actions = el("div", null, { class: "form-actions" });
  const cancelButton = el("button", t("cancel"), { class: "secondary", type: "button" });
  cancelButton.addEventListener("click", () => void handleBack());
  const sendButton = el(
    "button",
    t(editing ? "requests.form.resend" : "requests.form.send"),
    { type: "submit" }
  );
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
    // The files already on the request count: correcting a number must not force
    // the broker to upload the same document again.
    const errors = validateRequestValues(values, pickedFiles.concat(keptFiles));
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
    if (editing && removedIds.size > 0) {
      // The attachments the broker took off. The server flags them when it
      // stores the correction, so the office sees only the current set.
      payload.removeDocumentIds = Array.from(removedIds);
    }

    sendButton.disabled = true;
    sendButton.textContent = editing
      ? t("requests.form.resending")
      : t("requests.form.sending");
    const result = await cfg.submit(payload);
    if (result && result.ok) {
      // Leaving the page is done()'s business: it knows where to go and what to
      // say there.
      if (typeof cfg.done === "function") cfg.done(result);
      return;
    }
    sendButton.disabled = false;
    sendButton.textContent = editing
      ? t("requests.form.resend")
      : t("requests.form.send");
    errorLine.textContent = (result && result.error) || t("serverError");
    if (typeof cfg.done === "function") cfg.done(result);
  });

  renderFiles();
  refreshSubject();

  return {
    node: form,
    readValues,
    applyValues,
    isDirty: () => dirty,
    // Only a form nobody has touched takes the focus: a re-render (a language
    // change) must not pull the caret away from where the broker is.
    focusFirstEmpty() {
      if (editing) return;
      const first = REQUEST_POLICY_FIELDS[0];
      const control = first ? controls[first.key] : null;
      if (!control || typeof control.focus !== "function") return;
      if (String(control.value || "").trim() !== "") return;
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
// Start
// ---------------------------------------------------------------------------

function init() {
  renderHeader();
  // The update banner asks before it restarts the app: a broker halfway through
  // a request must not lose it. Registered ONCE, reading whatever form is on
  // screen - a re-render must not pile up checks.
  registerUnsavedWork(() => Boolean(mountedForm && mountedForm.isDirty()));
  // Which request this page is for. No target (or an unreadable one) means the
  // broker pressed "New request".
  const target = takeRequestPageTarget();
  if (target && target.id) {
    void loadRequest(target.id);
    return;
  }
  state.mode = "new";
  render();
}

init();

