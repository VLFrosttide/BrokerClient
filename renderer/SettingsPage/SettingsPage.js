"use strict";

// The Settings tab: what this computer does with the broker's paperwork.
//
// Three things live here, and all are about the MACHINE rather than the account:
//
//   * the printer documents are printed on. The dropdown lists the printers
//     installed on this computer; the choice is kept per computer
//     (src/printerChoice.js) and read by every print, and "System default"
//     follows the Windows default printer.
//   * the print zoom a broker calibrated for a document series (src/printZoom.js).
//     The first print of such a document opens the setup window; the number it
//     saves is used for every later print. Resetting it here makes the next
//     print ask again - which is the one thing a broker needs when a printer is
//     replaced or the zoom went wrong.
//   * the diagnostics file (src/diagnostics.js): the log tail, the printer, the
//     paper and the zoom in one JSON the office can read. It is collected
//     automatically when something fails; this page also collects one on demand
//     and opens the folder, so a broker never has to find a hidden AppData path.
//
// Every failure is shown: a page that cannot be read gets an error card with a
// Retry button, and a failed reset/collect stays on screen with the reason it
// gave (and a toast), because "nothing happened" is the report this page exists
// to prevent.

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
  // The page could not be read at all.
  error: "",
  // The last action failed: shown above the sections until it is fixed.
  actionError: "",
  types: [],
  zooms: [],
  problem: "",
  printer: "",
  printers: [],
  selectedPrinter: "",
  defaultPrinter: "",
  requestedPrinter: "",
  printerProblem: "",
  paper: null,
  diagnostics: { dir: "", files: [] },
  busy: false,
};

// ---------------------------------------------------------------------------
// Header, navigation, language
// ---------------------------------------------------------------------------

function renderHeader() {
  document.title = `${t("settings.title")} - Broker`;
  HeaderSub.textContent = username;
  HeaderSub.title = username;

  const langSwitch = buildLangSwitch(() => {
    renderHeader();
    render();
  });
  LangSwitchHost.replaceChildren(langSwitch.node);
}

function renderNav() {
  renderBrokerNav(Nav, "settings");
}

LogoutButton.addEventListener("click", () => logout());

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

// NOT ridge: the preload exposes window.bridge as a non-configurable global,
// and a top-level declaration of that name collides with it in a page.
function printBridge() {
  return window.bridge && typeof window.bridge.PrintSettings === "function"
    ? window.bridge
    : null;
}

