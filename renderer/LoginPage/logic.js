"use strict";

// The broker login.
//
// The form, its feedback and its retry behaviour come from the office client
// (renderer/LoginPage in the Insurance client) unchanged: three attempts with a
// deadline that covers the whole exchange, a phase line that says what is
// happening, a card that turns green or red when the attempt ends, and a
// reachability pill. Two things are different on purpose:
//
//   * there is no BRANCH dropdown - a broker has no branch, and the server
//     treats the branch as optional on /logme;
//   * only a role-3 account linked to a broker may continue, because every
//     broker endpoint is scoped to that link. Anything else is refused here,
//     with a message saying why, instead of landing on an empty dashboard.

const VisIcon = document.getElementById("VisIcon");
const Pass = document.getElementById("PassInput");
const UserName = document.getElementById("UsernameInput");
const DisplayMsg = document.getElementById("DisplayMsg");
const LoginForm = document.getElementById("LoginForm");
const NetStatus = document.getElementById("NetStatus");
const AuthCard = document.getElementById("AuthCard");
const SubmitButton = document.getElementById("SubmitButton");
const SubmitLabel = document.getElementById("SubmitLabel");
const LoginSpinner = document.getElementById("LoginSpinner");
const LoginProgress = document.getElementById("LoginProgress");
const LoginProgressText = document.getElementById("LoginProgressText");
const LangSwitchHost = document.getElementById("LangSwitch");
const RememberInput = document.getElementById("RememberInput");
const RegisterButton = document.getElementById("RegisterButton");

// Handle of the reachability monitor started at the bottom of this file. It is
// read while a login is in flight, so the phase line can say "no connection"
// when the monitor already knows the server is unreachable.
let netMonitor = null;

function setMessage(text, isError) {
  if (!DisplayMsg) return;
  DisplayMsg.textContent = text;
  DisplayMsg.className = "msg " + (isError ? "error" : "success");
  // The diagnosis of the previous failure lives in the tooltip; a new message
  // must not inherit it.
  DisplayMsg.title = "";
  if (!text) DisplayMsg.className = "msg";
}

// Password visibility. The eye button is part of the page markup; its SVG comes
// from common.js (one icon for every password field) and setupPasswordToggle
// keeps aria-pressed, the icon and the label in agreement with the field.
if (VisIcon) VisIcon.innerHTML = PASSWORD_EYE_ICON_SVG;
const passwordToggle = setupPasswordToggle(VisIcon, Pass);

// BG / EN / TR. A language switch re-translates the static labels (including
// the button label), so the phase of an attempt in flight is re-applied
// afterwards, and the eye button's label is translated again (its text follows
// the field's state and is not marked up with data-i18n).
const langSwitch = LangSwitchHost ? buildLangSwitch() : null;
if (langSwitch) {
  LangSwitchHost.appendChild(langSwitch.node);
  langSwitch.node.addEventListener("click", () => {
    if (busy) renderAttempt();
    if (passwordToggle) passwordToggle.sync();
  });
}

// ---------------------------------------------------------------------------
// "Remember login details"
//
// Ticked, the username and password are handed to the main process, which keeps
// them encrypted with Electron's safeStorage (DPAPI on Windows, tied to the
// Windows account) in userData/login.json. The window never stores the password
// itself, so nothing readable is left on the disk and another Windows user of
// the same computer cannot decrypt the record. Clearing the box forgets the
// record at once; the credentials of a FAILED attempt are never stored.
// ---------------------------------------------------------------------------

function bridgeCall(name) {
  const fn = window.bridge && window.bridge[name];
  return typeof fn === "function" ? fn : null;
}

async function restoreRememberedLogin() {
  const load = bridgeCall("LoadRememberedLogin");
  if (!load || !RememberInput) return;
  let saved = null;
  try {
    saved = await load();
  } catch (err) {
    console.error("Could not read the remembered login details:", err);
    return;
  }
  if (!saved || !saved.username) return;
  // An attempt already in flight owns the form: filling it now would push a
  // stored password into a field the broker is no longer typing into.
  if (busy) return;
  UserName.value = saved.username;
  if (saved.password) Pass.value = saved.password;
  RememberInput.checked = true;
  // Ready to log in: put the focus where the broker would click.
  const target = Pass.value ? SubmitButton : Pass;
  if (target && typeof target.focus === "function") target.focus();
}

