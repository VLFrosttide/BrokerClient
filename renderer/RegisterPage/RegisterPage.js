"use strict";

// The registration form.
//
// A broker account is not usable the moment it is created: the office approves
// it first (an admin links it to the broker it named). The form therefore says
// so twice - once before submitting and once in the confirmation - because a
// broker who does not expect the wait would think registration failed.
//
// The broker NAME is typed, never picked: the brokers we work with are a business
// secret, so the client has no list of them and the server never confirms
// whether a name exists. The office resolves a name it cannot match.
//
// The rules live in renderer/registration.js (pure, tested); this file only
// draws them.

const AuthCard = document.getElementById("AuthCard");
const RegisterForm = document.getElementById("RegisterForm");
const UsernameInput = document.getElementById("RegUsernameInput");
const PassInput = document.getElementById("RegPassInput");
const ConfirmInput = document.getElementById("RegConfirmInput");
const EmailInput = document.getElementById("RegEmailInput");
const BrokerInput = document.getElementById("RegBrokerInput");
const ShowPricesInput = document.getElementById("RegShowPricesInput");
const SubBrokerInput = document.getElementById("RegSubBrokerInput");
const SubmitButton = document.getElementById("RegSubmitButton");
const SubmitLabel = document.getElementById("RegSubmitLabel");
const Spinner = document.getElementById("RegSpinner");
const BackButton = document.getElementById("BackToLogin");
const SuccessPanel = document.getElementById("RegSuccess");
const SuccessLoginButton = document.getElementById("SuccessLoginButton");
const RegMsg = document.getElementById("RegMsg");
const Progress = document.getElementById("RegProgress");
const ProgressText = document.getElementById("RegProgressText");
const LangSwitchHost = document.getElementById("LangSwitch");
const NetStatus = document.getElementById("NetStatus");
const VisIcon = document.getElementById("RegPassVis");

// The four fields a validation error can point at.
const FIELDS = {
  username: UsernameInput,
  password: PassInput,
  confirm: ConfirmInput,
  email: EmailInput,
  brokerName: BrokerInput,
};

let busy = false;
let lastErrors = []; // the errors of the last submit, re-rendered on a language switch
let slowTimer = null;
let tickTimer = null;
let startedAt = 0;

if (VisIcon) VisIcon.innerHTML = PASSWORD_EYE_ICON_SVG;
const passwordToggle = setupPasswordToggle(VisIcon, PassInput);

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

function setMessage(text, isError) {
  if (!RegMsg) return;
  RegMsg.textContent = text || "";
  RegMsg.className = "msg " + (text ? (isError ? "error" : "success") : "");
}

function clearInvalid() {
  for (const node of Object.values(FIELDS)) {
    if (node) node.classList.remove("is-invalid");
  }
}

/** Outline every field the errors belong to. */
function markInvalid(errors) {
  clearInvalid();
  for (const error of errors) {
    const node = FIELDS[error.key];
    if (node) node.classList.add("is-invalid");
  }
}

/** The text of one validation error, in the current language. */
function errorText(error) {
  return fmt(t(error.messageKey), error.values || {});
}

/** Hide the form-completion line again (a finished or idle form shows none). */
function stopProgress() {
  if (slowTimer) clearTimeout(slowTimer);
  if (tickTimer) clearInterval(tickTimer);
  slowTimer = null;
  tickTimer = null;
  if (Progress) Progress.className = "login-progress";
  if (ProgressText) ProgressText.textContent = "";
}

function startProgress() {
  startedAt = Date.now();
  if (Progress) Progress.className = "login-progress visible pending";
  if (ProgressText) ProgressText.textContent = t("register.sending");
  stopTimersOnly();
  // A server that stays quiet is named as such, so a slow link never looks like
  // a frozen window.
  slowTimer = setTimeout(() => {
    if (!busy) return;
    if (ProgressText) {
      ProgressText.textContent = fmt(t("register.waiting"), {
        seconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      });
    }
  }, 4000);
  tickTimer = setInterval(() => {
    if (!busy) return;
    if (ProgressText && Date.now() - startedAt >= 4000) {
      ProgressText.textContent = fmt(t("register.waiting"), {
        seconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      });
    }
  }, 1000);
}

function stopTimersOnly() {
  if (slowTimer) clearTimeout(slowTimer);
  if (tickTimer) clearInterval(tickTimer);
  slowTimer = null;
  tickTimer = null;
}

function setBusy(value) {
  busy = value;
  document.body.classList.toggle("login-busy", value);
  for (const node of [
    UsernameInput,
    PassInput,
    ConfirmInput,
    EmailInput,
    BrokerInput,
    ShowPricesInput,
    SubBrokerInput,
    BackButton,
    SubmitButton,
  ]) {
    if (node) node.disabled = value;
  }
  if (SubmitLabel) {
    SubmitLabel.textContent = value ? t("register.sending") : t("register.submit");
  }
  if (Spinner) Spinner.classList.remove("is-done");
}