async function loadSettings() {
  state.loading = true;
  state.error = "";
  render();

  const api = printBridge();
  if (!api) {
    state.loading = false;
    state.error = t("settings.notAvailable");
    render();
    return;
  }

  try {
    const data = await api.PrintSettings();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || t("serverError"));
    }
    state.types = Array.isArray(data.types) ? data.types : [];
    state.zooms = Array.isArray(data.zooms) ? data.zooms : [];
    state.problem = String(data.problem || "");
    state.printer = String(data.printer || "");
    state.printers = Array.isArray(data.printers) ? data.printers.map(String) : [];
    state.selectedPrinter = String(data.selectedPrinter || "");
    state.defaultPrinter = String(data.defaultPrinter || "");
    state.requestedPrinter = String(data.requestedPrinter || "");
    state.printerProblem = String(data.printerProblem || "");
    state.paper = data.paper || null;
    state.diagnostics = data.diagnostics || { dir: "", files: [] };
  } catch (err) {
    console.error("Failed to read the settings:", err);
    state.error = fmt(t("settings.loadFailed"), {
      reason: (err && err.message) || String(err),
    });
  } finally {
    state.loading = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** One failure, in the page, with the reason it gave. */
function errorNotice(message) {
  const box = el("div", null, { class: "settings-error", role: "alert" });
  box.appendChild(el("span", "⚠", { class: "settings-error-icon", "aria-hidden": "true" }));
  box.appendChild(el("span", message));
  return box;
}

/** A page that could not be read at all: the error and a Retry button. */
function errorCard(message, onRetry) {
  const box = el("div", null, { class: "settings-empty error" });
  box.appendChild(el("p", message));
  const retry = el("button", t("retry"), { class: "secondary small", type: "button" });
  retry.addEventListener("click", onRetry);
  box.appendChild(retry);
  return box;
}

/** title + body, in the app's panel look. */
function section(titleKey, hintKey) {
  const card = el("section", null, { class: "settings-card" });
  card.appendChild(el("h3", t(titleKey), { class: "settings-card-title" }));
  if (hintKey) card.appendChild(el("p", t(hintKey), { class: "settings-card-hint" }));
  const body = el("div", null, { class: "settings-card-body" });
  card.appendChild(body);
  return { card, body };
}

function row(label, value, note, extraClass) {
  const line = el("div", null, { class: "settings-row" });
  line.appendChild(el("span", label, { class: "settings-label" }));
  line.appendChild(
    el("span", value, { class: `settings-value${extraClass ? ` ${extraClass}` : ""}` })
  );
  if (note) line.appendChild(el("span", note, { class: "settings-note" }));
  return line;
}

function mm(points) {
  return Math.round((Number(points) || 0) / (72 / 25.4));
}

/** How the "Windows default" option reads, naming the default when known. */
function printerDefaultLabel() {
  return state.defaultPrinter
    ? fmt(t("settings.printerDefaultNamed"), { printer: state.defaultPrinter })
    : t("settings.printerDefault");
}

/** Whether this build's bridge can change the printer (only read it otherwise). */
function canChoosePrinter() {
  return Boolean(
    window.bridge && typeof window.bridge.PrintPrinterSet === "function"
  );
}

/**
 * The printer row: a dropdown of the installed printers (plus "System
 * default"), and what this computer will actually print on with the paper that
 * goes with it.
 */
function printerRow() {
  const line = el("div", null, { class: "settings-row settings-printer-row" });
  line.appendChild(el("span", t("settings.printer"), { class: "settings-label" }));

  const control = el("div", null, { class: "settings-printer-control" });
  const select = el("select", null, { class: "settings-select", id: "PrinterSelect" });
  select.disabled = state.busy || !state.printers.length || !canChoosePrinter();
  select.appendChild(el("option", printerDefaultLabel(), { value: "" }));
  for (const name of state.printers) {
    const option = el("option", name, { value: name });
    if (name === state.selectedPrinter) option.selected = true;
    select.appendChild(option);
  }
  select.value = state.selectedPrinter || "";
  select.addEventListener("change", () => void choosePrinter(select.value));
  control.appendChild(select);
  line.appendChild(control);

  const notes = [];
  if (!state.printers.length) {
    notes.push(t("settings.printerUnknown"));
  } else if (state.selectedPrinter) {
    notes.push(fmt(t("settings.printerChosenHint"), { printer: state.selectedPrinter }));
  } else if (state.defaultPrinter) {
    notes.push(fmt(t("settings.printerDefaultHint"), { printer: state.defaultPrinter }));
  }
  if (state.printers.length && state.requestedPrinter && !state.selectedPrinter) {
    notes.push(fmt(t("settings.printerMissing"), { printer: state.requestedPrinter }));
  }
  if (state.paper) {
    notes.push(
      fmt(t("settings.paper"), {
        width: mm(state.paper.widthPt),
        height: mm(state.paper.heightPt),
      })
    );
  }
  if (notes.length) line.appendChild(el("span", notes.join(" · "), { class: "settings-note" }));
  return line;
}

function printSection() {
  const { card, body } = section("settings.printTitle", "settings.printHint");

  body.appendChild(printerRow());
  if (state.printerProblem) {
    body.appendChild(
      errorNotice(fmt(t("settings.printerStoreProblem"), { reason: state.printerProblem }))
    );
  }

  const types = state.types.length
    ? state.types
    : [{ key: "BG_02_FI", label: "BG/02/FI" }];
  for (const type of types) {
    const placed = placementOf(type.key);
    const zoom = placed ? Number(placed.zoom) || 0 : 0;
    const moved = Boolean(zoom && (Number(placed.dx) || Number(placed.dy)));
    const note = !zoom
      ? fmt(t("settings.zoomNotSetHint"), { label: type.label })
      : moved
        ? fmt(t("settings.zoomSetHintMoved"), {
            label: type.label,
            x: signedOffset(placed.dx),
            y: signedOffset(placed.dy),
          })
        : fmt(t("settings.zoomSetHint"), { label: type.label });
    const line = row(
      type.label,
      zoom ? `${zoom} %` : t("settings.zoomNotSet"),
      note,
      zoom ? "" : "is-missing"
    );
    // "Reset" only means something when a calibration is actually SAVED on this
    // machine: with none there is nothing to forget, so the button is disabled
    // (and, since it is a .secondary button, styled as disabled in app.css) and
    // it carries no "reset it?" tooltip promising an action that cannot happen.
    const saved = Boolean(placed && Number(placed.zoom) > 0);
    const reset = el("button", t("settings.zoomReset"), {
      class: "secondary small",
      type: "button",
    });
    reset.disabled = !saved || state.busy;
    reset.setAttribute("aria-disabled", reset.disabled ? "true" : "false");
    if (saved) reset.title = fmt(t("settings.zoomResetConfirm"), { label: type.label });
    reset.addEventListener("click", () => {
      if (!saved) return;
      void resetZoom(type);
    });
    const action = el("div", null, { class: "settings-action" });
    action.appendChild(reset);
    line.appendChild(action);
    body.appendChild(line);
  }

  if (state.problem) {
    body.appendChild(
      errorNotice(fmt(t("settings.zoomStoreProblem"), { reason: state.problem }))
    );
  }
  return card;
}

function diagnosticsSection() {
  const { card, body } = section("settings.diagTitle", "settings.diagHint");

  const actions = el("div", null, { class: "settings-buttons" });
  const collect = el("button", t("settings.diagCollect"), {
    class: "primary small",
    type: "button",
  });
  collect.disabled = state.busy;
  collect.addEventListener("click", () => void collectDiagnostics());
  actions.appendChild(collect);

  const reveal = el("button", t("settings.diagOpenFolder"), {
    class: "secondary small",
    type: "button",
  });
  reveal.disabled = state.busy || !state.diagnostics.files.length;
  reveal.addEventListener("click", () => void revealDiagnostics());
  actions.appendChild(reveal);
  body.appendChild(actions);

  const files = Array.isArray(state.diagnostics.files) ? state.diagnostics.files : [];
  if (!files.length) {
    body.appendChild(el("p", t("settings.diagEmpty"), { class: "muted" }));
    return card;
  }

  const list = el("ul", null, { class: "settings-diagnostics" });
  for (const file of files) {
    const item = el("li", null, { class: "settings-diagnostic" });
    item.appendChild(el("span", String(file.name || ""), { class: "settings-diagnostic-name" }));
    const detail = [formatBytes(file.size), formatDateTime(file.at)]
      .filter(Boolean)
      .join(" · ");
    item.appendChild(el("span", detail, { class: "settings-diagnostic-detail" }));
    item.title = file.file || file.name || "";
    list.appendChild(item);
  }
  body.appendChild(list);

  if (state.diagnostics.dir) {
    body.appendChild(
      el("p", state.diagnostics.dir, { class: "settings-path", title: state.diagnostics.dir })
    );
  }
  return card;
}

function requestsSection() {
  const { card, body } = section(
    "settings.requestsTitle",
    "settings.requestsHint"
  );
  const line = el("div", null, { class: "settings-switch-row" });
  const text = el("div", null, { class: "settings-switch-text" });
  text.appendChild(el("span", t("settings.autoPrint"), { class: "settings-label" }));
  text.appendChild(
    el("span", t("settings.autoPrintHint"), { class: "settings-note" })
  );
  line.appendChild(text);

  const input = el("input", null, {
    type: "checkbox",
    id: "AutoPrintSetting",
  });
  input.checked = autoPrintEnabled();
  input.addEventListener("change", () => {
    setAutoPrintEnabled(input.checked);
    toast(
      t(input.checked ? "settings.autoPrintOn" : "settings.autoPrintOff"),
      "success"
    );
    render();
  });
  const toggle = el("label", null, {
    class: "settings-switch",
    for: "AutoPrintSetting",
  });
  toggle.appendChild(input);
  toggle.appendChild(el("span", null, { class: "settings-switch-track" }));
  line.appendChild(toggle);
  body.appendChild(line);
  return card;
}

function render() {
  renderHeader();
  renderNav();
  Content.replaceChildren();

  const head = el("div", null, { class: "page-head" });
  head.appendChild(el("h2", t("settings.title")));
  Content.appendChild(head);

  if (state.error) {
    Content.appendChild(errorCard(state.error, () => void loadSettings()));
    return;
  }
  if (state.loading) {
    Content.appendChild(el("p", t("loading"), { class: "muted" }));
    return;
  }

  if (state.actionError) Content.appendChild(errorNotice(state.actionError));
  Content.appendChild(requestsSection());
  Content.appendChild(printSection());
  Content.appendChild(diagnosticsSection());
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** The calibration stored for one series, or null. */
function placementOf(key) {
  return state.zooms.find((item) => item && item.key === key) || null;
}

/** "+2" / "-1" - the sign matters: it says which way the page was moved. */
function signedOffset(value) {
  const number = Number(value) || 0;
  return `${number > 0 ? "+" : ""}${Math.round(number * 10) / 10}`;
}

/** Remember which printer documents go to ("" = the Windows default). */
async function choosePrinter(name) {
  const api = printBridge();
  const next = String(name == null ? "" : name);
  if (!api || state.busy || typeof api.PrintPrinterSet !== "function") return;
  if (next === (state.selectedPrinter || "")) return;

  const previous = state.selectedPrinter || "";
  state.selectedPrinter = next;
  state.busy = true;
  state.actionError = "";
  render();
  try {
    const result = await api.PrintPrinterSet(next);
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }
    const chosen = String(result.printer || "");
    toast(
      chosen
        ? fmt(t("settings.printerSetDone"), { printer: chosen })
        : t("settings.printerSetDefaultDone"),
      "success"
    );
    state.busy = false;
    await loadSettings();
  } catch (err) {
    console.error("Failed to change the printer:", err);
    state.selectedPrinter = previous;
    state.busy = false;
    state.actionError = fmt(t("settings.printerSetFailed"), {
      reason: (err && err.message) || String(err),
    });
    toast(state.actionError, "error");
    render();
  }
}

async function resetZoom(type) {
  const api = printBridge();
  if (!api || state.busy) return;
  // Belt and braces: even if a click reaches this (a stale row, a programmatic
  // click), nothing is reset when nothing is saved - the row already says
  // "Not set" and there is no number to forget.
  const placed = placementOf(type.key);
  if (!placed || !(Number(placed.zoom) > 0)) return;
  const ok = await appConfirm(
    fmt(t("settings.zoomResetConfirm"), { label: type.label }),
    { danger: true, title: t("settings.zoomReset") }
  );
  if (!ok) return;

  state.busy = true;
  state.actionError = "";
  render();
  try {
    const result = await api.PrintZoomReset(type.key);
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }
    toast(fmt(t("settings.zoomResetDone"), { label: type.label }), "success");
    await loadSettings();
  } catch (err) {
    console.error("Failed to reset the print zoom:", err);
    state.actionError = fmt(t("settings.zoomResetFailed"), {
      reason: (err && err.message) || String(err),
    });
    toast(state.actionError, "error");
  } finally {
    state.busy = false;
    render();
  }
}

async function collectDiagnostics() {
  const api = printBridge();
  if (!api || state.busy) return;
  state.busy = true;
  state.actionError = "";
  render();
  try {
    const result = await api.DiagnosticsCollect();
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }
    toast(fmt(t("settings.diagCollected"), { file: result.file || "" }), "success");
    await loadSettings();
  } catch (err) {
    console.error("Failed to collect the diagnostics:", err);
    state.actionError = fmt(t("settings.diagFailed"), {
      reason: (err && err.message) || String(err),
    });
    toast(state.actionError, "error");
  } finally {
    state.busy = false;
    render();
  }
}

async function revealDiagnostics() {
  const api = printBridge();
  if (!api || typeof api.DiagnosticsReveal !== "function") return;
  try {
    const result = await api.DiagnosticsReveal();
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }
  } catch (err) {
    console.error("Failed to open the diagnostics folder:", err);
    state.actionError = fmt(t("settings.diagFailed"), {
      reason: (err && err.message) || String(err),
    });
    render();
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

void loadSettings();
