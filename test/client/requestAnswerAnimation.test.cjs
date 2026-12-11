"use strict";

// Node test for the way a request card CHANGES on the board: it must not blink.
//
// The entrance animation a card has when it first appears is left alone. What a
// live update (the office answered, a claim, a status change, the periodic
// re-read) must NOT do is replay that entrance on the cards already on screen -
// and a background refresh must not repaint the whole page. What changed is
// carried by the card's own state: the unread ring, the claim pill, the status.
// The arrival pulse that was added for an answer is gone.
//
// RequestsPage.js is a whole page (DOM, socket, printing), so the paths are
// checked on the REAL source and stylesheet, the way the other UI tests in this
// suite do for code that cannot run without a browser.
//
// Run with:  node test/client/requestAnswerAnimation.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE = fs
  .readFileSync(path.join(ROOT, "renderer", "RequestsPage", "RequestsPage.js"), "utf8")
  .replace(/\r\n/g, "\n");
const CSS = fs
  .readFileSync(path.join(ROOT, "renderer", "RequestsPage", "RequestsPage.css"), "utf8")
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

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = SOURCE.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return SOURCE.slice(start, end + 2);
}

// ---------------------------------------------------------------------------
// The entrance animation stays (it is not ours to remove); only an update must
// not replay it on the whole board.
// ---------------------------------------------------------------------------

check("an entrance animation is kept, but not replayed on a change", () => {
  // The pre-existing entrance stays: a card enters once, when it first appears.
  ok(/\.request-card \{[^}]*animation: card-in/m.test(CSS), "the card enters with card-in");
  ok(/@keyframes card-in/.test(CSS), "the entrance keyframes exist");
  ok(
    /\.request-cards \.request-card:nth-child\(n \+ 7\) \{ animation-delay: 240ms; \}/.test(
      CSS
    ),
    "the cards still arrive one after another"
  );

  // The arrival pulse added today is gone.
  ok(!CSS.includes("request-answer-in"), "the answer-arrival keyframes are gone");
  ok(!/\.is-answer-arrived/.test(CSS), "and nothing styles an arrival");
  ok(!SOURCE.includes("is-answer-arrived"), "no code refers to the arrival class");
  ok(!SOURCE.includes("pulseIds"), "the targeted-pulse plumbing is gone");
  const card = functionBody("requestCard");
  ok(!card.includes("is-answer-arrived"), "a card never carries an arrival class");

  // Only the cards that were already on the board are stopped; a new card keeps
  // its entrance.
  ok(card.includes("shownIds instanceof Set"), "the already-shown cards are known");
  ok(card.includes('card.style.animation = "none"'), "and are stopped on the node itself");
  const container = functionBody("cardsContainer");
  ok(container.includes('getElementById("RequestCardsHost")'), "the current board is read");
  ok(container.includes("querySelectorAll"), "for the cards already on it");
  ok(container.includes("requestCard(request, shownIds)"), "which are handed to every card");
});

check("the board redraws only the cards", () => {
  const refresh = functionBody("refreshCards");
  ok(refresh.includes('getElementById("RequestCardsHost")'), "the card host is found");
  ok(refresh.includes("host.replaceWith(cardsContainer())"), "and only it is replaced");
  const upsert = functionBody("upsertRequest");
  ok(upsert.includes("refreshCards()"), "an update redraws the cards");
  ok(!upsert.includes("pulse"), "with no arrival to announce");
});

check("a background refresh does not repaint the page", () => {
  const load = functionBody("loadRequests");
  ok(load.includes("if (options.silent)"), "the silent path is its own branch");
  ok(load.includes("refreshCards()"), "it redraws the cards");
  ok(load.includes("updateCountChip()"), "and the heading's count");
  ok(
    /if \(options\.silent\)[\s\S]*refreshCards\(\)[\s\S]*else \{\s*render\(\)/.test(load),
    "only a first load (or a retry) paints the whole page"
  );
});

check("the count chip survives a redraw", () => {
  const render = functionBody("render");
  ok(render.includes('id: "RequestCountChip"'), "the chip has an id");
  const update = functionBody("updateCountChip");
  ok(update.includes('getElementById("RequestCountChip")'), "and can be found again");
  ok(update.includes("countChipText()"), "its value comes from the fresh counts");
  const count = functionBody("countChipCount");
  ok(count.includes("state.counts.pending"), "the Ongoing tab counts pending");
  ok(count.includes("state.counts.finished"), "the Finished tab counts finished");
});

// ---------------------------------------------------------------------------
// The state still says what changed
// ---------------------------------------------------------------------------

check("an unread answer is still marked, without motion", () => {
  ok(
    /\.request-card\.has-unread-office-message \{[^}]*border-color: rgba\(109, 141, 255, 0\.85\)/.test(
      CSS
    ),
    "the card is outlined"
  );
  ok(
    /\.request-card\.has-unread-office-message \{[^}]*background: linear-gradient/.test(CSS),
    "and tinted"
  );
  ok(
    /\.request-card\.has-unread-office-message::before \{[^}]*background: var\(--accent\)/.test(CSS),
    "its edge turns accent"
  );
  const unread = CSS.indexOf(".request-card.has-unread-office-message {");
  ok(unread > CSS.indexOf(".request-card.is-approved {"), "declared after the statuses");
});

check("a claimed request is marked in the header", () => {
  const card = functionBody("requestCard");
  ok(card.includes("requestClaimedByOffice(request)"), "the office's lease is asked");
  ok(card.includes('class: "request-card-claim"'), "the card carries a claim pill");
  ok(
    card.indexOf('class: "request-card-claim"') < card.indexOf("open.appendChild(top)"),
    "that sits in the card's top row, where it is read first"
  );
  ok(!card.includes("Why nothing on this card"), "not as a second line below the facts");
  ok(/\.request-card-claim \{/.test(CSS), "and it has its own quiet style");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
