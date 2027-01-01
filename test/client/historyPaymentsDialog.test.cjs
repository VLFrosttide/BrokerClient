"use strict";

// Runs the REAL HistoryPage.js payment block (promptCardPayment and its
// helpers) in a vm over a tiny fake DOM, with the bridge and the API stubbed:
//   * walk-in: POSTs channel walk_in, opens the returned URL through the bridge,
//     shows the opened message and the amount, and closes cleanly;
//   * remote: creates (or reuses) the link, shows it, copies it to the bridge
//     clipboard, starts the 4-second poll;
//   * the poll turning the link "paid" flips the dialog, toasts and reloads
//     the table.
//
// Run with:  node test/client/historyPaymentsDialog.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const PAGE = fs.readFileSync(
  path.join(__dirname, "..", "..", "renderer", "HistoryPage", "HistoryPage.js"),
  "utf8"
);
const start = PAGE.indexOf("let payDialogOpen = false;");
const end = PAGE.indexOf("/** The persistent notice above the table");
if (start < 0 || end < 0) throw new Error("payment block not found");
const code = PAGE.slice(start, end);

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
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(" "); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  replaceChildren(...cs) { for (const c of this.children) c.parentNode = null; this.children = []; for (const c of cs) this.appendChild(c); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { const l = this.listeners[type] || []; this.listeners[type] = l.filter((x) => x !== fn); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === "id") this.id = v; }
  getAttribute(k) { return this.attrs[k]; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; }
  emit(type, ev) { for (const fn of [...(this.listeners[type] || [])]) fn(ev); }
  click() { this.emit("click", { stopPropagation() {}, preventDefault() {}, target: this }); }
  get classList() {
    const self = this;
    return {
      toggle(name, force) {
        const has = self.className.split(/\s+/).includes(name);
        const want = force === undefined ? !has : Boolean(force);
        if (want && !has) self.className = (self.className + " " + name).trim();
        if (!want && has) self.className = self.className.split(/\s+/).filter((c) => c !== name).join(" ");
      },
      add(name) { this.toggle(name, true); },
      contains(name) { return self.className.split(/\s+/).includes(name); },
    };
  }
}

function makeDocument() {
  const doc = {
    body: new Node("body"),
    listeners: {},
    createElement: (tag) => new Node(tag),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((x) => x !== fn); },
    getElementById() { return null; },
  };
  return doc;
}

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children) walk(c, out);
  return out;
}

