"use strict";

// Printing a request's documents, and the record of what this computer has
// printed.
//
// Brokers print from two places - the document rows on a card and the document
// list on a request's page - so the code lives here instead of in either of
// them. Printing is SILENT (src/print.js: temp file -> off-screen window ->
// default printer), which is why every row shows its own state: there is no
// dialog that would tell the broker what happened.
//
// "Printed" is remembered per computer (PRINTED_KEY), and only after the main
// process reported that the printer accepted the job - a failed print must be
// owed again, not lost (see documentsAwaitingPrint in documents.js).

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
  printingNow.add(key);
  if (row) row.disabled = true;
  if (stateNode) {
    stateNode.className = "doc-state is-printing";
    stateNode.textContent = t("requests.printing");
  }

  try {
    const data = await api(`/client/requests/${request.id}/documents/${document.id}`);
    const file = data && data.document;
    if (!file) throw new Error("The document could not be read");

    if (!window.bridge || typeof window.bridge.PrintDocument !== "function") {
      throw new Error("Printing is not available in this build");
    }
    const result = await requestPrint({
      filename: file.filename || document.filename,
      mimeType: file.mimeType || document.mimeType,
      base64: file.base64,
    });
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
