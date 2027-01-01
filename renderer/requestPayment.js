"use strict";

// Card pre-payment for an insurance REQUEST (before the policy exists).
//
// The broker can take the money for a pending request through the same hosted
// Stripe Checkout Session the History tab uses for a policy. The server creates
// the session for the request's own id, credits the broker's balance when the
// webhook confirms the card, and stamps the payment on the request. The office
// then creates the policy from the request as usual; the policy's price is
// charged from the broker's balance the ordinary way.
//
// This file only draws the request's payment section and its dialog. The API
// owns every amount and every state.

let requestPayDialogOpen = false;

/** The server's payment summary of a request, or null when none was started. */
function requestPaymentRecord(request) {
  const payment = request && request.payment;
  return payment && typeof payment === "object" ? payment : null;
}

/** The translation key of the request's card-payment state, or "". */
function requestPaymentStateKey(request) {
  const payment = requestPaymentRecord(request);
  const status = payment ? String(payment.status || "").trim().toLowerCase() : "";
  if (status === "paid") return "requests.payment.badgePaid";
  if (status === "open") return "requests.payment.badgeOpen";
  if (status === "failed") return "requests.payment.badgeFailed";
  if (status === "expired") return "requests.payment.badgeExpired";
  if (status === "cancelled") return "requests.payment.badgeCancelled";
  if (status === "refunded") return "requests.payment.badgeRefunded";
  return "";
}

/** Whether this request may be paid by card now (pending, prices visible). */
function requestCanPrepay(request) {
  if (!request) return false;
  if (String(request.type || "insurance").toLowerCase() === "annulment") {
    return false;
  }
  if (normalizeRequestStatus(request.status) !== "pending") return false;
  if (typeof brokerSeesPrices === "function" && !brokerSeesPrices()) return false;
  // Something already paid must not offer Take payment again: the server would
  // refuse it, and a second card charge is never what the broker meant.
  const payment = requestPaymentRecord(request);
  if (payment && String(payment.status || "").toLowerCase() === "paid") return false;
  return true;
}

