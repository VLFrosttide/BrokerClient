"use strict";

// Node test for a request's own page (renderer/RequestPage/RequestPage.js): the
// form it builds, the attachments that can be removed as well as added, and the
// two ways it sends.
//
// The page is a whole page (DOM, API, sockets), so the paths are checked on the
// REAL source, the way the other UI tests in this suite do for code that cannot
// run without a browser.
//
// Run with:  node test/client/requestPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs
  .readFileSync(
    path.join(ROOT, "renderer", "RequestPage", "RequestPage.js"),
    "utf8"
  )
  .replace(/\r\n/g, "\n");
const HTML = fs
  .readFileSync(
    path.join(ROOT, "renderer", "RequestPage", "RequestPage.html"),
    "utf8"
  )
  .replace(/\r\n/g, "\n");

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
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}
function functionBody(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = SOURCE.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return SOURCE.slice(start, end + 2);
}

// ---------------------------------------------------------------------------
// Which request, and what may be done with it
// ---------------------------------------------------------------------------

check("the page opens what the board handed over, or nothing", () => {
  const body = functionBody("init");
  ok(body.includes("takeRequestPageTarget()"), "the hand-off is read");
  ok(body.includes("loadRequest(target.id)"), "that request is opened");
  ok(body.includes('state.mode = "new"'), "without one, a new request");
});

check("the form appears only while the request can still be changed", () => {
  const render = functionBody("render");
  ok(render.includes("buildRequestForm("), "the form is built");
  ok(
    /state\.mode === "new" \|\| state\.mode === "edit"/.test(render),
    "for a new request or one that can still be changed"
  );
  const load = functionBody("loadRequest");
  ok(load.includes("enterMode()"), "loading the request decides what may be done");
  const mode = functionBody("enterMode");
  ok(mode.includes("canResubmitRequest(request)"), "a live rejection opens the form");
  ok(
    mode.includes('normalizeRequestStatus(request.status) === "pending"'),
    "so does a pending request nobody started on"
  );
  ok(mode.includes("takeClaim()"), "which takes its lease first");
  ok(mode.includes("state.claimLost = true"), "an employee's lease makes it read-only");
});

check("a pending request is saved, not sent again", () => {
  const form = functionBody("buildRequestForm");
  ok(form.includes("cfg.submitKey"), "the button's words come from the page");
  const render = functionBody("render");
  ok(
    render.includes('submitKey: editingPending ? "requests.form.save" : ""'),
    "which says save, not send"
  );
  ok(render.includes("updateRequest"), "and the page updates the same request");
  ok(
    render.includes("(payload) => resubmitRequest(request, payload)"),
    "the correction form hands the request it belongs to to the sender"
  );
  const put = functionBody("updateRequest");
  ok(put.includes('method: "PUT"'), "with a PUT");
  ok(put.includes('"requests.editLost"'), "naming a lost lease when it is refused");
  const done = functionBody("handleFormDone");
  ok(done.includes("releaseClaim()"), "saving gives the lease back");
  ok(done.includes('"requests.editSaved"'), "and says so on the board");
});

check("a submitted request returns to the board", () => {
  const done = functionBody("handleFormDone");
  ok(/if \(result && result\.ok\)/.test(done), "only a successful submit leaves the page");
  ok(done.includes("goBack("), "which goes back");
  const back = functionBody("goBack");
  ok(
    back.includes('state.origin === "history" ? HISTORY_PAGE : REQUESTS_PAGE'),
    "back to the page it was opened from"
  );
  const render = functionBody("render");
  ok(
    /state\.mode !== "edit"[\s\S]{0,160}replyRow\(request\)/.test(render),
    "while the form is open it owns the only Send button"
  );
});

check("the lease is taken, renewed and given back", () => {
  const claim = functionBody("takeClaim");
  ok(claim.includes("/claim`"), "it comes from the claim endpoint");
  ok(claim.includes("err.status === 409"), "a refusal is not a failure to open");
  ok(
    functionBody("enterMode").includes("startClaimRenewal()"),
    "the page renews it while it is open"
  );
  ok(functionBody("startClaimRenewal").includes("setInterval"), "on a timer");
  const renew = functionBody("renewClaim");
  ok(renew.includes('"requests.editLost"'), "a lease lost meanwhile is reported");
  ok(functionBody("goBack").includes("releaseClaim()"), "leaving gives it back");
  ok(functionBody("releaseClaim").includes('method: "DELETE"'), "as a DELETE");
  ok(functionBody("init").includes("releaseClaim()"), "so does closing the window");
});

check("the picker takes PDFs and pictures only", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("accept: REQUEST_FILE_ACCEPT"), "the picker is filtered");
  ok(body.includes("isAcceptedRequestFile("), "and a dropped file is checked too");
  ok(body.includes("requests.form.fileUnsupported"), "with a message naming it");
});

check("the conversation does not repeat the request's own title", () => {
  const body = functionBody("conversationList");
  ok(body.includes("openingIndex"), "the opening message is recognised");
  ok(
    body.includes("index === openingIndex && text === subject"),
    "and left out when it only says the composed subject"
  );
});

