"use strict";

// How a request is shown, on the cards AND on a request's own page.
//
// Both pages build the same things - the title of a request, the badges that say
// what happened to it, the small facts the broker sent, the printable document
// rows - so they are built here, once. Display only: nothing in this file reads
// or writes the server.

/**
 * The client/vehicle facts a request carries. They travel inside the body (see
 * requestFields.js), so they are parsed from it; a value the server stores as a
 * field wins when it exists.
 */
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

/** The heading of a request: the client, then the car, then the blanc. */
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

/** A small chip naming that mode, for the card and the request page header. */
function requestModeBadge(request) {
  const info = request && request.body ? parseBrokerInfo(request.body) : {};
  // A request from before the modes has no line: no chip rather than a guess.
  if (!info.mode) return null;
  const mode = normalizeRequestMode(info.mode);
  const chip = el(
    "span",
    t(
      mode === "standard"
        ? "requests.mode.standardShort"
        : "requests.mode.expressShort"
    ),
    { class: `request-mode-chip is-${mode}` }
  );
  chip.title = t(
    mode === "standard"
      ? "requests.mode.standardHint"
      : "requests.mode.expressHint"
  );
  return chip;
}

/** The request's card-payment status ("open", "paid", ...), or "". */
function requestPaymentStatus(request) {
  const payment = request && request.payment;
  if (!payment || typeof payment !== "object") return "";
  return String(payment.status || "").trim().toLowerCase();
}

/**
 * The broker-facing progress label: awaiting payment -> pending creation ->
 * created (or the terminal answer). The server sends `progress`; the payment
 * status tells a paid request in the office queue from an ordinary one.
 */
function requestProgressKey(request) {
  const progress = String((request && request.progress) || "").trim().toLowerCase();
  if (progress === "awaiting_payment") return "requests.progress.awaitingPayment";
  if (progress === "pending_creation") {
    return requestPaymentStatus(request) === "paid"
      ? "requests.progress.paidPendingCreation"
      : "requests.progress.pendingCreation";
  }
  if (progress === "created") return "requests.progress.created";
  if (progress === "expired") return "requests.progress.expired";
  if (progress === "refunded") return "requests.progress.refunded";
  return "";
}

/**
 * The badges of one request: the status (always), "Expired" when a rejection can
 * no longer be corrected, and the office's answer next to them - never instead
 * of the status, because an approved request that has been answered is both.
 *
 * The BOARD asks for the status only (`{ office: false }`): a card is small, and
 * the office's words are already on it as the note underneath, so a pill that
 * repeats them would only eat a line. The request's own page keeps both.
 *
 * @param {Object} request
 * @param {{office?: boolean}} [options]
 * @returns {HTMLElement}
 */
function requestStatusBadges(request, options) {
  const opts = options || {};
  const withOffice = opts.office !== false;
  const status = normalizeRequestStatus(request.status);
  const host = el("span", null, { class: "request-badges" });

  const badge = el("span", null, { class: "request-badge" });
  badge.appendChild(el("span", null, { class: "request-badge-dot" }));
  // The broker sees the real stage: a Send & take payment request is
  // "Awaiting payment" (not "Awaiting approval" - the office does not have it
  // yet), a paid one is "Paid - pending creation", and an approved one is
  // "Created". Older payloads without `progress` keep the raw status label.
  badge.appendChild(
    document.createTextNode(
      t(requestProgressKey(request) || requestStatusKey(request.status))
    )
  );
  if (status === "approved") badge.classList.add("is-approved");
  if (status === "rejected") badge.classList.add("is-rejected");
  host.appendChild(badge);

  if (isStaleRequest(request)) {
    const staleBadge = el("span", null, { class: "request-badge is-stale" });
    staleBadge.appendChild(el("span", null, { class: "request-badge-dot" }));
    staleBadge.appendChild(document.createTextNode(t("requests.stale")));
    host.appendChild(staleBadge);
  }

  if (requestIsFinished(request)) {
    const finishedBadge = el("span", null, { class: "request-badge is-finished" });
    finishedBadge.appendChild(el("span", null, { class: "request-badge-dot" }));
    finishedBadge.appendChild(document.createTextNode(t("requests.finished")));
    host.appendChild(finishedBadge);
  }

  if (withOffice && officeMessageText(request)) {
    const officeBadge = el("span", null, { class: "request-badge is-office" });
    officeBadge.appendChild(el("span", null, { class: "request-badge-dot" }));
    officeBadge.appendChild(
      document.createTextNode(t(requestOfficeBadgeKey(request)))
    );
    host.appendChild(officeBadge);
  }
  return host;
}