// ---------------------------------------------------------------------------
// The attempt
// ---------------------------------------------------------------------------

/** The form as the rules expect it. */
function currentForm() {
  return {
    username: UsernameInput ? UsernameInput.value : "",
    password: PassInput ? PassInput.value : "",
    confirm: ConfirmInput ? ConfirmInput.value : "",
    email: EmailInput ? EmailInput.value : "",
    brokerName: BrokerInput ? BrokerInput.value : "",
    showPrices: !ShowPricesInput || ShowPricesInput.checked,
    subBroker: Boolean(SubBrokerInput && SubBrokerInput.checked),
    // Registering never asks for an owner tag: only the office grants it (and it
    // can grant it to any account of the broker, at any time).
    mainAccount: false,
  };
}

/** Show the confirmation instead of the form. */
function showSuccess() {
  stopProgress();
  if (Spinner) Spinner.classList.add("is-done");
  document.body.classList.remove("login-busy");
  if (RegisterForm) RegisterForm.classList.add("hidden");
  if (SuccessPanel) SuccessPanel.classList.remove("hidden");
  if (AuthCard) {
    AuthCard.classList.remove("card-error");
    AuthCard.classList.add("card-success");
  }
  if (SuccessLoginButton && typeof SuccessLoginButton.focus === "function") {
    SuccessLoginButton.focus();
  }
}

async function doRegister() {
  if (busy) return;
  const form = currentForm();
  const errors = validateRegistration(form);
  if (errors.length > 0) {
    lastErrors = errors;
    markInvalid(errors);
    setMessage(errorText(errors[0]), true);
    const first = FIELDS[errors[0].key];
    if (first && typeof first.focus === "function") first.focus();
    return;
  }

  lastErrors = [];
  clearInvalid();
  setMessage("", false);
  setBusy(true);
  startProgress();

  try {
    const res = await fetch(`${API_BASE}/userreg`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildRegistrationPayload(form)),
    });
    const data = await res.json().catch(() => null);

    if (!res.ok) {
      stopProgress();
      setBusy(false);
      // The server's own words, translated when they are one of the messages a
      // broker can actually cause (common.js holds the table).
      const text =
        (data && data.error ? translateError(data.error) : "") ||
        t("register.failed");
      setMessage(text, true);
      logEvent("register", `refused: ${(data && data.error) || res.status}`);
      if (PassInput) PassInput.select();
      return;
    }

    logEvent("register", "submitted, waiting for approval");
    showSuccess();
  } catch (err) {
    console.error("Registration failed:", err);
    stopProgress();
    setBusy(false);
    // A lost answer is NOT retried: the account may already exist, and a second
    // attempt would then be refused as a duplicate username. The broker is told
    // to try again - and what a duplicate means if they do.
    setMessage(t("register.networkFailed"), true);
    logEvent("register", `failed: ${(err && err.message) || err}`);
  }
}

// ---------------------------------------------------------------------------
// Navigation, language, reachability
// ---------------------------------------------------------------------------

/** Go to one of this client's own pages (the main process holds the allow-list). */
function goTo(page) {
  if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
    window.bridge.LoadNewPage(page);
    return;
  }
  window.location.href = page;
}

function backToLogin() {
  goTo("renderer/LoginPage/index.html");
}

if (RegisterForm) {
  RegisterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void doRegister();
  });
}
if (BackButton) BackButton.addEventListener("click", backToLogin);
if (SuccessLoginButton) {
  SuccessLoginButton.addEventListener("click", backToLogin);
}

// Typing in a field clears its outline, so the form stops shouting about a field
// the broker has already fixed.
for (const node of Object.values(FIELDS)) {
  if (!node) continue;
  node.addEventListener("input", () => node.classList.remove("is-invalid"));
}

const langSwitch = LangSwitchHost ? buildLangSwitch() : null;
if (langSwitch) {
  LangSwitchHost.appendChild(langSwitch.node);
  langSwitch.node.addEventListener("click", () => {
    // The static labels are translated by common.js; what this page built itself
    // (the error line, the phase line, the eye button's label) is re-applied here.
    if (lastErrors.length > 0) setMessage(errorText(lastErrors[0]), true);
    if (busy && ProgressText) ProgressText.textContent = t("register.sending");
    if (passwordToggle) passwordToggle.sync();
  });
}

try {
  startNetMonitor({
    apiBase: API_BASE,
    statusEl: NetStatus || undefined,
    labels: {
      online: t("net.connected"),
      offline: t("net.offline"),
      checking: t("net.checking"),
      slow: t("net.slow"),
    },
  });
} catch (err) {
  console.error("Failed to start network monitor:", err);
}
