"use strict";

// Runs the REAL requestPayment.js pre-payment block in a vm over a tiny fake
// DOM. The server and Stripe are stubbed, so this checks the BrokerClient half:
//   * a pending request with no payment shows the explanation + Take payment;
//   * remote: POST /client/requests/:id/checkout { channel: "remote" }, show the
//     link, copy it, poll the REQUEST for "paid" and reload the page;
//   * walk-in: the same route with channel walk_in and OpenCheckout through the
//     bridge; it follows the payment too.
//
// Run with:  node test/client/requestPaymentDialog.test.cjs

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const PAGE = fs.readFileSync(
  path.join(ROOT, "renderer", "requestPayment.js"),
  "utf8"
);
const REQUEST_PAGE = fs.readFileSync(
  path.join(ROOT, "renderer", "RequestPage", "RequestPage.js"),
  "utf8"
);

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.stack) || err));
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}

class Node {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this._text = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.id = "";
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join(" ");
  }
  appendChild(c) {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  append(...cs) {
    for (const c of cs) this.appendChild(c);
  }
  replaceChildren(...cs) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const c of cs) this.appendChild(c);
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners[type] || [];
    this.listeners[type] = list.filter((x) => x !== fn);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === "id") this.id = v;
  }
  getAttribute(k) {
    return this.attrs[k];
  }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentNode = null;
  }
  emit(type, ev) {
    for (const fn of [...(this.listeners[type] || [])]) fn(ev);
  }
  click() {
    this.emit("click", {
      stopPropagation() {},
      preventDefault() {},
      target: this,
    });
  }
  get classList() {
    const self = this;
    return {
      toggle(name, force) {
        const has = self.className.split(/\s+/).includes(name);
        const want = force === undefined ? !has : Boolean(force);
        if (want && !has) self.className = (self.className + " " + name).trim();
        if (!want && has) {
          self.className = self.className
            .split(/\s+/)
            .filter((c) => c !== name)
            .join(" ");
        }
      },
      add(name) {
        this.toggle(name, true);
      },
      contains(name) {
        return self.className.split(/\s+/).includes(name);
      },
    };
  }
}

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children) walk(c, out);
  return out;
}