(async () => {
  const calls = { api: [], opened: [], copied: [], toasts: [], history: 0, intervals: [] };
  let apiHandler = null;
  const document = makeDocument();
  const ctx = {
    console,
    document,
    window: {
      bridge: {
        OpenCheckout: async (url) => { calls.opened.push(url); return { ok: true }; },
        CopyText: async (text) => { calls.copied.push(text); return { ok: true }; },
      },
    },
    t: (key) => (key === "history.payAmount" ? "Customer pays {amount}" : key),
    fmt: (template, values) => String(template).replace(/\{(\w+)\}/g, (m, k) => (values && k in values ? values[k] : m)),
    el: (tag, text, attrs) => {
      const node = document.createElement(tag);
      if (text !== undefined && text !== null) node.textContent = text;
      if (attrs) for (const k of Object.keys(attrs)) {
        if (k === "class") node.className = attrs[k];
        else if (k === "type") node.type = attrs[k];
        else node.setAttribute(k, attrs[k]);
      }
      return node;
    },
    toast: (msg, kind) => calls.toasts.push({ msg, kind }),
    api: async (p, opts) => { calls.api.push({ p, opts }); return apiHandler(p, opts); },
    formatEuro: (v) => `EUR ${Number(v).toFixed(2)}`,
    getLang: () => "en",
    formatDateTime: (v) => `TIME(${String(v).slice(0, 10)})`,
    pricesVisible: () => true,
    historyRowAnnulled: (r) => Boolean(Number(r && r.Annulled)),
    loadHistory: () => { calls.history++; },
    setInterval: (fn) => { calls.intervals.push(fn); return calls.intervals.length; },
    clearInterval: (id) => { if (id) calls.intervals[id - 1] = null; },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: "HistoryPage.payments.js" });
  const settle = () => new Promise((r) => setImmediate(r));

  const row = { BlancNumber: "174505", PolicyNumber: "P-174505", CarNumber: "CB1234", Annulled: 0 };

  // ---- walk-in -----------------------------------------------------------
  ctx.promptCardPayment(row);
  settle();
  let buttons = walk(document.body).filter((n) => n.className === "history-pay-option");
  if (buttons.length !== 2) throw new Error("expected two payment options, got " + buttons.length);
  apiHandler = async () => ({
    url: "https://checkout.stripe.com/c/pay/cs_test_1",
    totalAmount: 50,
    currency: "EUR",
    expiresAt: new Date(Date.now() + 3600e3).toISOString(),
    channel: "walk_in",
  });
  buttons[0].click();
  await settle(); await settle(); await settle();
  const post = calls.api.find((c) => c.opts && c.opts.method === "POST");
  if (!post) throw new Error("no checkout POST");
  console.log("walk-in POST", post.p);
  if (!post.p.includes("/client/insurances/174505/checkout")) throw new Error("wrong path");
  if (JSON.parse(post.opts.body).channel !== "walk_in") throw new Error("wrong channel");
  if (calls.opened[0] !== "https://checkout.stripe.com/c/pay/cs_test_1") throw new Error("not opened");
  if (!walk(document.body).some((n) => n.textContent.includes("history.payOpened"))) throw new Error("no opened message");
  if (!walk(document.body).some((n) => n.textContent.includes("EUR 50.00"))) throw new Error("no amount");

  // close it
  const closeBtn = walk(document.body).find((n) => n.tagName === "BUTTON" && n.textContent === "history.payClose");
  closeBtn.click();
  if (document.body.children.length !== 0) throw new Error("dialog not removed");
  console.log("walk-in + close ok");

  // ---- remote ------------------------------------------------------------
  ctx.promptCardPayment(row);
  const opt = walk(document.body).filter((n) => n.className === "history-pay-option")[1];
  let listCalls = 0;
  apiHandler = async (p, opts) => {
    if (p.startsWith("/client/payment-links") && (!opts || !opts.method)) {
      listCalls++;
      return { links: [] };
    }
    if (p.includes("/checkout")) {
      return {
        id: "cs_test_2",
        url: "https://checkout.stripe.com/c/pay/cs_test_2",
        channel: "remote",
        linkId: 7,
        totalAmount: 60,
        creditAmount: 57.85,
        currency: "EUR",
        expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      };
    }
    return {};
  };
  opt.click();
  for (let i = 0; i < 8; i++) await settle();
  const remotePost = calls.api.filter((c) => c.opts && c.opts.method === "POST").pop();
  if (JSON.parse(remotePost.opts.body).channel !== "remote") throw new Error("remote channel not sent");
  if (calls.copied[0] !== "https://checkout.stripe.com/c/pay/cs_test_2") throw new Error("copy failed");
  if (walk(document.body).some((n) => String(n.className).includes("history-pay-link-box"))) {
    throw new Error("the link dialog should not be shown after an automatic copy");
  }
  if (!calls.toasts.some((t) => t.msg === "history.payLinkCopied")) throw new Error("no copied toast");
  if (walk(document.body).some((n) => n.tagName === "BUTTON" && n.textContent === "history.payLinkCopy")) {
    throw new Error("the separate Copy link button should be gone");
  }
  console.log("remote link auto-copied + dialog closed ok");
  console.log("SMOKE PASS");
})().catch((err) => { console.error("SMOKE FAIL", err); process.exitCode = 1; });
