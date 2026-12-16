"use strict";

// What the broker can do with a request's documents: print them, and save a
// copy on this computer. Plus the record of what this computer has printed.
//
// Brokers use both actions from two places - the document rows on a card and the
// document list on a request's page - so the code lives here instead of in
// either of them. Printing is SILENT (src/print.js: temp file -> off-screen
// window -> default printer), which is why every row shows its own state: there
// is no dialog that would tell the broker what happened. Saving opens the normal
// Windows save dialog (src/main.js, SaveDocument) and writes the bytes there.
//
// "Printed" is remembered per computer (PRINTED_KEY), and only after the main
// process reported that the printer accepted the job - a failed print must be
// owed again, not lost (see documentsAwaitingPrint in documents.js). Saving is
// not printing: a saved copy leaves the document owed, and an approval finishes
// when its files reach the printer.

const PRINTED_KEY = "printedDocuments";

// A print that never answers must not leave the document row disabled and
// stuck on "Printing…" for the rest of the session - that is what a broker
// reports as "I cannot print any more". The main process bounds every step of
// the job (src/print.js, about 45 s at worst); this is the backstop for the IPC
// itself. A timeout is a FAILED print, so the document stays owed and is tried
// again - the safer of the two mistakes.
const PRINT_ANSWER_TIMEOUT_MS = 90000;

// Documents being printed right now, so a double click cannot queue the same
// file twice.
const printingNow = new Set();

// Documents being saved right now, for the same reason.
const savingNow = new Set();

// Prints that are waiting for the broker to set the zoom (src/printZoom.js): the
// main process answers the print call with "zoom-required", shows the document,
// and sends the real outcome later. Keeping the row here means that outcome lands
// on the document that asked for it (see finishZoomPrint below).
const zoomPrints = new Map();

// Documents whose zoom the broker chose NOT to set (they closed the window).
// The automatic pass must not reopen that window every minute; a click on the
// document row still tries again, because that is the broker asking.
const zoomCancelled = new Set();

let printResultWatched = false;

function watchPrintResults() {
  if (printResultWatched) return;
  if (!window.bridge || typeof window.bridge.OnPrintResult !== "function") return;
  printResultWatched = true;
  window.bridge.OnPrintResult((payload) => {
    void finishZoomPrint(payload);
  });
}

/** Is this document already waiting for the zoom to be set? */
function zoomWaitingFor(key) {
  for (const entry of zoomPrints.values()) {
    if (documentPrintKey(entry.request.id, entry.document.id) === key) return true;
  }
  return false;
}

/**
 * The document that was waiting for the zoom has been printed (or not): paint
 * the row, mark it - and let the request finish when this was the last file.
 *
 * @param {{printId: string, ok: boolean, printer?: string, code?: string, error?: string}} payload
 */
async function finishZoomPrint(payload) {
  const printId = payload && payload.printId;
  const entry = printId ? zoomPrints.get(printId) : null;
  if (!entry) return;
  zoomPrints.delete(printId);

  const { request, document, row, stateNode, options } = entry;
  if (payload.ok) {
    if (stateNode) {
      stateNode.className = "doc-state is-printed";
      stateNode.textContent = t("requests.printed");
      stateNode.title = payload.printer || "";
    }
    markPrinted(request.id, document.id);
    if (!options.automatic) toast(t("requests.printed"), "success");
    // The last office file of an approved request moves it to Finished, exactly
    // as a normal print does.
    await maybeFinishApprovedRequest(request, { silent: Boolean(options.automatic) });
  } else {
    const reason =
      payload.code === "zoom-cancelled"
        ? t("requests.zoomCancelled")
        : fmt(t("requests.printFailed"), {
            reason: payload.error || t("serverError"),
          });
    if (payload.code === "zoom-cancelled") {
      zoomCancelled.add(documentPrintKey(request.id, document.id));
    }
    if (stateNode) {
      stateNode.className = "doc-state is-failed";
      stateNode.textContent = t("requests.printFailed").replace("{reason}", "").trim();
      stateNode.title = reason;
    }
    if (!options.automatic) toast(reason, "error");
  }

  // Other documents of the series may have been waiting for the same zoom: the
  // pages re-run their automatic print pass instead of waiting for the next
  // refresh.
  try {
    window.dispatchEvent(new Event("broker:print-settled"));
  } catch {
    // no DOM: nothing to tell
  }
}

function readPrintedSet() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRINTED_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function writePrintedSet(set) {
  try {
    // The list only ever grows; keep the newest 500 ids so it stays small.
    const values = Array.from(set).slice(-500);
    localStorage.setItem(PRINTED_KEY, JSON.stringify(values));
  } catch {
    // storage full/blocked: automatic printing repeats next launch, which is
    // better than losing an approval
  }
}