function makeHarness() {
  const calls = {
    api: [],
    opened: [],
    copied: [],
    toasts: [],
    reload: 0,
    goBack: 0,
    lastFlash: null,
    intervals: [],
  };
  let apiHandler = async () => ({});
  let pricesVisible = true;
  const document = {
    body: new Node("body"),
    listeners: {},
    createElement: (tag) => new Node(tag),
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] || []).filter((x) => x !== fn);
    },
    getElementById() {
      return null;
    },
  };
  const ctx = {
    console,
    document,
    window: {
      bridge: {
        OpenCheckout: async (url) => {
          calls.opened.push(url);
          return { ok: true };
        },
        CopyText: async (text) => {
          calls.copied.push(text);
          return { ok: true };
        },
      },
    },
    t: (key) => (key === "history.payAmount" ? "Customer pays {amount}" : key),
    fmt: (template, values) =>
      String(template).replace(/\{(\w+)\}/g, (m, k) =>
        values && k in values ? values[k] : m
      ),
    el: (tag, text, attrs) => {
      const node = document.createElement(tag);
      if (text !== undefined && text !== null) node.textContent = text;
      if (attrs) {
        for (const k of Object.keys(attrs)) {
          if (k === "class") node.className = attrs[k];
          else if (k === "type") node.type = attrs[k];
          else node.setAttribute(k, attrs[k]);
        }
      }
      return node;
    },
    toast: (msg, kind) => calls.toasts.push({ msg, kind }),
    api: async (p, opts) => {
      calls.api.push({ p, opts });
      return apiHandler(p, opts);
    },
    formatEuro: (v) => `EUR ${Number(v).toFixed(2)}`,
    getLang: () => "en",
    formatDateTime: (v) => `TIME(${String(v).slice(0, 10)})`,
    normalizeRequestStatus: (value) =>
      ["pending", "approved", "rejected", "cancelled"].includes(
        String(value || "").toLowerCase()
      )
        ? String(value).toLowerCase()
        : "pending",
    brokerSeesPrices: () => pricesVisible,
    reloadRequest: () => {
      calls.reload++;
    },
    goBack: (flash) => {
      calls.goBack++;
      calls.lastFlash = flash;
    },
    setInterval: (fn) => {
      calls.intervals.push(fn);
      return calls.intervals.length;
    },
    clearInterval: (id) => {
      if (id) calls.intervals[id - 1] = null;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(PAGE, ctx, { filename: "requestPayment.js" });
  return {
    ctx,
    document,
    calls,
    setApi: (fn) => {
      apiHandler = fn;
    },
    setPricesVisible: (value) => {
      pricesVisible = value;
    },
  };
}

const settle = () => new Promise((r) => setImmediate(r));
async function settleMany(n = 8) {
  for (let i = 0; i < n; i++) await settle();
}

const request = {
  id: 31,
  type: "insurance",
  status: "pending",
  subject: "Duration: 1 month, Blanc Number: 174505",
  payment: null,
};

(async () => {
  await check("a pending request invites prepayment while prices are visible", () => {
    const h = makeHarness();
    const section = h.ctx.requestPaymentSection(request);
    ok(section, "no payment section");
    ok(section.textContent.includes("requests.payment.help"), "no explanation");
    const button = walk(section).find((n) =>
      String(n.className).includes("request-payment-button")
    );
    ok(button, "no Take payment button");
    eq(button.textContent, "history.payButton");
    const hidden = h.ctx.requestPaymentSection({
      ...request,
      payment: {
        status: "paid",
        amount: 50,
        currency: "EUR",
        paidAt: "2027-01-01T12:00:00.000Z",
      },
    });
    ok(hidden.textContent.includes("requests.payment.badgePaid"), "paid state missing");
    ok(hidden.textContent.includes("EUR 50.00"), "paid amount missing");
    ok(
      !walk(hidden).some((n) => String(n.className).includes("request-payment-button")),
      "a paid request must not offer Take payment"
    );
  });

  await check("hidden prices hide the prepayment section entirely", () => {
    const h = makeHarness();
    h.setPricesVisible(false);
    eq(h.ctx.requestPaymentSection(request), null);
    eq(h.ctx.requestCanPrepay({ ...request, status: "approved" }), false);
    eq(h.ctx.requestCanPrepay({ ...request, type: "annulment" }), false);
  });

  await check("remote: create link auto-copies it and returns to the dashboard without a link modal", async () => {
    const h = makeHarness();
    const section = h.ctx.requestPaymentSection(request);
    const button = walk(section).find((n) =>
      String(n.className).includes("request-payment-button")
    );
    button.click();
    let options = walk(h.document.body).filter(
      (n) => n.className === "history-pay-option"
    );
    eq(options.length, 2, "two payment options");

    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31/checkout" && opts && opts.method === "POST") {
        return {
          id: "cs_request_1",
          url: "https://checkout.stripe.com/c/pay/cs_request_1",
          channel: "remote",
          linkId: 7,
          totalAmount: 50,
          creditAmount: 48,
          currency: "EUR",
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        };
      }
      return {};
    });
    options[1].click();
    await settleMany();

    const post = h.calls.api.find((c) => c.opts && c.opts.method === "POST");
    ok(post, "no checkout POST");
    eq(post.p, "/client/requests/31/checkout");
    eq(JSON.parse(post.opts.body).channel, "remote");
    eq(h.calls.copied[0], "https://checkout.stripe.com/c/pay/cs_request_1");
    eq(h.document.body.children.length, 0, "dialog not removed");
    eq(h.calls.goBack, 1, "the broker was not returned to the dashboard");
    eq(h.calls.lastFlash && h.calls.lastFlash.key, "history.payLinkCopied");
    ok(
      h.calls.toasts.some((t) => t.msg === "history.payLinkCopied"),
      "no copied toast"
    );
    ok(
      !walk(h.document.body).some((n) =>
        String(n.className).includes("history-pay-link-box")
      ),
      "the link modal must not be shown after an automatic copy"
    );
    eq(h.calls.intervals.filter(Boolean).length, 0, "no poll should be needed");
  });

  await check("walk-in: opens the same request checkout in the browser and follows it", async () => {
    const h = makeHarness();
    h.ctx.promptRequestPayment(request);
    const options = walk(h.document.body).filter(
      (n) => n.className === "history-pay-option"
    );
    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31/checkout" && opts && opts.method === "POST") {
        return {
          id: "cs_request_2",
          url: "https://checkout.stripe.com/c/pay/cs_request_2",
          channel: "walk_in",
          linkId: 8,
          totalAmount: 50,
          creditAmount: 48,
          currency: "EUR",
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
        };
      }
      return {};
    });
    options[0].click();
    await settleMany();
    const post = h.calls.api.find((c) => c.opts && c.opts.method === "POST");
    eq(post.p, "/client/requests/31/checkout");
    eq(JSON.parse(post.opts.body).channel, "walk_in");
    eq(h.calls.opened[0], "https://checkout.stripe.com/c/pay/cs_request_2");
    ok(
      walk(h.document.body).some((n) =>
        n.textContent.includes("history.payOpened")
      ),
      "no opened message"
    );
    eq(h.calls.intervals.filter(Boolean).length, 1, "walk-in is not followed");
  });

  await check("a NEW request has its own Send & take payment entry that opens the dialog", () => {
    ok(
      REQUEST_PAGE.includes("allowTakePayment:"),
      "the form is not told it may offer card payment"
    );
    ok(
      REQUEST_PAGE.includes("allowTakePayment:\n        state.mode === \"new\"") ||
        /allowTakePayment:\s*state\.mode === "new"/.test(REQUEST_PAGE),
      "the card-payment entry is not limited to a new request"
    );
    ok(REQUEST_PAGE.includes("requests.form.sendPay"), "no Send & take payment button");
    ok(REQUEST_PAGE.includes("requests.form.payHint"), "no hint pointing at the button");
    ok(
      REQUEST_PAGE.includes("event.submitter === payButton"),
      "the ordinary Send request cannot be told apart from Send & take payment"
    );
    ok(
      REQUEST_PAGE.includes("result.takePayment = true"),
      "the form result does not say the payment path was chosen"
    );
    ok(
      REQUEST_PAGE.includes("payload.paymentRequired = true"),
      "the server is not told to hold the request from the office until paid"
    );
    ok(
      REQUEST_PAGE.includes("payload.draft = true"),
      "Send & take payment does not start as a hidden draft"
    );
    ok(
      /request: data && data\.request \? data\.request : null/.test(REQUEST_PAGE),
      "createRequest does not return the saved request"
    );
    ok(
      REQUEST_PAGE.includes("promptRequestPayment(state.request)"),
      "the payment dialog is not opened after the save"
    );
    ok(
      /if \(result\.takePayment && result\.request && result\.request\.id\)/.test(
        REQUEST_PAGE
      ),
      "the handleFormDone branch is missing"
    );
    const COMMON = fs.readFileSync(
      path.join(ROOT, "renderer", "common.js"),
      "utf8"
    );
    eq(
      COMMON.split('"requests.form.sendPay":').length - 1,
      3,
      "Send & take payment must exist in en, bg and tr"
    );
    eq(
      COMMON.split('"requests.form.payHint":').length - 1,
      3,
      "the payment hint must exist in en, bg and tr"
    );
  });

  await check("closing a draft before choosing a payment method deletes it: nothing is sent", async () => {
    const h = makeHarness();
    const draftRequest = { ...request, draft: true };
    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31" && (!opts || !opts.method)) {
        return { request: draftRequest };
      }
      if (p === "/client/requests/31" && opts && opts.method === "DELETE") {
        return { removed: true };
      }
      return {};
    });
    h.ctx.promptRequestPayment(draftRequest);
    const closeBtn = walk(h.document.body).find(
      (n) => n.tagName === "BUTTON" && n.textContent === "history.payClose"
    );
    closeBtn.click();
    await settleMany(16);
    eq(h.calls.goBack, 1, "the broker is returned to the board after the abandoned draft");
    eq(
      h.calls.lastFlash && h.calls.lastFlash.key,
      "requests.payment.abandoned",
      "no 'not sent' message"
    );
    ok(
      h.calls.api.some(
        (c) => c.p === "/client/requests/31" && c.opts && c.opts.method === "DELETE"
      ),
      "the draft request was not deleted"
    );
    ok(
      !h.calls.api.some((c) => String(c.p).includes("checkout")),
      "a payment was started although no method was chosen"
    );
  });

  await check("closing an unpaid walk-in draft cancels its link and deletes the draft", async () => {
    const h = makeHarness();
    const draftRequest = { ...request, draft: true };
    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31/checkout" && opts && opts.method === "POST") {
        return {
          id: "cs_draft_walkin",
          url: "https://checkout.stripe.com/c/pay/cs_draft_walkin",
          channel: "walk_in",
          linkId: 8,
          totalAmount: 50,
          creditAmount: 48,
          currency: "EUR",
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
          draft: true,
        };
      }
      if (p === "/client/requests/31" && (!opts || !opts.method)) {
        return {
          request: {
            ...draftRequest,
            payment: { status: "open", amount: 50, currency: "EUR" },
          },
        };
      }
      if (p === "/client/payment-links/8/cancel") {
        return { ok: true, status: "cancelled" };
      }
      if (p === "/client/requests/31" && opts && opts.method === "DELETE") {
        return { removed: true };
      }
      return {};
    });
    h.ctx.promptRequestPayment(draftRequest);
    const options = walk(h.document.body).filter(
      (n) => n.className === "history-pay-option"
    );
    options[0].click();
    await settleMany();
    eq(h.calls.opened[0], "https://checkout.stripe.com/c/pay/cs_draft_walkin");
    const closeBtn = walk(h.document.body).find(
      (n) => n.tagName === "BUTTON" && n.textContent === "history.payClose"
    );
    closeBtn.click();
    await settleMany(24);
    ok(
      h.calls.api.some((c) => c.p === "/client/payment-links/8/cancel"),
      "the abandoned walk-in Stripe session was not expired"
    );
    ok(
      h.calls.api.some(
        (c) => c.p === "/client/requests/31" && c.opts && c.opts.method === "DELETE"
      ),
      "the walk-in draft was not deleted"
    );
    eq(h.calls.goBack, 1);
  });

  await check("a remote draft is published by link creation, auto-copied, and returned to the dashboard", async () => {
    const h = makeHarness();
    const draftRequest = { ...request, draft: true };
    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31/checkout" && opts && opts.method === "POST") {
        return {
          id: "cs_draft_remote",
          url: "https://checkout.stripe.com/c/pay/cs_draft_remote",
          channel: "remote",
          linkId: 9,
          totalAmount: 50,
          creditAmount: 48,
          currency: "EUR",
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
          draft: false,
        };
      }
      return {};
    });
    h.ctx.promptRequestPayment(draftRequest);
    const options = walk(h.document.body).filter(
      (n) => n.className === "history-pay-option"
    );
    options[1].click();
    await settleMany(12);
    eq(h.calls.copied[0], "https://checkout.stripe.com/c/pay/cs_draft_remote");
    eq(h.document.body.children.length, 0, "the link modal should be closed");
    eq(h.calls.goBack, 1, "the broker was not returned to the dashboard");
    eq(h.calls.lastFlash && h.calls.lastFlash.key, "history.payLinkCopied");
    ok(
      !h.calls.api.some((c) => c.opts && c.opts.method === "DELETE"),
      "a request created by a successful link was deleted"
    );
  });

  await check("a walk-in draft is published by the paid poll, not by closing", async () => {
    const h = makeHarness();
    const draftRequest = { ...request, draft: true };
    h.setApi(async (p, opts) => {
      if (p === "/client/requests/31/checkout" && opts && opts.method === "POST") {
        return {
          id: "cs_draft_paid",
          url: "https://checkout.stripe.com/c/pay/cs_draft_paid",
          channel: "walk_in",
          linkId: 10,
          totalAmount: 50,
          creditAmount: 48,
          currency: "EUR",
          expiresAt: new Date(Date.now() + 3600e3).toISOString(),
          draft: true,
        };
      }
      if (p === "/client/requests/31" && (!opts || !opts.method)) {
        return {
          request: {
            ...draftRequest,
            draft: false,
            payment: {
              status: "paid",
              amount: 50,
              currency: "EUR",
              paidAt: "2027-01-01T12:00:00.000Z",
            },
          },
        };
      }
      return {};
    });
    h.ctx.promptRequestPayment(draftRequest);
    const options = walk(h.document.body).filter(
      (n) => n.className === "history-pay-option"
    );
    options[0].click();
    await settleMany();
    const pollFns = h.calls.intervals.filter(Boolean);
    await pollFns[0]();
    await settleMany(4);
    ok(
      h.calls.toasts.some((t) => t.msg === "history.payLinkPaid"),
      "the paid state was not reached"
    );
    const closeBtn = walk(h.document.body).find(
      (n) => n.tagName === "BUTTON" && n.textContent === "history.payClose"
    );
    closeBtn.click();
    await settleMany(12);
    ok(
      !h.calls.api.some((c) => c.opts && c.opts.method === "DELETE"),
      "the paid walk-in request was deleted on close"
    );
    eq(h.calls.goBack, 0);
  });

  await check("the link field uses a visible pointer and an always-visible click-to-copy hint in both dialogs", () => {
    for (const rel of [
      ["renderer", "RequestPage", "RequestPage.css"],
      ["renderer", "HistoryPage", "HistoryPage.css"],
    ]) {
      const css = fs.readFileSync(path.join(ROOT, ...rel), "utf8");
      ok(
        /\.history-pay-link-url\s*\{[^}]*cursor:\s*pointer/s.test(css),
        `${rel.join("/")} does not show the visible hand pointer`
      );
      ok(
        /\.history-pay-link-url::after\s*\{[^}]*content:\s*attr\(data-copy-hint\)/s.test(css),
        `${rel.join("/")} has no visible click-to-copy hint`
      );
      ok(
        /\.history-pay-link-url\s*\{[^}]*user-select:\s*none/s.test(css),
        `${rel.join("/")} still lets the browser show the text I-beam over the link`
      );
      ok(
        /\.history-pay-link-url:hover,\s*\.history-pay-link-url:focus-visible\s*\{/.test(css),
        `${rel.join("/")} has no hover/focus cue on the link`
      );
    }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