async function saveRememberedLogin(username, password) {
  const save = bridgeCall("SaveRememberedLogin");
  if (!save) return;
  try {
    const result = await save(username, password);
    if (result && result.ok === false) {
      console.error("The login details could not be remembered:", result);
      logEvent(
        "login",
        `remember failed: ${result.code || result.error || "unknown"}`
      );
    }
  } catch (err) {
    console.error("The login details could not be remembered:", err);
    logEvent("login", `remember failed: ${describeLoginError(err)}`);
  }
}

async function forgetRememberedLogin() {
  const forget = bridgeCall("ForgetRememberedLogin");
  if (!forget) return;
  try {
    await forget();
  } catch (err) {
    console.error("Could not forget the remembered login details:", err);
  }
}

// Ticking the box has nothing to save yet (only a successful login is worth
// keeping); clearing it means "do not keep me", so the record goes immediately
// instead of surviving until the next successful login.
if (RememberInput) {
  RememberInput.addEventListener("change", () => {
    if (!RememberInput.checked) void forgetRememberedLogin();
  });
}

void restoreRememberedLogin();

// Login requests are retried a few times, each with a deadline that covers the
// WHOLE exchange: sending the credentials, receiving the headers AND reading the
// body. Reading the body outside the deadline was a real trap in the office
// client: the headers arrived, the body stalled on a bad link, and the form sat
// frozen with a spinner that never timed out, never retried and never showed an
// error while the server had already accepted the login.
//
// The server rotates the token on every successful /logme, so a retry is only
// safe when the token of the LAST answer is stored. `requestId` travels with
// every attempt of one login so the server can answer a repeated attempt with
// the same session instead of rotating the token again (harmless if ignored).
const LOGIN_TIMEOUT_MS = 30000;
const LOGIN_MAX_ATTEMPTS = 3;
const LOGIN_RETRY_BASE_MS = 1500;

function makeLoginRequestId() {
  const random = Math.floor(Math.random() * 0xffffffff).toString(16);
  return `login-${Date.now().toString(36)}-${random}`;
}

function describeLoginError(err) {
  if (!err) return "unknown error";
  if (err.timedOut) return `no answer within ${Math.round(LOGIN_TIMEOUT_MS / 1000)} s`;
  if (err.name === "AbortError") return "aborted";
  if (err instanceof TypeError) return "network-level failure (fetch rejected)";
  return err.message || String(err);
}

function logLoginAttempt(requestId, attempt, status, durationMs, err) {
  const line =
    `${requestId} attempt ${attempt}/${LOGIN_MAX_ATTEMPTS}: ` +
    (status != null ? `HTTP ${status}` : describeLoginError(err)) +
    `, ${durationMs} ms`;
  console.warn(`[login] ${line}`);
  logEvent("login", line);
}

function loginTimeoutError() {
  const err = new Error(`No answer within ${Math.round(LOGIN_TIMEOUT_MS / 1000)} s`);
  err.timedOut = true;
  return err;
}

// Read the answer as text first: a captive portal, a proxy or the hosting
// firewall answers with HTML, and `res.json()` alone cannot tell that apart from
// a broken reply.
async function readLoginAnswer(res) {
  if (typeof res.text === "function") {
    const raw = await res.text();
    try {
      return { raw, data: JSON.parse(raw) };
    } catch {
      return { raw, data: null };
    }
  }
  try {
    return { raw: "", data: await res.json() };
  } catch {
    return { raw: "", data: null };
  }
}

