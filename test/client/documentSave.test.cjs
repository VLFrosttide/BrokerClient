"use strict";

// Node test for saving a request document on the broker's computer: the "Save"
// half of a document row.
//
// The pure rules (src/documentSave.js) run in a vm; the wiring is checked on
// the REAL sources, the way the other UI tests in this suite do for code that
// cannot run without Electron or a browser.
//
// Run with:  node test/client/documentSave.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "documentSave.js")).href;
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const MAIN = read("src/main.js");
const PRELOAD = read("renderer/preload.js");
const PRINT = read("renderer/requestPrint.js");
const VIEW = read("renderer/requestView.js");
const APP_CSS = read("renderer/app.css");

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
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}\n", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m").exec(css);
  return match ? match[1] : "";
}

(async () => {
  const { saveFileName, saveFileExtension, saveFileFilters, saveFilePath } =
    await import(MODULE);

  // -------------------------------------------------------------------------
  // The file on disk
  // -------------------------------------------------------------------------

  check("the offered name is the office's, made safe for Windows", () => {
    eq(saveFileName("policy.pdf"), "policy.pdf");
    eq(saveFileName('a/b:c*?"<>|.pdf'), "a_b_c_.pdf");
    eq(saveFileName("..\\..\\evil.pdf"), "_.._evil.pdf");
    eq(saveFileName(""), "document", "a nameless document still gets a name");
    eq(saveFileName(null), "document", "nothing at all too");
    eq(saveFileName("x".repeat(200)).length, 120, "and it is not endless");
  });

  check("the extension is the one the name carries", () => {
    eq(saveFileExtension("Policy.PDF"), "pdf");
    eq(saveFileExtension("scan.jpeg"), "jpeg");
    eq(saveFileExtension("a.b.png"), "png");
    eq(saveFileExtension("policy"), "");
    eq(saveFileExtension(""), "");
  });

  check("the dialog filters name the document's own kind first", () => {
    const pdf = saveFileFilters("policy.pdf");
    eq(pdf[0], { name: "PDF file", extensions: ["pdf"] });
    eq(pdf[1].extensions, ["*"], "and All files stays available");
    eq(saveFileFilters("photo.jpg")[0].extensions, ["jpg", "jpeg"], "JPG takes JPEG");
    eq(saveFileFilters("notes").length, 1, "without an extension only All files");
  });

  check("the extension is put back when a bare name is typed", () => {
    const withExt = path.join("C:", "Users", "a", "Documents", "policy.pdf");
    eq(saveFilePath(withExt, "policy.pdf"), withExt, "a name with its extension is kept");
    const bare = path.join("C:", "Users", "a", "Documents", "policy");
    eq(
      saveFilePath(bare, "policy.pdf"),
      `${bare}.pdf`,
      "the document's own extension is added"
    );
    const noExt = path.join("C:", "Users", "a", "Documents", "policy");
    eq(saveFilePath(noExt, "readme"), noExt, "a document without one adds nothing");
    eq(saveFilePath("", "policy.pdf"), "", "nothing chosen, nothing written");
  });

  // -------------------------------------------------------------------------
  // The main process writes it (the sandboxed window cannot)
  // -------------------------------------------------------------------------

  check("main.js opens the save dialog and writes the bytes", () => {
    ok(/ipcMain\.handle\("SaveDocument"/.test(MAIN), "the handler is registered");
    const start = MAIN.indexOf('ipcMain.handle("SaveDocument"');
    const body = MAIN.slice(start, MAIN.indexOf("\n});", start) + 4);
    ok(body.includes("decodeDocument("), "the bytes are decoded the shared way");
    ok(body.includes("saveFileName("), "the offered name is the shared one");
    ok(body.includes("dialog.showSaveDialog("), "the Windows dialog is used");
    ok(body.includes("saveFilePath("), "the extension is put back");
    ok(body.includes("fs.writeFileSync(target, bytes)"), "the bytes are written");
    ok(body.includes("{ ok: true, path: target }"), "the page is told where it went");
    ok(body.includes("{ ok: false, canceled: true }"), "a closed dialog is not an error");
    ok(body.includes('app.getPath("documents")'), "it opens in Documents");
  });

  check("the page reaches the handler through the bridge", () => {
    ok(
      /SaveDocument:\s*\(file\)\s*=>\s*ipcRenderer\.invoke\("SaveDocument", file\)/.test(
        PRELOAD
      ),
      "preload.js exposes SaveDocument"
    );
  });

  // -------------------------------------------------------------------------
  // The page saves without printing
  // -------------------------------------------------------------------------

  check("saving fetches the bytes and lets the main process write them", () => {
    const body = functionBody(PRINT, "saveRequestDocument");
    ok(body.includes("fetchRequestDocument(request, document)"), "the bytes are fetched");
    ok(body.includes("window.bridge.SaveDocument("), "the main process saves them");
    ok(body.includes("file.filename || document.filename"), "with the file's own name");
    ok(body.includes("result.canceled"), "a closed dialog is left alone");
    ok(body.includes('"doc-state is-saved"'), "the row says it was saved");
    ok(body.includes('t("requests.savedTo")'), "and the toast says where");
  });

  check("saving is not printing", () => {
    const body = functionBody(PRINT, "saveRequestDocument");
    ok(!body.includes("markPrinted"), "a saved copy is not a printed one");
    ok(!body.includes("maybeFinishApprovedRequest"), "and never finishes the request");
    ok(!body.includes("PrintDocument"), "nothing reaches the printer");
    ok(PRINT.includes("const savingNow = new Set()"), "a double click saves once");
  });

  // -------------------------------------------------------------------------
  // The row: the name is the two halves
  // -------------------------------------------------------------------------

  check("the file name is the print half and the save half", () => {
    const list = functionBody(VIEW, "documentList");
    ok(list.includes('documentAction("print", t("requests.print")'), "print half");
    ok(list.includes('documentAction("save", t("requests.save")'), "save half");
    ok(list.includes("saveRequestDocument(request, document, saveHalf"), "save wired");
    ok(list.includes("printRequestDocument("), "print still wired");
    ok(list.includes("maybeFinishApprovedRequest(request)"), "printing finishes the request");
    ok(!/saveHalf[\s\S]{0,200}maybeFinishApprovedRequest/.test(list), "saving does not");
    ok(list.includes('class: "doc-name"'), "both halves live on the name");
  });

  check("a half is a button that names its function", () => {
    const action = functionBody(VIEW, "documentAction");
    ok(action.includes("doc-half is-${action}"), "its class carries the action");
    ok(action.includes('class: "doc-half-label"'), "with the word inside");
    ok(action.includes("title: `${filename} - ${label}`"), "and a tooltip");
    ok(action.includes("aria-label"), "and a name for a reader");
    ok(action.includes('type: "button"'), "never submits a form");
  });

  check("the halves split the name and blur the hovered one", () => {
    const half = ruleBody(APP_CSS, ".doc-half");
    ok(/position\s*:\s*absolute/.test(half), "laid over the name");
    ok(/width\s*:\s*50%/.test(half), "each takes one half");
    ok(/left\s*:\s*0/.test(ruleBody(APP_CSS, ".doc-half.is-print")), "print is the left half");
    ok(/right\s*:\s*0/.test(ruleBody(APP_CSS, ".doc-half.is-save")), "save is the right half");
    const hover = ruleBody(APP_CSS, ".doc-half:hover,\n.doc-half:focus-visible");
    ok(/backdrop-filter\s*:\s*blur\(/.test(hover), "the hovered part blurs");
    ok(/-webkit-backdrop-filter\s*:\s*blur\(/.test(hover), "in Chromium's own spelling");
    ok(/opacity\s*:\s*0/.test(ruleBody(APP_CSS, ".doc-half-label")), "the word is hidden at rest");
    ok(
      /opacity\s*:\s*1/.test(
        ruleBody(APP_CSS, ".doc-half:hover .doc-half-label,\n.doc-half:focus-visible .doc-half-label")
      ),
      "and appears while the half is hovered"
    );
    ok(/\.doc-half:disabled/.test(APP_CSS), "a busy half cannot be pressed again");
    ok(/\.doc-state\.is-saved\s*\{/.test(APP_CSS), "the saved state is styled");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