check("an expired request is read-only, with the reply box as the way back", () => {
  const render = functionBody("render");
  ok(
    render.includes("readOnlyDetails(request, state.requestMode)"),
    "the details are shown"
  );
  ok(render.includes("replyRow(request)"), "and the broker can write");
  ok(render.includes('request.status !== "cancelled"'), "except on a withdrawn one");
});

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

check("the correction form is filled in from the request", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("editingFields"), "the stored policy values are used");
  ok(body.includes("parseBrokerInfo(editing.body)"), "so are the client facts");
  ok(body.includes("controlValue(definition)"), "each field takes its value");
  ok(
    body.includes("requestMessageText(editing.body"),
    "the words the request was sent with come back"
  );
});

check("the message box sits at the bottom of the form", () => {
  const body = functionBody("buildRequestForm");
  const files = body.indexOf("form.appendChild(filesBlock)");
  const message = body.indexOf("form.appendChild(messageBlock)");
  const actions = body.indexOf("form.appendChild(actions)");
  ok(files >= 0, "the files block is part of the form");
  ok(message > files, "the message comes after the fields and the files");
  ok(actions > message, "and just before the buttons");
  ok(
    body.indexOf("messageControl = controls[REQUEST_MESSAGE_FIELD.key]") > message,
    "its control is found once the block exists"
  );
});

check("the form lets the broker write a message with the request", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("REQUEST_MESSAGE_FIELD"), "the box comes from the form model");
  ok(body.includes('definition.type === "textarea"'), "it is a textarea");
  ok(
    body.includes("messageControl = controls[REQUEST_MESSAGE_FIELD.key]"),
    "kept as its own control"
  );
  ok(
    !body.includes("values.message = editingMessage"),
    "what is typed is read, not only the old words"
  );
  ok(
    body.includes("messageControl.value = editingMessage"),
    "a correction gets back the words it was sent with"
  );
  ok(
    body.includes("messageControl.value = values.message"),
    "and a re-render keeps what is in the box, even when it was cleared"
  );
});

check("the form is split into client, car and insurance sections", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("requestGroupsForMode(mode)"), "the groups come from the form model");
  ok(body.includes('el("fieldset"'), "each group is a fieldset");
  ok(body.includes("form-section-title"), "with its own heading");
  ok(body.includes("markOptional"), "the optional groups say which fields they are");
});

check("the country field is a filterable picker with a default", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes('definition.type === "country"'), "a country control of its own");
  ok(body.includes("createCountryField("), "built by the picker");
  ok(body.includes("definition.options"), "the options come from the form model");
  ok(
    /if \(!editing\)[\s\S]{0,400}defaultValue/.test(body),
    "the default is applied to a new request only"
  );
  ok(
    /value !== undefined && value !== null\)/.test(body),
    "an empty value is restored on a re-render too"
  );
  ok(
    /hasContent\(\)[\s\S]{0,700}defaultValue/.test(body),
    "the default is not unsaved work"
  );
});

check("the page loads the country picker", () => {
  ok(HTML.includes('src="../countryField.js"'), "countryField.js is linked");
});

check("the attachments: kept, removable, and new ones added", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("keptFiles"), "the request's own files are listed");
  ok(body.includes("removedIds"), "and the removed ones are remembered");
  ok(body.includes("fileRow("), "every file is one row");
  const row = functionBody("fileRow");
  ok(row.includes("file-remove"), "the row has its own X");
  ok(row.includes("stopPropagation()"), "which cannot open the file picker");
  ok(row.includes("requests.form.removeAttachment"), "and says what it does");
});

check("removing a kept file only records it", () => {
  const body = functionBody("buildRequestForm");
  ok(
    /removedIds\.add\(Number\(document\.id\)\)/.test(body),
    "the id is put aside, not sent yet"
  );
});

check("the corrected request carries the removed files with it", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes("payload.removeDocumentIds = Array.from(removedIds)"),
    "in the payload"
  );
  ok(!body.includes("clientMessageId"), "a correction is not a new request");
});

check("the office's own attachments are never part of the form", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes('document.direction !== "employee"'),
    "only the broker's files are listed"
  );
});

check("the file count covers the kept files too", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes("keptFiles.length + pickedFiles.length"),
    "the limit and the rule count both lists"
  );
  ok(
    /validateRequestValues\(\s*values,\s*pickedFiles\.concat\(keptFiles\),\s*mode\s*\)/.test(
      body
    ),
    "and a request with no file left is refused"
  );
});


// ---------------------------------------------------------------------------
// Sending, replying, deleting
// ---------------------------------------------------------------------------

check("a new request keeps its idempotency key and its offline queue", () => {
  const body = functionBody("createRequest");
  ok(body.includes("clientMessageId"), "a repeated send is the same request");
  ok(body.includes("queueRequest(body)"), "a dead connection keeps it");
  ok(body.includes("isNetworkError(err)"), "only a connection failure does");
});

