"use strict";

// Pure helpers for the files a request carries: which icon a document gets, how
// its size reads, and which files an automatic print still owes.
//
// No DOM and no Electron here, so the rules can be tested
// (test/client/documents.test.cjs, test/client/autoPrint.test.cjs).

const DOCUMENT_KINDS = ["pdf", "image", "spreadsheet", "document", "other"];

/**
 * The kind of a document, from its mime type and (when the mime type is the
 * generic one a browser sometimes sends) its file name.
 *
 * @param {string} mimeType
 * @param {string} filename
 * @returns {"pdf"|"image"|"spreadsheet"|"document"|"other"}
 */
function documentKind(mimeType, filename) {
  const mime = String(mimeType || "").toLowerCase();
  const name = String(filename || "").toLowerCase();

  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    mime === "text/csv" ||
    /\.(xlsx?|csv|ods)$/.test(name)
  ) {
    return "spreadsheet";
  }
  if (
    mime.includes("word") ||
    mime === "application/msword" ||
    mime.startsWith("text/") ||
    /\.(docx?|odt|rtf|txt)$/.test(name)
  ) {
    return "document";
  }
  return "other";
}

// One inline icon per kind, drawn with currentColor so it follows the theme.
const DOCUMENT_ICON_PATHS = {
  pdf: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/><path d="M9 13h6M9 17h4"/>',
  image:
    '<path d="M4 4h16v16H4z"/><circle cx="9" cy="9" r="1.6"/><path d="M4 17l4.5-4.5L12 16l3-3 5 5"/>',
  spreadsheet:
    '<path d="M4 3h16v18H4z"/><path d="M4 9h16M4 15h16M10 3v18M16 3v18"/>',
  document:
    '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/><path d="M9 12h6M9 16h6"/>',
  other:
    '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/><path d="M9 13h6"/>',
};

function documentIconSvg(kind) {
  const shape = DOCUMENT_ICON_PATHS[kind] || DOCUMENT_ICON_PATHS.other;
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${shape}</svg>`;
}

/** "840 B" / "12 KB" / "2,4 MB". */
function formatFileSize(size) {
  const bytes = Number(size) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1).replace(".", ",")} MB`;
}

/**
 * The files the OFFICE sent on a request. The broker's own uploads are excluded:
 * they are what the broker already has, so an automatic print never repeats
 * them, and "everything is printed" only ever means the office's answer.
 *
 * @param {Object} request
 * @returns {Array}
 */
function requestOfficeDocuments(request) {
  return (Array.isArray(request && request.documents) ? request.documents : []).filter(
    (document) => document && String(document.direction || "") !== "client"
  );
}

/**
 * The documents an automatic print still owes.
 *
 * A document is owed when its request is approved, it has not already been sent
 * to the printer on this computer, and it is not already queued. Both sets are
 * ids (`requestId:documentId`), which is what the page stores in localStorage -
 * a document that failed to print keeps its id out of "printed", so it is owed
 * again on the next pass.
 *
 * Only the office's files are owed: the broker's own uploads are not printed
 * again, and a request already moved to Finished is not touched.
 *
 * @param {Array} requests
 * @param {{printed?: string[]|Set<string>, queued?: string[]|Set<string>}} [state]
 * @returns {Array<{requestId: number, documentId: number, filename: string}>}
 */
function documentsAwaitingPrint(requests, state = {}) {
  const printed = new Set(
    Array.isArray(state.printed) ? state.printed : Array.from(state.printed || [])
  );
  const queued = new Set(
    Array.isArray(state.queued) ? state.queued : Array.from(state.queued || [])
  );
  const out = [];
  for (const request of Array.isArray(requests) ? requests : []) {
    if (!request || request.status !== "approved") continue;
    if (request.finishedAt) continue;
    for (const document of requestOfficeDocuments(request)) {
      if (!document || !document.id) continue;
      const key = `${request.id}:${document.id}`;
      if (printed.has(key) || queued.has(key)) continue;
      out.push({
        requestId: Number(request.id),
        documentId: Number(document.id),
        filename: String(document.filename || ""),
        key,
      });
    }
  }
  return out;
}

/**
 * Whether the broker has printed everything the office sent for this request.
 *
 * An approved request with no office files never finishes by itself: there is
 * nothing to print, and a request must not disappear from Ongoing just because
 * the office answered with a message. The broker finishes it with the card's X.
 *
 * @param {Object} request
 * @param {string[]|Set<string>} printed  The `requestId:documentId` ids already
 *   printed on this computer.
 * @returns {boolean}
 */
function requestPrintComplete(request, printed) {
  if (!request || !request.id) return false;
  if (String(request.status || "").toLowerCase() !== "approved") return false;
  if (request.finishedAt) return false;
  const set = new Set(Array.isArray(printed) ? printed : Array.from(printed || []));
  const office = requestOfficeDocuments(request).filter(
    (document) => document && document.id
  );
  if (office.length === 0) return false;
  return office.every((document) =>
    set.has(`${request.id}:${document.id}`)
  );
}

/** The same key the page stores for one document. */
function documentPrintKey(requestId, documentId) {
  return `${requestId}:${documentId}`;
}
