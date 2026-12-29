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
  // The scanners this computer has, and which one the Scan button uses. Read in
  // a second, slower call (ScanSettings -> PowerShell): the row is filled in
  // when the answer arrives, like the paper.
  scanners: [],
  selectedScanner: "",
  scannerProblem: "",
  scannerListProblem: "",
  scannersLoaded: false,
  paper: null,
  // The paper is read in a second, slower call (PrintPaper): the page is drawn
  // while it is on its way, blurred under a spinner until the reply arrives.
  paperPrinter: "",
  paperLoading: false,
  diagnostics: { dir: "", files: [] },
  // The broker's own account: the last password-change request (its state only -
  // the password itself never comes back from the server) and whether a
  // password form is being sent.
  account: null,
  accountError: "",
  passwordBusy: false,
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
  state.paperLoading = false;
  state.error = "";
  render();

  const api = printBridge();
  if (!api) {
    state.loading = false;
    state.paperLoading = false;
    state.error = t("settings.notAvailable");
    render();
    return;
  }

  try {
    const data = await api.PrintSettings();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || t("serverError"));
    }
    const previousPaperPrinter = state.paperPrinter;
    const previousPaper = state.paper;
    state.types = Array.isArray(data.types) ? data.types : [];
    state.zooms = Array.isArray(data.zooms) ? data.zooms : [];
    state.problem = String(data.problem || "");
    state.printer = String(data.printer || "");
    state.printers = Array.isArray(data.printers) ? data.printers.map(String) : [];
    state.selectedPrinter = String(data.selectedPrinter || "");
    state.defaultPrinter = String(data.defaultPrinter || "");
    state.requestedPrinter = String(data.requestedPrinter || "");
    state.printerProblem = String(data.printerProblem || "");
    state.diagnostics = data.diagnostics || { dir: "", files: [] };
    // The paper a previous run saved arrives with the settings; when there is
    // none the page asks for it separately and blurs that one row until then.
    // A reload for the same printer keeps the value already on screen.
    const keptPaper =
      previousPaper && previousPaperPrinter === state.printer ? previousPaper : null;
    state.paper = data.paper || keptPaper;
    state.paperPrinter = state.printer;
    state.paperLoading = Boolean(data.paperPending) && !state.paper;
  } catch (err) {
    console.error("Failed to read the settings:", err);
    state.paperLoading = false;
    state.error = fmt(t("settings.loadFailed"), {
      reason: (err && err.message) || String(err),
    });
  } finally {
    state.loading = false;
    render();
    // Draw first, then wait for the slow values: the page is already usable.
    if (!state.error && state.paperLoading) void loadPaper(state.paperPrinter);
    if (!state.error) void loadScanners();
  }
}

/**
 * The scanners on this computer, and which one the Scan button uses
 * (src/main.js -> ScanSettings). Asked separately because listing scanners runs
 * PowerShell: the card is drawn at once and its scanner row fills in when the
 * answer arrives.
 */
async function loadScanners() {
  const api = printBridge();
  if (!api || typeof api.ScanSettings !== "function") {
    state.scannersLoaded = true;
    render();
    return;
  }
  try {
    const data = await api.ScanSettings();
    state.scanners = (data && Array.isArray(data.scanners) ? data.scanners : []).map(
      (scanner) => ({
        id: String((scanner && scanner.id) || ""),
        name: String((scanner && scanner.name) || (scanner && scanner.id) || ""),
      })
    );
    state.selectedScanner = String((data && data.selected) || "");
    state.scannerProblem = String((data && data.problem) || "");
    state.scannerListProblem = String((data && data.listProblem) || "");
  } catch (err) {
    console.error("Failed to read the scanner settings:", err);
    state.scanners = [];
    state.scannerListProblem = (err && err.message) || String(err);
  } finally {
    state.scannersLoaded = true;
    render();
  }
}

/**
 * Read the paper of the printer the page is showing. The main process asks the
 * driver for it (src/paperSize.js), which can take seconds: the row stays
 * blurred under a spinner until the reply arrives and nothing else waits.
 */
async function loadPaper(printer) {
  const api = printBridge();
  const name = String(printer || "");
  if (!api || typeof api.PrintPaper !== "function") {
    state.paperLoading = false;
    render();
    return;
  }
  try {
    const data = await api.PrintPaper(name);
    // A second dropdown change may have asked for another printer meanwhile.
    if (state.paperPrinter !== name) return;
    state.paper = data && data.ok && data.paper ? data.paper : null;
  } catch (err) {
    console.error("Failed to read the printer's paper:", err);
    if (state.paperPrinter === name) state.paper = null;
  } finally {
    if (state.paperPrinter === name) {
      state.paperLoading = false;
      render();
    }
  }
}