function markPrinted(requestId, documentId) {
  const set = readPrintedSet();
  set.add(documentPrintKey(requestId, documentId));
  writePrintedSet(set);
}

// Requests being finished right now, so the last of several quick prints cannot
// send two finish calls.
const finishingNow = new Set();

/**
 * Finish an approved request once every file the OFFICE sent has been printed.
 *
 * The broker's own uploads do not count (documents.js -> requestPrintComplete):
 * they are not printed automatically, and an approval with no office file never
 * finishes by itself - the broker uses the card's X for that.
 *
 * @param {Object} request
 * @param {{silent?: boolean}} [options]  Auto-print passes silent, so a batch of
 *   approvals does not bury the screen in toasts.
 * @returns {Promise<Object|null>} The updated request, or null when there was
 *   nothing to do / the call failed.
 */
async function maybeFinishApprovedRequest(request, options = {}) {
  if (!request || !request.id) return null;
  if (String(request.status || "").toLowerCase() !== "approved") return null;
  if (request.finishedAt) return null;
  if (!requestPrintComplete(request, readPrintedSet())) return null;

  const key = String(request.id);
  if (finishingNow.has(key)) return null;
  finishingNow.add(key);
  try {
    const data = await api(`/client/requests/${request.id}/finish`, {
      method: "POST",
    });
    const updated = data && data.request ? data.request : null;
    if (!options.silent) toast(t("requests.finishedToast"), "success");
    return updated || Object.assign({}, request, { finishedAt: new Date().toISOString() });
  } catch (err) {
    console.error("Failed to finish an approved request:", err);
    if (!options.silent) {
      toast((err && err.message) || t("requests.finishFailed"), "error");
    }
    return null;
  } finally {
    finishingNow.delete(key);
  }
}

/**
 * Ask the main process to print, but never wait forever for its answer.
 *
 * @param {Object} payload  { filename, mimeType, base64 }
 * @returns {Promise<Object>} the main process's reply.
 */