check("a correction is never queued", () => {
  const body = functionBody("resubmitRequest");
  ok(body.includes("/resubmit`"), "POST /client/requests/:id/resubmit");
  ok(!body.includes("queueRequest"), "it would arrive after its deadline");
  ok(body.includes("err.status === 409"), "a refusal means it can no longer be sent");
});

check("each ending says so on the board", () => {
  const body = functionBody("handleFormDone");
  ok(body.includes('"requests.form.sentAgain"'), "a correction");
  ok(body.includes('"requests.form.sent"'), "a new request");
  ok(body.includes('"requests.form.queued"'), "or a queued one");
  ok(body.includes("goBack("), "by leaving the page with a toast");
});

check("the page can reply, withdraw and delete", () => {
  ok(functionBody("replyRow").includes("/messages"), "the reply endpoint");
  ok(functionBody("pageActions").includes("/cancel"), "the withdraw endpoint");
  const del = functionBody("deleteRequest");
  ok(del.includes("await appConfirm("), "deleting asks first");
  ok(del.includes('method: "DELETE"'), "then deletes");
});

check("leaving with unsaved work asks first", () => {
  const body = functionBody("handleBack");
  ok(body.includes("isDirty()"), "only when something was changed");
  ok(body.includes("await appConfirm("), "a dialog asks");
  ok(body.includes("requests.form.leaveConfirm"), "in the broker's language");
});

check("a blank form leaves without asking", () => {
  // An input event is not work: a click into a select and out again, or a letter
  // typed and deleted, leave the form blank, and a broker who filled in nothing
  // must not be stopped on the way out.
  const body = functionBody("buildRequestForm");
  ok(/isDirty: \(\) => dirty && hasContent\(\)/.test(body), "isDirty ignores content");
  ok(body.includes("function hasContent()"), "there is no content test at all");
  ok(
    /function hasContent\(\)[\s\S]{0,600}?pickedFiles\.length > 0/.test(body),
    "an attached file is not counted as content"
  );
  ok(
    /function hasContent\(\)[\s\S]{0,700}?removedIds\.size > 0/.test(body),
    "a removed attachment is not counted as content"
  );
});

check("the mode switch changes the form and keeps the defaults", () => {
  const modes = functionBody("requestModeSwitch");
  ok(modes.includes("REQUEST_MODES"), "both modes are offered");
  ok(modes.includes("switchRequestMode(mode)"), "a click switches");
  ok(modes.includes("dataset.mode"), "the active mode is styled");
  const sw = functionBody("switchRequestMode");
  ok(sw.includes("storeRequestMode(next)"), "the choice is remembered");
  ok(!sw.includes("appConfirm("), "switching asks for a confirmation");
  ok(!sw.includes("hasModeData("), "switching still inspects the car facts");
  ok(sw.includes("render()"), "the form is rebuilt");
});

check("an already sent request cannot switch its mode", () => {
  const render = functionBody("render");
  ok(
    /!state\.loading && state\.mode === "new"\) \{[\s\S]{0,80}requestModeSwitch\(\)/.test(
      render
    ),
    "the switch is drawn for a new request only"
  );
  ok(
    render.includes("requestModeChip(state.requestMode)"),
    "an existing request shows the mode it was sent with instead"
  );
  const sw = functionBody("switchRequestMode");
  ok(
    /if \(state\.mode !== "new"\) return;/.test(sw),
    "and switching an existing one is refused"
  );
});

check("the form reads the mode of the request it edits", () => {
  ok(
    functionBody("applyRequestMode").includes("parseBrokerInfo(request.body)"),
    "the body carries it"
  );
  ok(
    /state\.requestMode = readRequestMode\(\)/.test(functionBody("init")),
    "a new request takes the board's choice"
  );
  ok(
    functionBody("render").includes("mode: state.requestMode"),
    "the form gets it"
  );
});

check("Марка drives the Модел options, and the 'other' inputs follow", () => {
  const body = functionBody("buildRequestForm");
  ok(body.includes("createSearchableField("), "the picker is the searchable field");
  ok(body.includes("requestCarModelOptions(make)"), "the models come from the make");
  ok(body.includes("setOptions("), "a new make replaces them");
  ok(body.includes("refreshConditionalFields()"), "the other inputs follow");
  ok(body.includes("REQUEST_OTHER_MODEL"), "the portal's 'other' model is recognised");
  ok(body.includes("refreshRequiredMarks()"), "the required marks follow the mode");
});

check("a red-marked field loses its border on the next interaction", () => {
  const body = functionBody("buildRequestForm");
  ok(
    body.includes('field.addEventListener("input", () => setInvalid(definition.key, false))'),
    "typing in a marked field does not clear its border"
  );
  ok(
    body.includes('field.addEventListener("change", () => setInvalid(definition.key, false))'),
    "choosing a marked select/date does not clear its border"
  );
  ok(
    /fieldNodes\[definition\.key\] = field;[\s\S]{0,400}field\.addEventListener/.test(body),
    "the listener must be on the field wrapper so inner date/picker inputs bubble through it"
  );
  ok(
    functionBody("setInvalid").includes('classList.toggle("is-invalid", invalid)'),
    "is-invalid is the red border class"
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