/**
 * The account's password-request state (GET /account). The forms are drawn at
 * once; this only fills the line that says whether a request is waiting or was
 * rejected by the office.
 */
async function loadAccount() {
  try {
    const data = await api("/account");
    state.account = data || null;
    state.accountError = "";
  } catch (err) {
    state.accountError = (err && err.message) || String(err);
  }
  render();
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

/**
 * A block whose data has not arrived yet: its real rows are drawn underneath,
 * blurred and inert, with a spinner and "Loading…" laid over them. A ready block
 * is returned untouched, so anything that IS ready never waits for this.
 */
function withPending(node, pending) {
  if (!pending) return node;
  const wrap = el("div", null, { class: "settings-pending-wrap", "aria-busy": "true" });
  const blurred = el("div", null, { class: "settings-pending" });
  blurred.setAttribute("inert", "");
  blurred.setAttribute("aria-hidden", "true");
  blurred.appendChild(node);
  wrap.appendChild(blurred);
  const overlay = el("div", null, {
    class: "settings-loading",
    role: "status",
    "aria-live": "polite",
  });
  overlay.appendChild(el("span", null, { class: "settings-spinner", "aria-hidden": "true" }));
  overlay.appendChild(el("span", t("loading")));
  wrap.appendChild(overlay);
  return wrap;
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
  if (!state.loading) {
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
  }
  if (notes.length) line.appendChild(el("span", notes.join(" · "), { class: "settings-note" }));
  return line;
}

/** The paper the printer will use, read from its driver (a slower call). */
function paperRow() {
  const line = el("div", null, { class: "settings-row settings-paper-row" });
  line.appendChild(el("span", t("settings.paperLabel"), { class: "settings-label" }));
  const paper = state.paper;
  const value = paper
    ? fmt(t("settings.paper"), {
        width: mm(paper.widthPt),
        height: mm(paper.heightPt),
      })
    : "…";
  line.appendChild(el("span", value, { class: "settings-value" }));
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
  // The paper is the slow value (the driver is asked in PowerShell): when the
  // settings have arrived and it is still on its way, this one row is blurred
  // under a spinner while the rest of the card is already usable. While the
  // whole card is loading its own spinner covers it, so no second one is added.
  if (state.loading) {
    body.appendChild(paperRow());
  } else if (state.paperLoading || state.paper) {
    body.appendChild(withPending(paperRow(), state.paperLoading));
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
      state.loading ? "…" : zoom ? `${zoom} %` : t("settings.zoomNotSet"),
      state.loading ? "" : note,
      !state.loading && !zoom ? "is-missing" : ""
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

// ---------------------------------------------------------------------------
// The scanner (the board's Scan button)
// ---------------------------------------------------------------------------

/** Whether this build's bridge can change the scanner (only read it otherwise). */
function canChooseScanner() {
  return Boolean(window.bridge && typeof window.bridge.ScanScannerSet === "function");
}

/**
 * The scanner row: a dropdown of the scanners on this computer (plus
 * "Automatic"), and what that means for the Scan button - which scanner it will
 * ask, or that the saved one is not connected.
 */
function scannerRow() {
  const line = el("div", null, { class: "settings-row settings-scanner-row" });
  line.appendChild(el("span", t("settings.scanner"), { class: "settings-label" }));

  const control = el("div", null, { class: "settings-scanner-control" });
  const select = el("select", null, { class: "settings-select", id: "ScannerSelect" });
  select.disabled =
    state.busy || !state.scannersLoaded || !state.scanners.length || !canChooseScanner();
  select.appendChild(el("option", t("settings.scannerDefault"), { value: "" }));
  for (const scanner of state.scanners) {
    const option = el("option", scanner.name || scanner.id, { value: scanner.id });
    if (scanner.id === state.selectedScanner) option.selected = true;
    select.appendChild(option);
  }
  select.value = state.selectedScanner || "";
  select.addEventListener("change", () => void chooseScanner(select.value));
  control.appendChild(select);
  line.appendChild(control);

  const notes = [];
  if (!state.scannersLoaded) {
    notes.push(t("loading"));
  } else if (!state.scanners.length) {
    notes.push(
      state.scannerListProblem
        ? fmt(t("settings.scannerListProblem"), { reason: state.scannerListProblem })
        : t("settings.scannerNone")
    );
  } else {
    const chosen = state.scanners.find((scanner) => scanner.id === state.selectedScanner);
    if (chosen) {
      notes.push(fmt(t("settings.scannerChosenHint"), { scanner: chosen.name || chosen.id }));
    } else if (state.selectedScanner) {
      notes.push(fmt(t("settings.scannerMissing"), { scanner: state.selectedScanner }));
    }
  }
  if (notes.length) line.appendChild(el("span", notes.join(" · "), { class: "settings-note" }));
  return line;
}

function scannerSection() {
  const { card, body } = section("settings.scanTitle", "settings.scanHint");
  body.appendChild(scannerRow());
  if (state.scannerProblem) {
    body.appendChild(
      errorNotice(fmt(t("settings.scannerStoreProblem"), { reason: state.scannerProblem }))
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

  if (state.loading) {
    body.appendChild(el("p", "…", { class: "muted" }));
    return card;
  }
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

// ---------------------------------------------------------------------------
// Account: the broker's own password
// ---------------------------------------------------------------------------
// Two ways to change it:
//   * self-service - the current password plus the new one; POST /account/password
//     changes it at once (the server signs every OTHER session out).
//   * a request - for when the current password is not at hand: the broker types
//     the new one and the office approves it (POST /account/password-request).
//     The server keeps only the hash; GET /account says whether a request is
//     waiting or was rejected.

function settingsPasswordRow(labelKey, id, autocomplete) {
  const line = el("div", null, { class: "settings-password-row" });
  line.appendChild(
    el("label", t(labelKey), { class: "settings-label", for: id })
  );
  line.appendChild(
    el("input", null, {
      type: "password",
      id,
      autocomplete: autocomplete || "new-password",
    })
  );
  return line;
}

function accountSection() {
  const { card, body } = section("settings.accountTitle", "settings.accountHint");

  const request = state.account && state.account.passwordRequest;
  if (request && request.status === "pending") {
    body.appendChild(
      row(
        t("settings.passwordRequestStatus"),
        t("settings.passwordRequestPending"),
        request.requestedAt ? formatDateTime(request.requestedAt) : ""
      )
    );
  } else if (request && request.status === "rejected") {
    body.appendChild(
      row(
        t("settings.passwordRequestStatus"),
        t("settings.passwordRequestRejected"),
        request.decidedAt ? formatDateTime(request.decidedAt) : ""
      )
    );
  }
  if (state.accountError) {
    body.appendChild(
      errorNotice(
        fmt(t("settings.accountLoadFailed"), { reason: state.accountError })
      )
    );
  }

  // Self-service change: the current password is asked for.
  const changeForm = el("form", null, { class: "settings-password-form" });
  changeForm.appendChild(
    el("h4", t("settings.changePasswordTitle"), {
      class: "settings-password-title",
    })
  );
  changeForm.appendChild(
    settingsPasswordRow(
      "settings.currentPassword",
      "CurrentPassword",
      "current-password"
    )
  );
  changeForm.appendChild(
    settingsPasswordRow("settings.newPassword", "NewPassword")
  );
  changeForm.appendChild(
    settingsPasswordRow("settings.confirmPassword", "ConfirmPassword")
  );
  const changeSubmit = el("button", t("settings.changePasswordSubmit"), {
    class: "primary small",
    type: "submit",
  });
  changeSubmit.disabled = state.passwordBusy;
  changeForm.appendChild(changeSubmit);
  changeForm.addEventListener("submit", (e) => {
    e.preventDefault();
    void changeOwnPassword();
  });
  body.appendChild(changeForm);

  // A request the office approves.
  const requestForm = el("form", null, { class: "settings-password-form" });
  requestForm.appendChild(
    el("h4", t("settings.passwordRequestTitle"), {
      class: "settings-password-title",
    })
  );
  requestForm.appendChild(
    el("p", t("settings.passwordRequestHint"), { class: "settings-card-hint" })
  );
  requestForm.appendChild(
    settingsPasswordRow("settings.newPassword", "RequestNewPassword")
  );
  requestForm.appendChild(
    settingsPasswordRow("settings.confirmPassword", "RequestConfirmPassword")
  );
  const requestSubmit = el("button", t("settings.passwordRequestSubmit"), {
    class: "secondary small",
    type: "submit",
  });
  requestSubmit.disabled =
    state.passwordBusy || Boolean(request && request.status === "pending");
  requestForm.appendChild(requestSubmit);
  requestForm.addEventListener("submit", (e) => {
    e.preventDefault();
    void requestPasswordChange();
  });
  body.appendChild(requestForm);

  return card;
}

async function changeOwnPassword() {
  if (state.passwordBusy) return;
  const cur = document.getElementById("CurrentPassword");
  const next = document.getElementById("NewPassword");
  const confirm = document.getElementById("ConfirmPassword");
  const currentPassword = cur ? cur.value : "";
  const newPassword = next ? next.value : "";
  const again = confirm ? confirm.value : "";
  if (!currentPassword || !newPassword) {
    toast(t("settings.passwordRequired"), "error");
    return;
  }
  if (newPassword.length < 6) {
    toast(fmt(t("settings.passwordTooShort"), { n: 6 }), "error");
    return;
  }
  if (newPassword !== again) {
    toast(t("settings.passwordMismatch"), "error");
    return;
  }
  state.passwordBusy = true;
  state.actionError = "";
  render();
  try {
    await api("/account/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    toast(t("settings.passwordChanged"), "success");
    state.passwordBusy = false;
    render();
  } catch (err) {
    state.passwordBusy = false;
    state.actionError = (err && err.message) || String(err);
    toast(state.actionError, "error");
    render();
  }
}

async function requestPasswordChange() {
  if (state.passwordBusy) return;
  const next = document.getElementById("RequestNewPassword");
  const confirm = document.getElementById("RequestConfirmPassword");
  const newPassword = next ? next.value : "";
  const again = confirm ? confirm.value : "";
  if (!newPassword) {
    toast(t("settings.passwordRequired"), "error");
    return;
  }
  if (newPassword.length < 6) {
    toast(fmt(t("settings.passwordTooShort"), { n: 6 }), "error");
    return;
  }
  if (newPassword !== again) {
    toast(t("settings.passwordMismatch"), "error");
    return;
  }
  state.passwordBusy = true;
  state.actionError = "";
  render();
  try {
    await api("/account/password-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newPassword }),
    });
    toast(t("settings.passwordRequested"), "success");
    await loadAccount();
  } catch (err) {
    state.actionError = (err && err.message) || String(err);
    toast(state.actionError, "error");
  } finally {
    state.passwordBusy = false;
    render();
  }
}

function render() {
  renderHeader();
  renderNav();
  Content.replaceChildren();

  const head = el("div", null, { class: "page-head" });
  head.appendChild(el("h2", t("settings.title")));
  Content.appendChild(head);

  // The account password lives on the server (no bridge needed), so its card is
  // drawn even when the print settings could not be read.
  Content.appendChild(accountSection());

  if (state.error) {
    Content.appendChild(errorCard(state.error, () => void loadSettings()));
    return;
  }

  if (state.actionError) Content.appendChild(errorNotice(state.actionError));
  // The auto-print switch is this computer's own localStorage: always ready.
  Content.appendChild(requestsSection());
  // The printer and the diagnostics list come back quickly (no printer driver is
  // asked for them); until they do, they sit blurred under a spinner. The paper
  // inside the printing card is the slow value and carries its own spinner.
  Content.appendChild(withPending(printSection(), state.loading));
  Content.appendChild(withPending(scannerSection(), state.loading));
  Content.appendChild(withPending(diagnosticsSection(), state.loading));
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

/** Remember which scanner the Scan button uses ("" = the first flatbed one). */
async function chooseScanner(id) {
  const api = printBridge();
  const next = String(id == null ? "" : id);
  if (!api || state.busy || typeof api.ScanScannerSet !== "function") return;
  if (next === (state.selectedScanner || "")) return;

  const previous = state.selectedScanner || "";
  state.selectedScanner = next;
  state.busy = true;
  state.actionError = "";
  render();
  try {
    const result = await api.ScanScannerSet(next);
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }
    const chosen = String(result.scanner || "");
    const found = state.scanners.find((scanner) => scanner.id === chosen);
    toast(
      chosen
        ? fmt(t("settings.scannerSetDone"), { scanner: (found && found.name) || chosen })
        : t("settings.scannerSetDefaultDone"),
      "success"
    );
    state.busy = false;
    await loadSettings();
  } catch (err) {
    console.error("Failed to change the scanner:", err);
    state.selectedScanner = previous;
    state.busy = false;
    state.actionError = fmt(t("settings.scannerSetFailed"), {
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

void loadAccount();
void loadSettings();
