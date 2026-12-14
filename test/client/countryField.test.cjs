"use strict";

// Node test for renderer/countryField.js - the country picker that filters as
// the broker types.
//
// Run with:  node test/client/countryField.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "..", "renderer", "countryField.js"),
  "utf8"
);

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS  " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error((label || "value") + `: expected ${e}, got ${a}`);
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

const OPTIONS = [
  { code: "BG", value: "България", label: "България", aliases: ["Bulgaria"] },
  { code: "GR", value: "Гърция", label: "Гърция", aliases: ["Greece"] },
  { code: "TR", value: "Турция", label: "Türkiye — Турция", aliases: ["Turkey", "Türkiye"] },
];

// ---------------------------------------------------------------------------
// 1) The filter (no DOM)
// ---------------------------------------------------------------------------
const pure = { console };
vm.createContext(pure);
vm.runInContext(SOURCE, pure, { filename: "countryField.js" });

check("typing finds a country by its Bulgarian name", () => {
  eq(pure.countryFieldFilter(OPTIONS, "тур").map((o) => o.code), ["TR"]);
  eq(pure.countryFieldFilter(OPTIONS, "БЪЛГ").map((o) => o.code), ["BG"]);
});

check("typing finds it by the local name, the aliases and the code", () => {
  eq(pure.countryFieldFilter(OPTIONS, "turkey").map((o) => o.code), ["TR"]);
  eq(pure.countryFieldFilter(OPTIONS, "türkiye").map((o) => o.code), ["TR"]);
  eq(pure.countryFieldFilter(OPTIONS, "bulgaria").map((o) => o.code), ["BG"]);
  eq(pure.countryFieldFilter(OPTIONS, "TR").map((o) => o.code), ["TR"]);
});

check("an exact code or name wins over a substring match", () => {
  const withAustria = [
    { code: "AT", value: "Австрия", label: "Austria — Австрия", aliases: [] },
    OPTIONS[2],
  ];
  eq(
    pure.countryFieldFilter(withAustria, "TR").map((o) => o.code),
    ["TR", "AT"],
    "Turkey (code TR) comes before Austria (whose English label contains tr)"
  );
});

check("an empty query keeps every country, and a miss keeps none", () => {
  eq(pure.countryFieldFilter(OPTIONS, "").length, OPTIONS.length);
  eq(pure.countryFieldFilter(OPTIONS, "zzzz").length, 0);
});

// ---------------------------------------------------------------------------
// 2) The field itself, against a small fake DOM
// ---------------------------------------------------------------------------
function fakeDom() {
  class FakeEvent {
    constructor(type, init) {
      this.type = type;
      Object.assign(this, init || {});
      this.bubbles = Boolean(init && init.bubbles);
      this.propagationStopped = false;
      this.defaultPrevented = false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this.propagationStopped = true;
    }
  }

  class Node {
    constructor(tag) {
      this.tagName = String(tag || "div").toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.dataset = {};
      this.style = {};
      this.listeners = {};
      this.className = "";
      this.textContent = "";
      this.value = "";
      this.id = "";
      this.hidden = false;
      this.disabled = false;
      this.type = "";
      const node = this;
      this.classList = {
        add(...names) {
          const set = new Set(String(node.className || "").split(/\s+/).filter(Boolean));
          for (const name of names) set.add(name);
          node.className = Array.from(set).join(" ");
        },
        remove(...names) {
          const drop = new Set(names);
          node.className = String(node.className || "")
            .split(/\s+/)
            .filter((name) => name && !drop.has(name))
            .join(" ");
        },
        contains(name) {
          return String(node.className || "").split(/\s+/).includes(name);
        },
      };
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const at = this.children.indexOf(child);
      if (at !== -1) this.children.splice(at, 1);
      child.parentNode = null;
      return child;
    }
    replaceChildren(...nodes) {
      for (const child of this.children.slice()) this.removeChild(child);
      for (const node of nodes) this.appendChild(node);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === "class") this.className = String(value);
      if (name === "id") this.id = String(value);
    }
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null;
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners[type] || [];
      const at = list.indexOf(fn);
      if (at !== -1) list.splice(at, 1);
    }
    dispatchEvent(event) {
      if (!event.target) event.target = this;
      let node = this;
      while (node) {
        for (const fn of (node.listeners[event.type] || []).slice()) {
          fn.call(node, event);
        }
        if (event.propagationStopped || !event.bubbles) break;
        node = node.parentNode;
      }
      return true;
    }
    contains(node) {
      for (let at = node; at; at = at.parentNode) if (at === this) return true;
      return false;
    }
    closest(selector) {
      const matches = (node) => {
        if (!node || !node.tagName) return false;
        if (selector === ".country-option") {
          return node.classList.contains("country-option");
        }
        return false;
      };
      for (let at = this; at; at = at.parentNode) if (matches(at)) return at;
      return null;
    }
    focus() {
      this.focused = true;
    }
    select() {
      this.selected = true;
    }
    setSelectionRange() {}
    scrollIntoView() {}
    getBoundingClientRect() {
      return { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
    }
    querySelectorAll(selector) {
      const wanted = String(selector).trim();
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (wanted.startsWith(".") && child.classList.contains(wanted.slice(1))) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    get isConnected() {
      let root = this;
      while (root.parentNode) root = root.parentNode;
      return Boolean(root.isFakeDocument);
    }
  }

  const document = new Node("#document");
  document.isFakeDocument = true;
  document.body = new Node("body");
  document.documentElement = new Node("html");
  document.appendChild(document.body);
  document.createElement = (tag) => new Node(tag);
  document.getElementById = (id) => {
    let found = null;
    const walk = (node) => {
      for (const child of node.children) {
        if (child.id === id) {
          found = child;
          return;
        }
        walk(child);
      }
    };
    walk(document);
    return found;
  };
  const window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
  };
  return { document, window, Event: FakeEvent, Node };
}