// The handful of values an employee needs at a glance, as small chips. Only
// what the broker actually sent is listed.
function requestFactsList(request) {
  const fields = (request && request.fields) || {};
  const rows = [
    ["blancNumber", "requests.fields.blancNumber", fields.blancNumber],
    ["carNumber", "requests.fields.carNumber", fields.carNumber],
    ["vehicleType", "requests.fields.vehicleType", fields.vehicleType],
    [
      "startDate",
      "requests.fields.startDate",
      fields.startDate ? requestDayDisplay(fields.startDate) : "",
    ],
    ["duration", "requests.fields.duration", fields.duration],
  ];
  const filled = rows.filter(
    ([, , value]) => value !== null && value !== undefined && value !== ""
  );
  if (filled.length === 0) return null;

  const list = el("dl", null, { class: "request-facts" });
  for (const [fieldKey, labelKey, value] of filled) {
    const shown =
      typeof requestFieldDisplayValue === "function"
        ? requestFieldDisplayValue(fieldKey, value)
        : String(value);
    const fact = el("div", null, { class: "request-fact" });
    fact.appendChild(el("dt", t(labelKey)));
    fact.appendChild(el("dd", shown));
    list.appendChild(fact);
  }
  return list;
}

/**
 * One half of a document's name: the button that prints (left) or saves a copy
 * (right). The word inside it appears when the half is hovered, while the part
 * of the file name under the pointer blurs (app.css .doc-half).
 *
 * @param {"print"|"save"} action
 * @param {string} label  The translated word ("Print" / "Save").
 * @param {string} filename
 * @returns {HTMLButtonElement}
 */
function documentAction(action, label, filename) {
  const button = el("button", null, {
    class: `doc-half is-${action}`,
    type: "button",
    title: `${filename} - ${label}`,
    "aria-label": `${label}: ${filename}`,
  });
  button.appendChild(el("span", label, { class: "doc-half-label" }));
  return button;
}

/**
 * The files of a request: icon + name + size, and the row shows its own state
 * (printing / printed / saving / saved / failed) because printing is silent -
 * there is no dialog to close.
 *
 * The FILE NAME is the two actions: its left half prints the document, its
 * right half saves a copy on this computer (the normal Windows save dialog,
 * src/main.js SaveDocument). Hovering either half blurs that part of the name
 * and shows which function it is about to do.
 *
 * After a successful print the request may be complete: when the last file the
 * OFFICE sent has been printed, `maybeFinishApprovedRequest` moves it to the
 * Finished tab. `onPrinted` then lets the page repaint (the board re-reads its
 * list, the request page reloads itself). Saving is not printing: a saved copy
 * never moves the request anywhere.
 *
 * @param {Object} request
 * @param {Array} documents
 * @param {Function} [onPrinted]  Called with the request (updated when it was
 *   just finished).
 */
function documentList(request, documents, onPrinted) {
  const list = el("ul", null, { class: "request-documents" });
  for (const document of documents) {
    const kind = documentKind(document.mimeType, document.filename);

    const item = el("li", null, { class: "doc-item" });
    const row = el("div", null, { class: "doc-row" });
    row.dataset.kind = kind;

    const icon = el("span", null, { class: "doc-icon" });
    icon.innerHTML = documentIconSvg(kind);
    row.appendChild(icon);

    const name = el("span", null, { class: "doc-name" });
    name.appendChild(el("span", document.filename, { class: "doc-name-text" }));
    const printHalf = documentAction("print", t("requests.print"), document.filename);
    const saveHalf = documentAction("save", t("requests.save"), document.filename);
    name.appendChild(printHalf);
    name.appendChild(saveHalf);
    row.appendChild(name);

    row.appendChild(el("span", formatFileSize(document.size), { class: "doc-size" }));

    const printState = el("span", null, { class: "doc-state" });
    row.appendChild(printState);

    printHalf.addEventListener("click", async (event) => {
      event.stopPropagation();
      const printed = await printRequestDocument(
        request,
        document,
        printHalf,
        printState
      );
      if (!printed) return;
      const finished = await maybeFinishApprovedRequest(request);
      if (typeof onPrinted === "function") onPrinted(finished || request);
    });

    saveHalf.addEventListener("click", async (event) => {
      event.stopPropagation();
      await saveRequestDocument(request, document, saveHalf, printState);
    });

    item.appendChild(row);
    list.appendChild(item);
  }
  return list;
}