function requestPrint(payload) {
  const print = window.bridge.PrintDocument(payload);
  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(t("requests.printNoAnswer")));
    }, PRINT_ANSWER_TIMEOUT_MS);
  });
  return Promise.race([print, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The bytes of one document, as the server hands them over for printing and for
 * saving alike. A document that cannot be read fails the same way in both
 * places, with the same words.
 *
 * @param {Object} request
 * @param {Object} document
 * @returns {Promise<{filename?: string, mimeType?: string, base64?: string, dpi?: number}>}
 */
async function fetchRequestDocument(request, document) {
  // An email policy's files live under its blanc number; a request's under its
  // id. Both endpoints are session-scoped on the server.
  const path =
    request && request.policyBlancNumber
      ? `/client/insurances/${encodeURIComponent(
          request.policyBlancNumber
        )}/documents/${document.id}`
      : `/client/requests/${request.id}/documents/${document.id}`;
  const data = await api(path);
  const file = data && data.document;
  if (!file) throw new Error("The document could not be read");
  return file;
}

/**
 * Fetch the bytes of one document and print it silently on the default printer.
 *
 * @param {Object} request
 * @param {Object} document
 * @param {HTMLElement|null} row
 * @param {HTMLElement|null} stateNode
 * @param {{automatic?: boolean}} [options]
 * @returns {Promise<boolean>} whether the job reached the printer
 */
async function printRequestDocument(request, document, row, stateNode, options = {}) {
  const key = documentPrintKey(request.id, document.id);
  if (printingNow.has(key)) return false;
  // Already waiting for the broker to set the zoom: clicking again must not
  // queue the same document a second time.
  if (zoomWaitingFor(key)) return false;
  printingNow.add(key);
  if (row) row.disabled = true;
  if (stateNode) {
    stateNode.className = "doc-state is-printing";
    stateNode.textContent = t("requests.printing");
  }

  try {
    const file = await fetchRequestDocument(request, document);

    if (!window.bridge || typeof window.bridge.PrintDocument !== "function") {
      throw new Error("Printing is not available in this build");
    }
    watchPrintResults();
    // The id ties this row to the answer the main process may send later, when
    // the document had to wait for the broker to set the zoom.
    const printId = `print-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const result = await requestPrint({
      filename: file.filename || document.filename,
      mimeType: file.mimeType || document.mimeType,
      base64: file.base64,
      // A picture document says how it was rendered: its pixels at this DPI are
      // its natural size on paper (the print zoom needs it, src/print.js).
      dpi: Number(file.dpi || document.dpi) || 0,
      printId,
    });
    if (result && result.code === "zoom-required") {
      // NOT a failure: the window that opened is the job. The row says what is
      // happening and stays out of "printed" until the real outcome arrives.
      if (stateNode) {
        stateNode.className = "doc-state is-zoom";
        stateNode.textContent = t("requests.zoomRequiredShort");
        stateNode.title = t("requests.zoomRequired");
      }
      zoomPrints.set(printId, { request, document, row, stateNode, options });
      return false;
    }
    if (!result || !result.ok) {
      const code = result && result.code;
      const reason =
        code === "no-printer"
          ? t("requests.noPrinter")
          : code === "unreadable-document"
            ? // The file is not the document it claims to be: printing it would
              // only produce a blank sheet, so nothing was sent to the printer.
              fmt(t("requests.printUnreadable"), {
                reason: (result && result.error) || t("serverError"),
              })
            : fmt(t("requests.printFailed"), {
                reason: (result && result.error) || t("serverError"),
              });
      throw new Error(reason);
    }

    if (stateNode) {
      stateNode.className = "doc-state is-printed";
      stateNode.textContent = t("requests.printed");
      // Which printer took the job. A broker's default printer is not always
      // the one they think it is - a virtual printer such as OneNote swallows
      // the job without printing anything - and this is the only place the
      // answer is visible.
      stateNode.title = result.printer || "";
    }
    markPrinted(request.id, document.id);
    if (!options.automatic) toast(t("requests.printed"), "success");
    return true;
  } catch (err) {
    console.error("Failed to print a document:", err);
    if (stateNode) {
      stateNode.className = "doc-state is-failed";
      stateNode.textContent = t("requests.printFailed").replace("{reason}", "").trim();
      stateNode.title = (err && err.message) || String(err);
    }
    if (!options.automatic) toast((err && err.message) || t("serverError"), "error");
    return false;
  } finally {
    printingNow.delete(key);
    if (row) row.disabled = false;
  }
}

/**
 * Fetch the bytes of one document and save a copy on this computer.
 *
 * The main process opens the normal Windows save dialog (src/main.js,
 * SaveDocument) and writes the file, so closing the dialog is NOT a failure:
 * the row simply goes back to what it said before. Saving never marks the
 * document printed - a saved copy is the broker's own, and an approval finishes
 * when its files reach the printer.
 *
 * @param {Object} request
 * @param {Object} document
 * @param {HTMLElement|null} button  The row's "Save" half, disabled while busy.
 * @param {HTMLElement|null} stateNode
 * @returns {Promise<boolean>} whether a file was written
 */
async function saveRequestDocument(request, document, button, stateNode) {
  const key = documentPrintKey(request.id, document.id);
  if (savingNow.has(key)) return false;
  savingNow.add(key);
  if (button) button.disabled = true;
  const before = stateNode
    ? {
        className: stateNode.className,
        textContent: stateNode.textContent,
        title: stateNode.title,
      }
    : null;
  if (stateNode) {
    stateNode.className = "doc-state is-saving";
    stateNode.textContent = t("requests.saving");
    stateNode.title = "";
  }

  try {
    if (!window.bridge || typeof window.bridge.SaveDocument !== "function") {
      throw new Error(t("requests.saveUnavailable"));
    }
    const file = await fetchRequestDocument(request, document);
    const result = await window.bridge.SaveDocument({
      filename: file.filename || document.filename,
      mimeType: file.mimeType || document.mimeType,
      base64: file.base64,
    });
    if (result && result.canceled) {
      // The dialog was closed: not an error, and nothing was written.
      if (stateNode && before) {
        stateNode.className = before.className;
        stateNode.textContent = before.textContent;
        stateNode.title = before.title;
      }
      return false;
    }
    if (!result || !result.ok) {
      throw new Error((result && result.error) || t("serverError"));
    }

    if (stateNode) {
      stateNode.className = "doc-state is-saved";
      stateNode.textContent = t("requests.saved");
      // Where it went: the toast is short-lived, the row keeps the path.
      stateNode.title = result.path || "";
    }
    toast(fmt(t("requests.savedTo"), { path: result.path || "" }), "success");
    return true;
  } catch (err) {
    console.error("Failed to save a document:", err);
    if (stateNode) {
      stateNode.className = "doc-state is-failed";
      stateNode.textContent = t("requests.saveFailed")
        .replace("{reason}", "")
        .trim();
      stateNode.title = (err && err.message) || String(err);
    }
    toast((err && err.message) || t("serverError"), "error");
    return false;
  } finally {
    savingNow.delete(key);
    if (button) button.disabled = false;
  }
}