function makeField() {
  const dom = fakeDom();
  const sandbox = {
    document: dom.document,
    window: dom.window,
    Event: dom.Event,
    console,
    setTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "countryField.js" });
  const field = sandbox.createCountryField({
    id: "New-country",
    options: OPTIONS,
    value: "Турция",
    placeholder: "Choose a country…",
    noMatch: "No match",
    toggleLabel: "Show countries",
  });
  dom.document.body.appendChild(field);
  return { dom, field, input: field.input };
}

check("the field starts on the value it was given", () => {
  const { field, input } = makeField();
  eq(field.value, "Турция");
  eq(input.value, "Türkiye — Турция");
});

check("the open list shows every country, and typing filters it", () => {
  const { dom, field, input } = makeField();
  input.dispatchEvent(new dom.Event("focus"));
  eq(input.getAttribute("aria-expanded"), "true");
  eq(dom.document.querySelectorAll(".country-option").length, OPTIONS.length);

  input.value = "бълг";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  const rows = dom.document.querySelectorAll(".country-option");
  eq(rows.length, 1);
  eq(rows[0].textContent, "България");
  input.dispatchEvent(new dom.Event("keydown", { key: "Enter" }));
  eq(field.value, "България");
  eq(input.value, "България");
  eq(input.getAttribute("aria-expanded"), "false");
});

check("a click on a row selects it", () => {
  const { dom, field, input } = makeField();
  input.dispatchEvent(new dom.Event("focus"));
  input.value = "тур";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  const row = dom.document.querySelectorAll(".country-option")[0];
  row.dispatchEvent(new dom.Event("click", { bubbles: true }));
  eq(field.value, "Турция");
  eq(input.value, "Türkiye — Турция");
});

check("leaving the field settles a single match", () => {
  const { dom, field, input } = makeField();
  input.dispatchEvent(new dom.Event("focus"));
  input.value = "гърц";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  input.dispatchEvent(new dom.Event("blur"));
  eq(field.value, "Гърция");
});

check("a miss reverts, and an empty field clears", () => {
  const { dom, field, input } = makeField();
  input.dispatchEvent(new dom.Event("focus"));
  input.value = "zzz";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  input.dispatchEvent(new dom.Event("blur"));
  eq(field.value, "Турция");
  eq(input.value, "Türkiye — Турция");

  input.dispatchEvent(new dom.Event("focus"));
  input.value = "";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  input.dispatchEvent(new dom.Event("blur"));
  eq(field.value, "");
  eq(input.value, "");
});

check("the keyboard walks the filtered list", () => {
  const { dom, field, input } = makeField();
  input.dispatchEvent(new dom.Event("focus"));
  // The selected country (Турция) is the last of the three; ArrowDown wraps to
  // the first, a second one lands on Гърция.
  input.dispatchEvent(new dom.Event("keydown", { key: "ArrowDown" }));
  input.dispatchEvent(new dom.Event("keydown", { key: "ArrowDown" }));
  input.dispatchEvent(new dom.Event("keydown", { key: "Enter" }));
  eq(field.value, "Гърция");
});

check("a value can be set and cleared from outside", () => {
  const { field } = makeField();
  field.value = "България";
  eq(field.value, "България");
  eq(field.input.value, "България");
  field.value = "";
  eq(field.value, "");
  eq(field.input.value, "");
});

check("the options can be replaced without rebuilding the field", () => {
  const { dom, field, input } = makeField();
  field.value = "Турция";
  field.setOptions([
    { value: "BMW", label: "BMW" },
    { value: "Audi", label: "Audi" },
  ]);
  eq(field.value, "", "a value the new list does not contain is dropped");
  input.dispatchEvent(new dom.Event("focus"));
  eq(dom.document.querySelectorAll(".country-option").length, 2);
  input.value = "aud";
  input.dispatchEvent(new dom.Event("input", { bubbles: true }));
  const row = dom.document.querySelectorAll(".country-option")[0];
  row.dispatchEvent(new dom.Event("click", { bubbles: true }));
  eq(field.value, "Audi");
  eq(input.value, "Audi");

  field.setOptions(
    [
      { value: "BMW", label: "BMW" },
      { value: "Audi", label: "Audi" },
    ],
    { keepValue: true }
  );
  eq(field.value, "Audi", "keepValue survives a refreshed list");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;