async function loginFetch(username, password, onProgress) {
  const report = typeof onProgress === "function" ? onProgress : () => {};
  const requestId = makeLoginRequestId();
  let lastError = null;

  for (let attempt = 0; attempt < LOGIN_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      report({
        attempt: attempt + 1,
        total: LOGIN_MAX_ATTEMPTS,
        retrying: true,
        timedOut: !!(lastError && lastError.timedOut),
      });
      await new Promise((r) =>
        setTimeout(r, LOGIN_RETRY_BASE_MS * Math.pow(2, attempt - 1))
      );
      report({ attempt: attempt + 1, total: LOGIN_MAX_ATTEMPTS, retrying: false });
    }

    const controller = new AbortController();
    let timer = null;
    // The deadline is a promise, not just an abort: a fetch that ignores the
    // signal (or a body that never ends) must still end the attempt.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
        reject(loginTimeoutError());
      }, LOGIN_TIMEOUT_MS);
    });
    deadline.catch(() => {});
    const startedAt = Date.now();

    try {
      const res = await Promise.race([
        fetch(`${API_BASE}/logme`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // No branch: this client is not tied to one.
          body: JSON.stringify({ username, password, requestId }),
          signal: controller.signal,
        }),
        deadline,
      ]);
      const answer = await Promise.race([readLoginAnswer(res), deadline]);
      logLoginAttempt(requestId, attempt + 1, res.status, Date.now() - startedAt, null);
      return { res, data: answer.data, raw: answer.raw };
    } catch (err) {
      logLoginAttempt(requestId, attempt + 1, null, Date.now() - startedAt, err);
      // Retry only transient failures: timeouts and network-level errors.
      if (err.timedOut || err.name === "AbortError" || err instanceof TypeError) {
        lastError = err;
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastError || new Error("Login request failed");
}

// An answer that is not ours: a captive portal, a proxy, or the hosting
// firewall. Returns "" when the answer came from the API (JSON).
function describeBlockedAnswer(res, raw) {
  const body = String(raw || "").trim();
  if (!body || body.charAt(0) === "{") return "";
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  return `${t("blockedBeforeServer")} (HTTP ${res.status}${title ? ` - ${title}` : ""})`;
}


// ---------------------------------------------------------------------------
// Login attempt feedback.
//
// A login can take a while - up to three 30 s attempts on a link that answers
// slowly - and without feedback the broker cannot tell a slow server from a
// dead window. While an attempt is in flight the form is frozen, the button
// carries a spinner, the phase line under the form says what is happening (and
// for how long the server has been quiet), and a bar slides along the top edge
// of the card. Every path out of doLogin() ends in a visible terminal state.
// ---------------------------------------------------------------------------

// How long the server may stay silent before the phase line says so explicitly.
const WAITING_HINT_MS = 4000;

let busy = false; // an attempt is in flight
let phaseKey = "login"; // i18n key of the current phase
let phaseSuffix = ""; // e.g. "2/3" for a retry
let phaseStartedAt = 0; // Date.now() when the phase began (drives the seconds)
let waitingTimer = null; // fires the "waiting for the server" escalation
let tickTimer = null; // repaints the seconds while waiting

function elapsedSeconds() {
  return Math.max(0, Math.round((Date.now() - phaseStartedAt) / 1000));
}

// What the phase line should say right now. The reachability monitor adds
// context the request itself cannot: when the server is known to be
// unreachable, "no connection" explains a silent wait better than "signing in".
function attemptText() {
  // Only a confident outage may replace the phase: a single slow or dropped
  // /ping during a login would otherwise turn a request that is actually being
  // served into "No connection — the server is unreachable".
  const netState = netMonitor ? netMonitor.getState() : null;
  const offline = !!(
    netState &&
    netState.status === "offline" &&
    (netState.consecutiveFailures || 0) >= 2
  );
  switch (phaseKey) {
    case "login.signingIn":
    case "login.retrying":
    case "login.retryingSlow":
    case "login.waitingServer": {
      if (offline) return t("login.offline");
      const text = t(phaseKey);
      const extra = [];
      if (phaseSuffix) extra.push(phaseSuffix);
      if (phaseKey === "login.waitingServer") {
        extra.push(fmt(t("login.elapsed"), { seconds: elapsedSeconds() }));
      }
      return extra.length ? `${text} (${extra.join(", ")})` : text;
    }
    default:
      return t(phaseKey);
  }
}

function renderAttempt() {
  const text = attemptText();
  if (LoginProgressText) LoginProgressText.textContent = text;
  if (LoginProgress) {
    LoginProgress.className =
      "login-progress visible " +
      (phaseKey === "login.success" ? "success" : "pending");
  }
  if (SubmitLabel) {
    SubmitLabel.textContent =
      phaseKey === "login.success" ? t("login.success") : t("login.signingIn");
  }
}

function setPhase(key, suffix, keepSince) {
  phaseKey = key;
  phaseSuffix = suffix || "";
  if (!keepSince) phaseStartedAt = Date.now();
  if (waitingTimer) {
    clearTimeout(waitingTimer);
    waitingTimer = null;
  }
  // A silent server is escalated to an explicit "waiting for the server" phase,
  // so a 15 s timeout never looks like a frozen window.
  if (key !== "login.success") {
    waitingTimer = setTimeout(() => {
      if (busy) setPhase("login.waitingServer", phaseSuffix, true);
    }, WAITING_HINT_MS);
  }
  renderAttempt();
}

function setFormEnabled(enabled) {
  [UserName, Pass, SubmitButton, RememberInput, RegisterButton].forEach((node) => {
    if (node) node.disabled = !enabled;
  });
  if (LoginForm) {
    if (enabled) LoginForm.removeAttribute("aria-busy");
    else LoginForm.setAttribute("aria-busy", "true");
  }
}

function beginBusy(key) {
  busy = true;
  document.body.classList.add("login-busy");
  if (AuthCard) AuthCard.classList.remove("card-success", "card-error");
  setMessage("", false);
  setFormEnabled(false);
  setPhase(key);
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    if (busy) renderAttempt();
  }, 1000);
}

