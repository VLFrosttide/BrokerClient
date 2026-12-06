"use strict";

// Node test for the auto-update banner (renderUpdateBanner and friends in
// renderer/common.js).
//
// common.js is loaded in a vm with a tiny fake DOM and a fake preload bridge, so
// the code under test is the code that ships: the states the main process
// broadcasts, the text and the progress line they produce, the two buttons of
// the finished state, and the "Restart now" / "Later" round trips.
//
// Run with:  node test/client/updateBanner.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "renderer", "common.js"), "utf8");

let passed = 0;
let failed = 0;
function report(name, err) {
  if (err) {
    failed++;
    console.log("  FAIL  " + name);
    console.log("        " + ((err && err.message) || err));
  } else {
    passed++;
    console.log("  PASS  " + name);
  }
}
function check(name, fn) {
  try {
    fn();
    report(name);
  } catch (err) {
    report(name, err);
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    report(name);
  } catch (err) {
    report(name, err);
  }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || "value"}: expected ${b}, got ${a}`);
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

// ---------------------------------------------------------------------------
// Tiny fake DOM: only what common.js touches (element creation, a class list, a
// body, .class selectors and click listeners).
// ---------------------------------------------------------------------------
class FakeClassList {
  constructor() {
    this.set = new Set();
  }
  add(name) {
    this.set.add(name);
  }
  remove(name) {
    this.set.delete(name);
  }
  contains(name) {
    return this.set.has(name);
  }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name);
    else this.set.delete(name);
    return on;
  }
}

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this.attributes = {};
    this.classList = new FakeClassList();
    this.style = {};
    this.listeners = {};
    this.textContent = "";
    this.title = "";
    this.disabled = false;
    this.dataset = {};
    this.parentNode = null;
  }
  get className() {
    return [...this.classList.set].join(" ");
  }
  set className(value) {
    this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean));
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "class") this.className = value;
  }
  getAttribute(name) {
    return this.attributes[name];
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((node) => node !== child);
    child.parentNode = null;
  }
  replaceChildren(...nodes) {
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn);
  }
  querySelector(selector) {
    if (!selector.startsWith(".")) {
      throw new Error(
        "the fake DOM only understands .class selectors: " + selector
      );
    }
    const wanted = selector.slice(1);
    const walk = (node) => {
      for (const child of node.children) {
        if (child.classList.contains(wanted)) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }
  focus() {
    this.focused = true;
  }
  click() {
    for (const fn of this.listeners.click || []) fn({ type: "click" });
  }
}

function makeDocument() {
  const documentElement = new FakeNode("html");
  const body = new FakeNode("body");
  documentElement.appendChild(body);
  return {
    readyState: "complete",
    documentElement,
    body,
    activeElement: null,
    createElement: (tag) => new FakeNode(tag),
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}


// ---------------------------------------------------------------------------
// Fake preload bridge: records what the page asked the main process to do.
// ---------------------------------------------------------------------------
const calls = [];
const listeners = [];
let installResult = { ok: true };
const bridge = {
  UpdateGetState: () => Promise.resolve({ phase: "idle" }),
  OnUpdateState: (callback) => {
    listeners.push(callback);
    return () => {};
  },
  UpdateInstall: () => {
    calls.push("install");
    return Promise.resolve(installResult);
  },
  UpdateDismiss: () => {
    calls.push("dismiss");
    return Promise.resolve({ ok: true });
  },
};

const doc = makeDocument();
const vmContext = {
  console,
  document: doc,
  localStorage: { getItem: () => null, setItem: () => {} },
  setTimeout: () => 0, // the toast's timers must not keep the test alive
  clearTimeout: () => {},
  window: { bridge, addEventListener: () => {}, removeEventListener: () => {} },
};

// The `let` bindings of a script are not properties of its global object, so the
// banner node and its state are read through getters.
const SRC =
  SOURCE +
  "\nthis.__update = {" +
  "\n  get node() { return updateBannerNode; }," +
  "\n  get state() { return updateBannerState; }," +
  "\n  applyUpdateBannerState, renderUpdateBanner, refreshUpdateBanner," +
  "\n  updateBannerPercent, updateBannerVersion, setLang," +
  "\n  appConfirm, hasUnsavedWork, registerUnsavedWork," +
  "\n};";

vm.createContext(vmContext);
vm.runInContext(SRC, vmContext, { filename: "renderer/common.js" });
const api = vmContext.__update;

// The page starts in Bulgarian (the client's default); the assertions below are
// written against the English strings so they read like the UI.
api.setLang("en");

const flush = () => new Promise((resolve) => setImmediate(resolve));
const banner = () => api.node;
const part = (selector) => banner() && banner().querySelector("." + selector);
const broadcast = (state) => listeners.forEach((fn) => fn(state));

// The confirmation dialog appConfirm builds (see the "Restart now" checks).
const confirmQuestion = () => doc.body.querySelector(".confirm-backdrop");
const questionButtons = () => {
  const actions = doc.body.querySelector(".confirm-actions");
  return actions ? actions.children : [];
};
const questionMessage = () => doc.body.querySelector(".confirm-message");
const answerConfirm = (yes) => questionButtons()[yes ? 1 : 0].click();


check("a broken unsaved-work check never blocks the question", () => {
  const unregister = api.registerUnsavedWork(() => {
    throw new Error("boom");
  });
  eq(api.hasUnsavedWork(), false, "not counted as work");
  unregister();
});

check("the request page reports the form it is holding", () => {
  const page = fs.readFileSync(
    path.join(ROOT, "renderer", "RequestPage", "RequestPage.js"),
    "utf8"
  );
  ok(
    page.includes("registerUnsavedWork("),
    "the page registers its check with the banner"
  );
  ok(page.includes("isDirty"), "the check follows what the broker changed");
  ok(
    page.includes("leaveConfirm"),
    "and leaving the page asks before throwing the typing away"
  );
  // The board has no form any more: it must not claim unsaved work.
  const board = fs.readFileSync(
    path.join(ROOT, "renderer", "RequestsPage", "RequestsPage.js"),
    "utf8"
  );
  ok(
    !board.includes("registerUnsavedWork("),
    "the board no longer holds a draft"
  );
});

async function main() {
  // initUpdateBanner() asked the main process for the current state on load.
  await flush();

  check("the strip exists but keeps out of the way while nothing downloads", () => {
    ok(banner(), "a banner node was built");
    eq(banner().classList.contains("hidden"), true, "hidden");
    eq(
      doc.documentElement.classList.contains("update-banner-open"),
      false,
      "no space reserved"
    );
  });

  check("a download shows the release and how far it has come", () => {
    broadcast({ phase: "downloading", version: "2.0.0", percent: 37.6 });
    eq(banner().classList.contains("hidden"), false, "visible");
    eq(
      doc.documentElement.classList.contains("update-banner-open"),
      true,
      "space reserved"
    );
    eq(
      part("update-banner-text").textContent,
      "Downloading update 2.0.0… 38%",
      "text"
    );
    eq(part("update-banner-fill").style.width, "38%", "progress line");
    eq(part("update-banner-icon").textContent, "↓", "download icon");
    eq(banner().classList.contains("downloading"), true, "downloading look");
  });

  check("a size nobody measured sweeps instead of showing a percentage", () => {
    broadcast({ phase: "downloading", version: "2.0.0", percent: null });
    eq(
      part("update-banner-text").textContent,
      "Downloading update 2.0.0…",
      "text"
    );
    eq(part("update-banner-fill").style.width, "", "no width");
    eq(banner().classList.contains("indeterminate"), true, "sweeping line");
  });

  check("a release without a version never prints a placeholder", () => {
    broadcast({ phase: "downloading", version: "", percent: null });
    eq(
      part("update-banner-text").textContent,
      "Downloading update a new version…",
      "text"
    );
  });

  check("percentages are rounded and clamped to 0-100", () => {
    eq(api.updateBannerPercent({ percent: 37.6 }), 38, "rounded");
    eq(api.updateBannerPercent({ percent: "42.2" }), 42, "a string is read");
    eq(api.updateBannerPercent({ percent: -5 }), 0, "below zero");
    eq(api.updateBannerPercent({ percent: 140 }), 100, "above a hundred");
    eq(api.updateBannerPercent({ percent: null }), null, "unknown");
    eq(api.updateBannerPercent(null), null, "no state at all");
  });

  check("a finished download offers Restart now and Later", () => {
    broadcast({ phase: "ready", version: "2.0.0", percent: 100 });
    eq(banner().classList.contains("ready"), true, "green strip");
    eq(part("update-banner-icon").textContent, "✔", "ready icon");
    eq(
      part("update-banner-text").textContent,
      "Update 2.0.0 is ready to install",
      "text"
    );
    eq(
      banner().title,
      "Restart to apply it now, or it will be installed when the app is closed.",
      "tooltip"
    );
    eq(
      part("update-banner-actions").children.map((node) => node.textContent),
      ["Restart now", "Later"],
      "buttons"
    );
  });

  await checkAsync(
    "Restart now asks first, and cancelling changes nothing",
    async () => {
      calls.length = 0;
      installResult = { ok: true };
      part("update-btn-primary").click();
      await flush();
      ok(confirmQuestion(), "a question was asked");
      eq(calls, [], "nothing is installed while the question is open");
      answerConfirm(false);
      await flush();
      eq(calls, [], "cancelling installs nothing");
      eq(confirmQuestion(), null, "the question is gone");
      eq(
        part("update-btn-primary").disabled,
        false,
        "the button is usable again"
      );
    }
  );

  await checkAsync("a confirmed restart installs the release", async () => {
    calls.length = 0;
    part("update-btn-primary").click();
    await flush();
    eq(
      questionButtons().map((node) => node.textContent),
      ["Cancel", "Restart now"],
      "the question's buttons"
    );
    ok(
      questionMessage().textContent.includes("2.0.0"),
      "the release being installed is named"
    );
    answerConfirm(true);
    await flush();
    eq(calls, ["install"], "asked to install");
    eq(part("update-btn-primary").disabled, true, "the button waits");
    eq(part("update-btn-primary").textContent, "Restarting…", "label");
  });

  await checkAsync(
    "a request being written turns the question into a warning",
    async () => {
      broadcast({ phase: "idle" });
      broadcast({ phase: "ready", version: "2.5.0", percent: 100 });
      const unregister = api.registerUnsavedWork(() => true);
      eq(api.hasUnsavedWork(), true, "the draft is seen");
      calls.length = 0;
      part("update-btn-primary").click();
      await flush();
      eq(
        questionButtons().map((node) => node.textContent),
        ["Cancel", "Restart and lose it"],
        "the confirm button warns"
      );
      ok(
        questionMessage().textContent.includes("has not been sent"),
        "the unsent request is named"
      );
      ok(
        doc.body.querySelector(".confirm-icon").classList.contains("danger"),
        "the warning is marked as dangerous"
      );
      answerConfirm(false);
      await flush();
      eq(calls, [], "cancelling keeps the draft and the old version");
      eq(
        part("update-btn-primary").disabled,
        false,
        "the banner stays usable"
      );
      unregister();
      eq(api.hasUnsavedWork(), false, "the check is gone again");
    }
  );

  await checkAsync("Later hands the decision back to the main process", async () => {
    broadcast({ phase: "idle" });
    broadcast({ phase: "ready", version: "2.1.0", percent: 100 });
    calls.length = 0;
    part("update-btn-later").click();
    await flush();
    eq(calls, ["dismiss"], "asked to dismiss");
  });

  check("the strip goes away when the main process dismisses it", () => {
    broadcast({ phase: "idle" });
    eq(banner().classList.contains("hidden"), true, "hidden");
    eq(
      doc.documentElement.classList.contains("update-banner-open"),
      false,
      "space released"
    );
  });

  check("a language switch re-labels the text and the buttons", () => {
    broadcast({ phase: "ready", version: "3.0.0", percent: 100 });
    eq(
      part("update-banner-actions").children.map((node) => node.textContent),
      ["Restart now", "Later"],
      "English"
    );
    api.setLang("bg");
    eq(
      part("update-banner-text").textContent,
      "Актуализация 3.0.0 е готова за инсталиране",
      "Bulgarian text"
    );
    eq(
      part("update-banner-actions").children.map((node) => node.textContent),
      ["Рестартирай сега", "По-късно"],
      "Bulgarian buttons"
    );
    api.setLang("en");
  });

  await checkAsync(
    "a refused restart is reported and the buttons come back",
    async () => {
      broadcast({ phase: "idle" });
      broadcast({ phase: "ready", version: "4.0.0", percent: 100 });
      installResult = { ok: false, error: "demo" };
      part("update-btn-primary").click();
      await flush();
      answerConfirm(true);
      await flush();
      const restart = part("update-btn-primary");
      eq(restart.disabled, false, "the button is usable again");
      eq(restart.textContent, "Restart now", "label restored");
      const host = doc.body.children.find(
        (node) => node.attributes.id === "ToastHost"
      );
      ok(host, "a toast was shown");
      eq(
        host.children[0].textContent,
        "Could not restart — close and open the app manually to apply the update.",
        "toast text"
      );
    }
  );

  check("a page never ends up with two banners", () => {
    const boxes = doc.body.children.filter(
      (node) => node.attributes.id === "UpdateBanner"
    );
    eq(boxes.length, 1, "one banner");
  });
}

main()
  .catch((err) => {
    failed++;
    console.log("  FAIL  the test itself");
    console.log("        " + ((err && err.message) || err));
  })
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  });