/** A payment amount in its own currency (EUR normally; TRY for a border auto). */
function requestPaymentMoney(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  const code = String(currency || "EUR").trim().toUpperCase() || "EUR";
  if (code === "EUR" && typeof formatEuro === "function") {
    return formatEuro(amount, getLang());
  }
  const locale =
    getLang() === "en" ? "en-GB" : getLang() === "tr" ? "tr-TR" : "bg-BG";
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

/**
 * The card-payment block on a request page: the current state and, while the
 * request is still pending and the account sees prices, the Take payment
 * button. A request with no payment yet gets only the invitation + button.
 *
 * @param {Object} request  A full request from GET /client/requests/:id.
 * @returns {HTMLElement|null}
 */
function requestPaymentSection(request) {
  if (!request) return null;
  if (String(request.type || "insurance").toLowerCase() === "annulment") return null;
  const payment = requestPaymentRecord(request);
  const canPay = requestCanPrepay(request);
  if (!payment && !canPay) return null;

  const host = el("div", null, { class: "request-payment" });
  host.appendChild(el("h3", t("history.payTitle"), { class: "request-payment-title" }));

  if (payment) {
    const status = String(payment.status || "").trim().toLowerCase();
    const refund =
      request.refund && typeof request.refund === "object" ? request.refund : null;
    const refundStatus = refund ? String(refund.status || "").toLowerCase() : "";
    const key = requestPaymentStateKey(request);
    let state = key ? t(key) : "";
    if (payment.amount) {
      const amount = requestPaymentMoney(payment.amount, payment.currency);
      if (amount) state = state ? `${state}: ${amount}` : amount;
    }
    if (status === "paid" && payment.paidAt) {
      state = `${state} · ${formatDateTime(payment.paidAt)}`;
    }
    host.appendChild(
      el("p", state, { class: `request-payment-state is-${status}`, role: "status" })
    );
    if (status === "paid") {
      const requestStatus = normalizeRequestStatus(request.status);
      const hintKey =
        requestStatus === "approved"
          ? "requests.payment.createdHint"
          : requestStatus === "pending"
            ? "requests.payment.paidHint"
            : "";
      if (hintKey) {
        host.appendChild(
          el("p", t(hintKey), { class: "request-payment-hint" })
        );
      }
      if (refundStatus) {
        const refundKey = {
          pending: "requests.refund.statusPending",
          processing: "requests.refund.statusProcessing",
          rejected: "requests.refund.statusRejected",
          failed: "requests.refund.statusFailed",
          refunded: "requests.refund.statusRefunded",
        }[refundStatus];
        if (refundKey) {
          host.appendChild(
            el("p", t(refundKey), {
              class: `request-payment-refund is-${refundStatus}`,
              role: "status",
            })
          );
        }
        if (refundStatus === "rejected" || refundStatus === "failed") {
          host.appendChild(
            el("p", t("requests.refund.retryHint"), {
              class: "request-payment-hint",
            })
          );
        }
      }
      const canAskRefund =
        requestStatus !== "approved" &&
        !request.insuranceBlancNumber &&
        !["pending", "processing", "refunded"].includes(refundStatus) &&
        Number(payment.amount) > 0;
      if (canAskRefund) {
        const refundButton = el("button", t("requests.refund.button"), {
          class: "secondary request-refund-button",
          type: "button",
        });
        refundButton.addEventListener("click", () => promptRequestRefund(request));
        host.appendChild(refundButton);
      }
    } else if (status === "open") {
      host.appendChild(
        el("p", t("requests.payment.openHint"), { class: "request-payment-hint" })
      );
    } else if (status === "refunded") {
      host.appendChild(
        el("p", t("requests.refund.statusRefunded"), {
          class: "request-payment-refund is-refunded",
          role: "status",
        })
      );
    }
  } else {
    host.appendChild(
      el("p", t("requests.payment.help"), { class: "request-payment-hint" })
    );
  }

  if (canPay) {
    const button = el("button", t("history.payButton"), {
      class: "request-payment-button",
      type: "button",
    });
    button.addEventListener("click", () => promptRequestPayment(request));
    host.appendChild(button);
  }
  return host;
}

let requestRefundDialogOpen = false;

/**
 * Ask the office for a FULL refund of a card-paid request that has no policy
 * yet. The broker must attach a reason; the office approves and Stripe returns
 * the whole amount to the original card.
 */
function promptRequestRefund(request) {
  if (requestRefundDialogOpen) return;
  const requestId = Number(request && request.id);
  if (!Number.isInteger(requestId) || requestId <= 0) return;
  requestRefundDialogOpen = true;
  let closed = false;
  let busy = false;

  const payment = requestPaymentRecord(request) || {};
  const amount =
    requestPaymentMoney(payment.amount, payment.currency) || String(payment.amount || "");
  const backdrop = el("div", null, { class: "confirm-backdrop" });
  const dialog = el("div", null, {
    class: "confirm-dialog history-pay-dialog request-refund-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "RequestRefundDialogTitle",
  });
  const header = el("div", null, { class: "confirm-header" });
  header.appendChild(
    el("span", "↩", { class: "confirm-icon history-pay-icon", "aria-hidden": "true" })
  );
  header.appendChild(
    el("h2", t("requests.refund.title"), {
      class: "confirm-title",
      id: "RequestRefundDialogTitle",
    })
  );
  dialog.appendChild(header);
  dialog.appendChild(
    el("p", fmt(t("requests.refund.hint"), { amount }), {
      class: "confirm-message request-refund-hint",
    })
  );
  const faultLabel = el("label", t("requests.refund.fault"), {
    class: "request-refund-label",
    for: "RequestRefundFault",
  });
  dialog.appendChild(faultLabel);
  const faultSelect = el("select", null, {
    class: "request-refund-fault",
    id: "RequestRefundFault",
  });
  for (const fault of ["broker", "worker", "client", "none"]) {
    faultSelect.appendChild(
      el("option", t(`requests.refund.fault.${fault}`), { value: fault })
    );
  }
  dialog.appendChild(faultSelect);
  const faultHint = el("p", t("requests.refund.fault.brokerHint"), {
    class: "request-refund-fault-hint",
  });
  faultSelect.addEventListener("change", () => {
    faultHint.textContent = t(
      `requests.refund.fault.${faultSelect.value || "none"}Hint`
    );
  });
  dialog.appendChild(faultHint);
  const label = el("label", t("requests.refund.reason"), {
    class: "request-refund-label",
    for: "RequestRefundReason",
  });
  dialog.appendChild(label);
  const input = el("textarea", null, {
    class: "request-refund-textarea",
    id: "RequestRefundReason",
    placeholder: t("requests.refund.placeholder"),
    rows: "4",
  });
  dialog.appendChild(input);
  const status = el("p", null, { class: "request-refund-error", role: "alert" });
  dialog.appendChild(status);
  const actions = el("div", null, { class: "confirm-actions" });
  const cancelButton = el("button", t("requests.refund.cancel"), {
    class: "secondary",
    type: "button",
  });
  const sendButton = el("button", t("requests.refund.send"), {
    class: "danger",
    type: "button",
  });
  actions.appendChild(cancelButton);
  actions.appendChild(sendButton);
  dialog.appendChild(actions);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);

  const close = () => {
    if (closed || busy) return;
    closed = true;
    document.removeEventListener("keydown", keydown, true);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    requestRefundDialogOpen = false;
  };
  const keydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  cancelButton.addEventListener("click", close);
  document.addEventListener("keydown", keydown, true);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  input.focus();

  sendButton.addEventListener("click", async () => {
    if (busy) return;
    const reason = String(input.value || "").trim();
    if (!reason) {
      status.textContent = t("requests.refund.required");
      input.focus();
      return;
    }
    busy = true;
    sendButton.disabled = true;
    cancelButton.disabled = true;
    status.textContent = "";
    try {
      await api(`/client/requests/${requestId}/refund-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, fault: faultSelect.value || "none" }),
      });
      busy = false;
      closed = true;
      document.removeEventListener("keydown", keydown, true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      requestRefundDialogOpen = false;
      toast(t("requests.refund.sent"), "success");
      if (typeof reloadRequest === "function") void reloadRequest();
    } catch (err) {
      busy = false;
      sendButton.disabled = false;
      cancelButton.disabled = false;
      console.error("Could not request the refund:", err);
      status.textContent = (err && err.message) || t("requests.refund.failed");
      input.focus();
    }
  });
}

/**
 * The "Card payment" dialog for a request: pay on this computer (walk-in) or
 * send the customer the hosted Checkout link (remote). The dialog follows the
 * request's payment status every 4 s while it is open, so it flips to "Paid" as
 * soon as the webhook has settled the money.
 */
function promptRequestPayment(request) {
  if (requestPayDialogOpen) return;
  const requestId = Number(request && request.id);
  if (!Number.isInteger(requestId) || requestId <= 0) return;
  if (!window.bridge || typeof window.bridge.OpenCheckout !== "function") {
    toast(t("history.payFailed"), "error");
    return;
  }
  requestPayDialogOpen = true;

  const checkoutPath = `/client/requests/${requestId}/checkout`;
  const requestPath = `/client/requests/${requestId}`;
  const subject = String((request && request.subject) || `#${requestId}`);
  let closed = false;
  let busy = false;
  let link = null;
  let pollTimer = null;
  let optionButtons = [];
  // A "Send & take payment" request starts as a server-side DRAFT. A remote
  // link creation publishes it; a walk-in stays a draft until Stripe confirms
  // the card. Closing the dialog while it is still a draft abandons it.
  let draft = Boolean(request && request.draft);

  const backdrop = el("div", null, { class: "confirm-backdrop" });
  const dialog = el("div", null, {
    class: "confirm-dialog history-pay-dialog",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "RequestPayDialogTitle",
  });

  const header = el("div", null, { class: "confirm-header" });
  header.appendChild(
    el("span", "€", {
      class: "confirm-icon history-pay-icon",
      "aria-hidden": "true",
    })
  );
  header.appendChild(
    el("h2", t("history.payTitle"), {
      class: "confirm-title",
      id: "RequestPayDialogTitle",
    })
  );
  dialog.appendChild(header);
  dialog.appendChild(
    el("p", fmt(t("requests.payment.forRequest"), { subject }), {
      class: "confirm-message history-pay-policy",
    })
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
  const close = (options) => {
    if (closed) return;
    // Never race an in-flight link creation / OpenCheckout with the draft
    // cleanup: let that request finish, then the broker can close again.
    if (draft && busy) return;
    closed = true;
    stopPoll();
    document.removeEventListener("keydown", keydown, true);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    requestPayDialogOpen = false;
    if (draft) {
      void abandonDraft();
    } else if (
      options &&
      options.returnToDashboard === true &&
      typeof goBack === "function"
    ) {
      // Copying the link is the end of the payment hand-off: close the dialog
      // and go back to the Requests board, where the "Link copied." note is
      // shown. The request itself stays at Awaiting payment.
      goBack({ key: "history.payLinkCopied", type: "success" });
    } else if (typeof reloadRequest === "function") {
      void reloadRequest();
    }
  };
  const keydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  closeButton.addEventListener("click", () => close());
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
    body.appendChild(
      el("p", t("requests.payment.dialogHint"), { class: "history-pay-hint" })
    );
    const walkIn = optionButton(
      "history.payWalkIn",
      "history.payWalkInHint",
      () => void startWalkIn()
    );
    const remote = optionButton("history.payRemote", "history.payRemoteHint", () => {
      void createRemoteLink();
    });
    optionButtons = [walkIn, remote];
    body.appendChild(walkIn);
    body.appendChild(remote);
  };

  const showOpened = (data) => {
    body.replaceChildren();
    body.appendChild(
      el("p", t("history.payOpened"), { class: "history-pay-opened" })
    );
    const amount = requestPaymentMoney(data.totalAmount, data.currency);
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

  /**
   * The broker closed the dialog before the payment path was complete. The
   * request must not survive: cancel its still-open Checkout Session (so the
   * customer cannot pay an abandoned attempt) and delete the draft. If the
   * server already published it (the response was lost, or the customer paid
   * in the meantime) it is a real request: keep it and just refresh the page.
   */
  async function abandonDraft() {
    try {
      // Re-read first: a lost response or a just-paid webhook may already
      // have published this request. Never delete something that is now real.
      try {
        const info = await api(requestPath);
        const fresh = info && info.request;
        if (fresh && fresh.draft === false) {
          draft = false;
          if (typeof reloadRequest === "function") void reloadRequest();
          return;
        }
      } catch {
        // A failed read is not proof the draft is gone; DELETE below decides.
      }

      if (link && link.id && link.status === "open") {
        try {
          const cancelled = await api(
            `/client/payment-links/${Number(link.id)}/cancel`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}",
            }
          );
          if (cancelled && cancelled.status === "paid") {
            draft = false;
            if (typeof reloadRequest === "function") void reloadRequest();
            return;
          }
        } catch (err) {
          if (err && (err.code === "already_paid" || err.status === 409)) {
            draft = false;
            if (typeof reloadRequest === "function") void reloadRequest();
            return;
          }
          throw err;
        }
      }

      await api(requestPath, { method: "DELETE" });
      if (typeof goBack === "function") {
        goBack({ key: "requests.payment.abandoned", type: "" });
      }
    } catch (err) {
      console.error("Could not abandon the draft request:", err);
      toast(t("requests.payment.abandonFailed"), "error");
      if (typeof reloadRequest === "function") void reloadRequest();
    }
  }

  async function startWalkIn() {
    if (busy) return;
    busy = true;
    setOptionsDisabled(true);
    status.className = "history-pay-status";
    status.textContent = t("history.payOpening");
    try {
      const data = await api(checkoutPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "walk_in" }),
      });
      if (!data || !data.url) throw new Error(t("history.payFailed"));
      draft = Boolean(data.draft);
      // Remember the new session BEFORE opening the browser: if the bridge
      // cannot open it, closing the dialog can still expire this session and
      // delete the draft instead of leaving a payable draft behind.
      link = {
        id: data.linkId,
        url: data.url,
        totalAmount: data.totalAmount,
        creditAmount: data.creditAmount,
        currency: data.currency,
        expiresAt: data.expiresAt,
        status: "open",
        channel: data.channel || "walk_in",
      };
      const opened = await window.bridge.OpenCheckout(String(data.url));
      if (opened && opened.ok === false) {
        throw new Error(opened.error || t("history.payFailed"));
      }
      busy = false;
      showOpened(data);
      // Follow the payment too: the customer may finish while the dialog is
      // still open, and the same status poll flips it to Paid.
      startPoll();
    } catch (err) {
      busy = false;
      setOptionsDisabled(false);
      console.error("Failed to start the request's card payment:", err);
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
      console.error("Could not cancel the request's payment link:", err);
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
      const data = await api(checkoutPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "remote" }),
      });
      if (!data || !data.url) throw new Error(t("history.payFailed"));
      // The server publishes a draft when the remote link is created.
      draft = Boolean(data.draft);
      // Copy the link and go straight back to the dashboard: no intermediate
      // "link is on screen" modal. If the clipboard refuses, keep the link
      // visible as a fallback so the broker can still use it.
      const copied = await copyLinkText(data.url);
      busy = false;
      if (copied) {
        close({ returnToDashboard: true });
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
        channel: data.channel || "remote",
      });
    } catch (err) {
      busy = false;
      console.error("Failed to create the request's payment link:", err);
      status.className = "history-pay-status is-error";
      status.textContent = (err && err.message) || t("history.payFailed");
      if (link) {
        if (link.status === "open") startPoll();
      } else {
        setOptionsDisabled(false);
      }
    }
  }

  const startPoll = () => {
    stopPoll();
    pollTimer = setInterval(() => {
      void pollPayment();
    }, 4000);
  };

  async function pollPayment() {
    const shown = link;
    if (closed || !shown || shown.status !== "open") return;
    let data;
    try {
      data = await api(requestPath);
    } catch (err) {
      return; // a failed poll is quiet: the next one tries again
    }
    if (closed || link !== shown) return;
    if (data && data.request && typeof data.request.draft === "boolean") {
      draft = Boolean(data.request.draft);
    }
    const payment = requestPaymentRecord(data && data.request);
    if (!payment) return;
    const nextStatus = String(payment.status || "").trim().toLowerCase();
    if (!nextStatus || nextStatus === shown.status) return;
    const becamePaid = nextStatus === "paid";
    showLink({
      ...shown,
      status: nextStatus,
      amount: payment.amount,
      paidAt: payment.paidAt,
      expiresAt: payment.expiresAt || shown.expiresAt,
    });
    if (becamePaid) {
      toast(t("history.payLinkPaid"), "success");
      if (typeof reloadRequest === "function") void reloadRequest();
    } else if (nextStatus === "failed") {
      toast(t("history.payLinkFailed"), "error");
    }
  }

  const showLink = (next) => {
    link = next;
    stopPoll();
    body.replaceChildren();
    status.className = "history-pay-status";
    status.textContent = "";

    const amount = requestPaymentMoney(link.totalAmount, link.currency);
    if (amount) {
      body.appendChild(
        el("p", fmt(t("history.payAmount"), { amount }), {
          class: "history-pay-amount",
        })
      );
    }
    body.appendChild(
      el("p", t("history.payLinkHint"), { class: "history-pay-note" })
    );

    const box = el("div", null, { class: "history-pay-link-box" });
    // Clicking the link field itself copies it; the copy cursor is set in CSS.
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
      if (copied) close({ returnToDashboard: true });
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

    const live = el("p", null, {
      class: "history-pay-link-state",
      role: "status",
    });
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