// Ends an attempt without success: the form comes back to life and the card
// flashes red, so the broker sees that the attempt is over and can retry.
function endBusy(kind) {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (waitingTimer) {
    clearTimeout(waitingTimer);
    waitingTimer = null;
  }
  busy = false;
  document.body.classList.remove("login-busy");
  setFormEnabled(true);
  if (LoginSpinner) LoginSpinner.classList.remove("is-done");
  if (SubmitLabel) SubmitLabel.textContent = t("login");
  if (LoginProgress) LoginProgress.className = "login-progress";
  if (LoginProgressText) LoginProgressText.textContent = "";
  if (AuthCard) {
    AuthCard.classList.remove("card-success", "card-error");
    if (kind) {
      AuthCard.classList.add(kind === "error" ? "card-error" : "card-success");
    }
  }
}

// Ends an attempt successfully. The form stays frozen because the window is
// about to be replaced by the requests page.
function showSuccess() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (waitingTimer) {
    clearTimeout(waitingTimer);
    waitingTimer = null;
  }
  busy = false;
  document.body.classList.remove("login-busy");
  if (LoginSpinner) LoginSpinner.classList.add("is-done");
  setPhase("login.success");
  if (AuthCard) {
    AuthCard.classList.remove("card-error");
    AuthCard.classList.add("card-success");
  }
}


// ---------------------------------------------------------------------------
// The attempt itself
// ---------------------------------------------------------------------------

// Ask the main process which stage of the connection is slow (DNS, TCP, TLS or
// the wait for the first byte). Runs only after a login has already failed, so
// it never delays the attempt itself; the result is logged and shown as the
// tooltip of the message area.
async function explainLoginFailure(timedOut) {
  if (!window.bridge || typeof window.bridge.DiagnoseServer !== "function") return;
  let summary = null;
  try {
    summary = await window.bridge.DiagnoseServer();
  } catch (err) {
    console.error("Server diagnosis failed:", err);
    return;
  }
  if (!summary) return;
  const detail = describeDiagnosis(summary);
  console.warn("[login] server diagnosis:", summary, "->", detail);
  logEvent("login", `diagnosis (${timedOut ? "timeout" : "no answer"}): ${detail}`);
  if (DisplayMsg) DisplayMsg.title = detail;
}

function describeDiagnosis(d) {
  if (!d) return "";
  if (!d.ok) {
    if (d.stage === "dns") return `DNS lookup failed (${d.error || "unknown"})`;
    if (d.stage === "connect")
      return `Could not open a connection (${d.error || "unknown"})`;
    if (d.stage === "tls") return `TLS handshake failed (${d.error || "unknown"})`;
    if (d.stage === "timeout")
      return `No answer within ${Math.round((d.timeoutMs || 0) / 1000)} s`;
    return d.error || "The server could not be reached";
  }
  const dur = (ms) =>
    ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
  const parts = [];
  if (d.dnsMs != null) parts.push(`DNS ${dur(d.dnsMs)}`);
  if (d.connectMs != null) parts.push(`connect ${dur(d.connectMs)}`);
  if (d.tlsMs != null) parts.push(`TLS ${dur(d.tlsMs)}`);
  if (d.ttfbMs != null) parts.push(`first byte ${dur(d.ttfbMs)}`);
  if (d.status != null) parts.push(`HTTP ${d.status}`);
  return parts.join(", ");
}

async function doLogin() {
  // A submit that arrives while an attempt is already in flight is ignored: the
  // spinner on screen belongs to that attempt, not to the new click.
  if (busy) return;

  if (!UserName.value || !Pass.value) {
    setMessage(t("enterCredentials"), true);
    return;
  }

  beginBusy("login.signingIn");
  try {
    const { res, data, raw } = await loginFetch(
      UserName.value,
      Pass.value,
      (progress) => {
        if (progress.retrying) {
          // A timed-out attempt is a different story from an unreachable host:
          // on a slow link the first attempt often succeeded on the server and
          // only the answer was late, so say "slow", not "unreachable".
          setPhase(
            progress.timedOut ? "login.retryingSlow" : "login.retrying",
            `${progress.attempt}/${progress.total}`
          );
        } else {
          setPhase("login.signingIn");
        }
      }
    );

    if (!res.ok) {
      // The server answered and refused: a finished attempt, not a slow one.
      endBusy("error");
      setMessage(
        (data && data.error ? translateError(data.error) : "") ||
          describeBlockedAnswer(res, raw) ||
          t("accessDenied"),
        true
      );
      if (Pass) {
        Pass.focus();
        Pass.select();
      }
      return;
    }

    // A 2xx that carries no token is not a login: it is a captive portal, a
    // proxy page or a truncated answer.
    if (!data || !data.token) {
      endBusy("error");
      setMessage(describeBlockedAnswer(res, raw) || t("login.noToken"), true);
      return;
    }

    // Only a broker account may use this client. The role and the broker link
    // are decided by the server; nothing the form sends can change them.
    const role = String(data.role || "");
    if (role !== "3") {
      endBusy("error");
      setMessage(t("login.notBroker"), true);
      logEvent("login", `refused: role ${role || "unknown"} is not a broker`);
      return;
    }
    const brokerId = Number(data.brokerId);
    if (!Number.isInteger(brokerId) || brokerId <= 0) {
      endBusy("error");
      setMessage(t("login.brokerUnlinked"), true);
      logEvent("login", "refused: the account is not linked to a broker");
      return;
    }

    showSuccess();

    // "Remember login details": only a successful login is worth keeping, and
    // the record is written before the window moves on, so the next launch
    // starts with the form filled in. With the box clear nothing is stored (and
    // an older record was already dropped when the broker cleared it).
    if (RememberInput && RememberInput.checked) {
      await saveRememberedLogin(UserName.value, Pass.value);
    }

    // This window may be the second broker to use this computer (the previous
    // one's app was closed without logging out, so nothing called clearSession):
    // drop that login's leftovers - its saved History search, its already-printed
    // cards, its unread badge, its price-visibility cache - BEFORE the new
    // session is written, so nothing of the previous broker is inherited.
    clearSession();

    localStorage.setItem("token", data.token || "");
    localStorage.setItem("username", data.username || "");
    localStorage.setItem("role", role);
    localStorage.setItem("brokerId", String(brokerId));

    if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
      window.bridge.LoadNewPage("renderer/RequestsPage/RequestsPage.html");
    } else {
      console.error(
        "Cannot open the requests page: window.bridge.LoadNewPage is missing"
      );
    }
  } catch (error) {
    console.error("Error: ", error);
    // A dead end (deadline on every attempt, unexpected failure): back to a
    // usable form with a red card, never a spinner that runs forever.
    endBusy("error");
    const timedOut = !!(error && error.timedOut);
    setMessage(timedOut ? t("login.timeout") : t("login.networkFailed"), true);
    logEvent("login", `failed: ${describeLoginError(error)}`);
    void explainLoginFailure(timedOut);
  }
}


LoginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  doLogin();
});

// "No account yet? Register" - the registration form lives on its own page (the
// window loads one page at a time; the main process holds the allow-list). The
// page only SUBMITS a request: nothing is usable until the office approves it.
if (RegisterButton) {
  RegisterButton.addEventListener("click", () => {
    const page = "renderer/RegisterPage/RegisterPage.html";
    if (window.bridge && typeof window.bridge.LoadNewPage === "function") {
      window.bridge.LoadNewPage(page);
    } else {
      window.location.href = page;
    }
  });
}

// A forced logout (expired token, or a token replaced by a newer login) leaves
// a one-shot notice behind: without it the broker is dropped on this form with
// no explanation.
(function showLoginNotice() {
  let notice = null;
  try {
    notice = localStorage.getItem("loginNotice");
    if (notice) localStorage.removeItem("loginNotice");
  } catch {
    notice = null;
  }
  if (notice) setMessage(t(notice), true);
})();

// Start the reachability monitor so the broker can see, before logging in,
// whether the server is up (green), slow (amber) or unreachable (red).
try {
  netMonitor = startNetMonitor({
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

