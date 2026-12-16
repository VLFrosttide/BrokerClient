"use strict";

// Node test: the Settings tab (renderer/SettingsPage) and the print zoom setup
// window (renderer/ZoomPage, src/zoomWindow.js).
//
// These two are where a broker fixes printing, so the wiring has to be exact:
//   * the tab is a page the window may load, drawn by the shared pill nav, and
//     the window still has NO menu bar;
//   * the reset goes through the bridge (never a hand-written file), asks first,
//     and every failure is shown on screen;
//   * the setup window shows the preview PDF over the paper, and only that
//     window may save a zoom.
//
// Run with:  node test/client/settingsPage.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8").replace(/\r\n/g, "\n");

const PAGE_JS = read("renderer/SettingsPage/SettingsPage.js");
const PAGE_HTML = read("renderer/SettingsPage/SettingsPage.html");
const PAGE_CSS = read("renderer/SettingsPage/SettingsPage.css");
const ZOOM_JS = read("renderer/ZoomPage/ZoomPage.js");
const ZOOM_HTML = read("renderer/ZoomPage/ZoomPage.html");
const ZOOM_WINDOW = read("src/zoomWindow.js");
const APP_SHELL = read("renderer/appShell.js");
const CONFIG = read("src/config.js");
const COMMON = read("renderer/common.js");
const MAIN = read("src/main.js");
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
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

/** The body of one function; a top-level `}` in column 0 closes it. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  ok(start >= 0, `function ${name} not found`);
  const end = source.indexOf("\n}", start);
  ok(end >= 0, `function ${name} is not closed`);
  return source.slice(start, end + 2);
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "m").exec(css);
  return match ? match[1] : "";
}

/** One dictionary (en / bg / tr) of renderer/common.js. */
function dictionary(lang) {
  const start = COMMON.indexOf(`  ${lang}: {`);
  ok(start >= 0, `the ${lang} dictionary is missing`);
  const end = COMMON.indexOf("\n  },", start);
  return COMMON.slice(start, end);
}

// ---------------------------------------------------------------------------
// A fifth tab, and no menu bar
// ---------------------------------------------------------------------------

check("the window is allowed to load the page", () => {
  ok(
    /"renderer\/SettingsPage\/SettingsPage\.html"/.test(CONFIG),
    "it is in ALLOWED_PAGES in src/config.js"
  );
});

check("the tab is in the shared navigation, not one page's copy", () => {
  ok(
    /settings:\s*"renderer\/SettingsPage\/SettingsPage\.html"/.test(APP_SHELL),
    "the page is registered in BROKER_PAGES"
  );
  const items = APP_SHELL.slice(
    APP_SHELL.indexOf("const BROKER_NAV_ITEMS"),
    APP_SHELL.indexOf("// The last unread count")
  );
  ok(/key: "settings"/.test(items), "there is no settings tab");
  ok(/labelKey: "nav\.settings"/.test(items), "it has no label key of its own");
});

check("the client still has no menu bar", () => {
  // The reset lives in the Settings tab, not in a menu: the window keeps its own
  // header and the native menu stays hidden.
  ok(/Menu\.setApplicationMenu\(null\)/.test(MAIN), "a menu bar is set now");
});

check("the tab label and its strings exist in every language", () => {
  for (const key of [
    "nav.settings",
    "settings.title",
    "settings.printer",
    "settings.zoomReset",
    "settings.zoomResetConfirm",
    "settings.diagTitle",
    "settings.diagHint",
    "settings.zoomSetHintMoved",
    "zoom.title",
    "zoom.save",
    "zoom.saveFailed",
    "zoom.center",
    "zoom.centred",
    "zoom.offset",
    "requests.zoomRequired",
  ]) {
    const pattern = new RegExp(`"${key.replace(/\./g, "\\.")}":`);
    for (const lang of ["en", "bg", "tr"]) {
      ok(pattern.test(dictionary(lang)), `${key} is missing from ${lang}`);
    }
  }
});

check("the page belongs to the window's pages", () => {
  ok(/<nav id="Nav" class="nav-pills"><\/nav>/.test(PAGE_HTML), "it draws the pills");
  ok(/data-i18n="logout"/.test(PAGE_HTML), "and the logout button");
  ok(/<script src="SettingsPage\.js" defer><\/script>/.test(PAGE_HTML), "and its own script");
  ok(/<link rel="stylesheet" href="\.\.\/app\.css" \/>/.test(PAGE_HTML), "and the shared look");
});

check("the page highlights its own pill", () => {
  ok(
    /renderBrokerNav\(Nav, "settings"\)/.test(functionBody(PAGE_JS, "renderNav")),
    "the settings pill is not marked active"
  );
});

// ---------------------------------------------------------------------------
// A page and the preload's globals
// ---------------------------------------------------------------------------

check("a page never declares `bridge` (the preload owns that global)", () => {
  // contextBridge.exposeInMainWorld("bridge", …) defines a NON-configurable
  // window.bridge, so a top-level `const bridge` / `function bridge()` in a page
  // is a SyntaxError and the whole page script silently never runs.
  for (const [name, source] of [
    ["SettingsPage.js", PAGE_JS],
    ["ZoomPage.js", ZOOM_JS],
  ]) {
    ok(
      !/^(?:const|let|var|function)\s+bridge\b/m.test(source),
      `${name} declares \`bridge\`, which window.bridge already is`
    );
  }
});

// ---------------------------------------------------------------------------
// The reset, and the zoom it forgets
// ---------------------------------------------------------------------------

check("the reset goes through the main process, never a hand-written file", () => {
  const reset = functionBody(PAGE_JS, "resetZoom");
  ok(reset.includes("PrintZoomReset("), "the page writes the store itself");
  ok(/appConfirm\(/.test(reset), "the reset happens without asking first");
  ok(!/localStorage\.setItem/.test(PAGE_JS), "the zoom is stored in the window");
  ok(/window\.bridge/.test(PAGE_JS), "the bridge is not used at all");
});

check("the page says what is set and what is not", () => {
  ok(/placementOf\(/.test(PAGE_JS), "the stored calibration is never looked up");
  ok(/settings\.zoomNotSet/.test(PAGE_JS), "an unset zoom is not explained");
  ok(/settings\.zoomSetHint/.test(PAGE_JS), "a set zoom is not explained");
  // A page that was moved off the centre says so: the position is part of the
  // calibration, so hiding it would make a printer look wrong for no reason.
  ok(/settings\.zoomSetHintMoved/.test(PAGE_JS), "a moved page is not described");
  ok(/signedOffset\(/.test(PAGE_JS), "the direction of the move is never shown");
  ok(/types/.test(PAGE_JS), "the series list is ignored");
});

check("the page reads the printer and the paper, not a guess", () => {
  ok(/PrintSettings\(/.test(PAGE_JS), "the printer is never asked for");
  ok(/state\.paper/.test(PAGE_JS), "the paper is not shown");
});

check("only what is not ready waits: it is blurred under a spinner", () => {
  // The page is drawn at once; the paper is a second, slow call (PrintPaper)
  // and sits blurred under a spinner until it answers.
  ok(/function withPending\(/.test(PAGE_JS), "there is no pending wrapper");
  ok(/settings-pending-wrap/.test(PAGE_JS), "nothing is marked pending");
  ok(/settings-spinner/.test(PAGE_JS), "there is no spinner");
  ok(/PrintPaper\(/.test(PAGE_JS), "the paper is not read separately");
  ok(/paperPending/.test(PAGE_JS), "the slow value is not told apart");
  ok(/function paperRow\(/.test(PAGE_JS), "the paper has no row of its own");
  ok(
    /filter:\s*blur\(/.test(ruleBody(PAGE_CSS, ".settings-pending")),
    "the pending block is not blurred"
  );
  ok(
    /animation:/.test(ruleBody(PAGE_CSS, ".settings-spinner")),
    "the spinner does not move"
  );
});

// ---------------------------------------------------------------------------
// Errors are on the screen
// ---------------------------------------------------------------------------

check("a failure is shown in the page, with its reason", () => {
  ok(/function errorNotice\(/.test(PAGE_JS), "there is no error notice");
  ok(/function errorCard\(/.test(PAGE_JS), "there is no error card with a retry");
  ok(/state\.actionError/.test(PAGE_JS), "a failed action leaves no trace");
  ok(/toast\(state\.actionError, "error"\)/.test(PAGE_JS), "a failed action shows no toast");
  for (const key of [
    "settings.loadFailed",
    "settings.zoomResetFailed",
    "settings.diagFailed",
    "settings.zoomStoreProblem",
  ]) {
    ok(new RegExp(`t\\("${key.replace(/\./g, "\\.")}"\\)`).test(PAGE_JS), `${key} is never used`);
  }
  ok(/role: "alert"/.test(PAGE_JS), "the error is not announced");
  ok(
    /rgba\(255|var\(--danger\)/.test(ruleBody(PAGE_CSS, ".settings-error")),
    "the error has no colour of its own"
  );
  ok(
    /rgba\(229, 83, 75|var\(--danger\)|#ffb4af/.test(ruleBody(PAGE_CSS, ".settings-empty.error")),
    "the error card has no look"
  );
});

check("the diagnostics can be collected by hand, and found", () => {
  ok(/DiagnosticsCollect\(/.test(PAGE_JS), "the button does nothing");
  ok(/DiagnosticsReveal\(/.test(PAGE_JS), "the folder cannot be opened");
  ok(/settings\.diagHint/.test(PAGE_JS), "what the file contains is never said");
});

check("the reset is only offered when a zoom is saved", () => {
  const section = functionBody(PAGE_JS, "printSection");
  ok(
    /const saved = Boolean\(placed && Number\(placed\.zoom\) > 0\)/.test(section),
    "the button does not check that a calibration is saved"
  );
  ok(
    /reset\.disabled = !saved \|\| state\.busy/.test(section),
    "a button with nothing to reset stays clickable"
  );
  ok(/if \(saved\) reset\.title/.test(section), "an empty row promises a reset it cannot do");
  ok(/if \(!saved\) return;/.test(section), "a click on an empty row still resets");
  // ... and the action refuses on its own, whatever the row says.
  const action = functionBody(PAGE_JS, "resetZoom");
  ok(
    /if \(!placed \|\| !\(Number\(placed\.zoom\) > 0\)\) return;/.test(action),
    "the action resets a series that has nothing saved"
  );
});

check("a button that cannot be pressed looks like it", () => {
  // `button.secondary` is declared AFTER `button:disabled` in app.css and paints
  // its own colours over it, so the disabled "Reset zoom" looked pressable - the
  // one thing a button that cannot be pressed must not do.
  const start = APP_CSS.indexOf("button.secondary:disabled");
  ok(start >= 0, "a disabled secondary button keeps the look of an enabled one");
  const block = APP_CSS.slice(start, APP_CSS.indexOf("}", start));
  ok(/background/.test(block) && /color/.test(block), "the disabled button keeps its normal colours");
  ok(/cursor:\s*not-allowed/.test(block), "the pointer does not say it is inactive");
  ok(/opacity/.test(block), "nothing marks it as inactive");
});

// ---------------------------------------------------------------------------
// The zoom setup window
// ---------------------------------------------------------------------------

check("the setup window shows the preview over the sheet", () => {
  ok(/<iframe id="ZoomPreview"/.test(ZOOM_HTML), "the preview is not shown");
  ok(/id="ZoomRange"[^>]*type="range"/.test(ZOOM_HTML), "there is no zoom slider");
  ok(/id="ZoomRange"[^>]*max="150"/.test(ZOOM_HTML), "the slider stops at 100 %");
  ok(/id="ZoomSave"/.test(ZOOM_HTML) && /id="ZoomCancel"/.test(ZOOM_HTML), "no buttons");
  ok(/id="ZoomCenter"/.test(ZOOM_HTML), "there is no way back to the centre");
  ok(/id="ZoomOffset"/.test(ZOOM_HTML), "the position is never shown");
  ok(/id="ZoomStage"[^>]*tabindex="0"/.test(ZOOM_HTML), "the sheet cannot be reached by keyboard");
  ok(/frame-src file:/.test(ZOOM_HTML), "the preview PDF is refused by the policy");
  ok(ruleBody(read("renderer/ZoomPage/ZoomPage.css"), ".zoom-sheet").includes("aspect-ratio"), "the sheet has no proportions");
});

check("the whole sheet area is draggable, and nothing is selectable", () => {
  const css = read("renderer/ZoomPage/ZoomPage.css");
  // The PDF viewer frame used to swallow the pointer, so only the strip around
  // it could be grabbed: the frame and the sheet refuse the pointer now, and the
  // stage - the whole area - takes it.
  ok(/pointer-events:\s*none/.test(ruleBody(css, ".zoom-sheet iframe")), "the PDF viewer swallows the drag");
  ok(/pointer-events:\s*none/.test(ruleBody(css, ".zoom-sheet")), "the sheet itself blocks the stage");
  ok(/cursor:\s*grab/.test(ruleBody(css, ".zoom-stage")), "the drag area does not look draggable");
  ok(/cursor:\s*grabbing/.test(ruleBody(css, ".zoom-stage.is-dragging")), "no grabbing cursor while dragging");
  ok(/user-select:\s*none/.test(ruleBody(css, "#ZoomApp")), "the window's text is still selectable");
  ok(/user-select:\s*none/.test(ruleBody(css, ".zoom-sheet iframe")), "the document's text is still selectable");
  // The handlers are on the stage, not on the sheet.
  ok(/ZoomStage\.addEventListener\("pointerdown"/.test(ZOOM_JS), "the drag starts on the sheet again");
  ok(/ZoomStage\.addEventListener\("pointermove"/.test(ZOOM_JS), "the drag does not follow the pointer");
  ok(/ZoomStage\.setPointerCapture/.test(ZOOM_JS), "the drag is lost as soon as the pointer leaves the stage");
  ok(
    /ZoomStage\.classList\.add\("is-dragging"\)/.test(ZOOM_JS),
    "the stage does not show that it is being dragged"
  );
  // ... and the movement is still measured against the paper.
  ok(/ZoomSheet\.getBoundingClientRect\(\)/.test(ZOOM_JS), "the gesture is not measured against the sheet");
});

// ---------------------------------------------------------------------------
// Changing the picture without blinking
// ---------------------------------------------------------------------------

check("a new preview is swapped in, not faded over the old one", () => {
  const css = read("renderer/ZoomPage/ZoomPage.css");
  // Two frames, one visible: the viewer paints blank while it loads a document,
  // so the next preview is built in the hidden frame and swapped in when ready.
  ok(/id="ZoomPreview"/.test(ZOOM_HTML), "the visible frame is gone");
  ok(/id="ZoomPreviewNext"/.test(ZOOM_HTML), "there is no frame to build the next preview in");
  ok(/class="zoom-page is-visible"/.test(ZOOM_HTML), "the first frame does not start visible");
  ok(/opacity:\s*0/.test(ruleBody(css, ".zoom-sheet iframe")), "the hidden frame would be painted");
  ok(/opacity:\s*1/.test(ruleBody(css, ".zoom-sheet iframe.is-visible")), "the visible frame has no look");
  // A fade would superimpose the scaled copy over the crisp one for its duration.
  ok(!/transition:\s*opacity/.test(css), "the two pictures are blended into each other");

  ok(/const frames = \[/.test(ZOOM_JS), "the two frames are not paired");
  ok(/function incomingFrame\(/.test(ZOOM_JS), "there is no frame to build into");
  ok(/classList\.add\("is-visible"\)/.test(ZOOM_JS), "the new preview is never shown");
  ok(/function showPreview\(/.test(ZOOM_JS), "the swap is not in one place");
  ok(/incoming\.src = result\.preview/.test(ZOOM_JS), "the new preview is loaded into the visible frame");
  ok(/addEventListener\("load", painted\)/.test(ZOOM_JS), "the swap does not wait for the picture");
  // `load` fires when the viewer page exists, ~250 ms before it has drawn the
  // document: swapping then is the blank flash.
  ok(/PREVIEW_PAINT_MS/.test(ZOOM_JS), "the swap happens before the viewer has drawn anything");
  ok(/setTimeout\(swap, PREVIEW_PAINT_MS\)/.test(ZOOM_JS), "nothing waits for the paint");
  ok(/cancelSwap/.test(ZOOM_JS), "two builds can race for one frame");
  ok(/PREVIEW_LOAD_FALLBACK_MS/.test(ZOOM_JS), "a silent viewer would keep the old picture for ever");
  ok(/latestResult/.test(ZOOM_JS), "an older preview can overwrite a newer one");
});

check("a drag never rebuilds the document", () => {
  // The offset is a CSS transform; only the zoom goes through pdf-lib. That is
  // what makes dragging smooth rather than a redraw per release.
  const drag = functionBody(ZOOM_JS, "endDrag");
  ok(!/schedulePreview/.test(drag), "letting go of the page rebuilds it");
  const offset = functionBody(ZOOM_JS, "setOffset");
  ok(!/schedulePreview/.test(offset), "moving the page rebuilds it");
  ok(/applyTransform\(\)/.test(offset), "moving the page changes nothing on screen");
  ok(/applyTransform\(\)/.test(functionBody(ZOOM_JS, "centreLayout")), "re-centring changes nothing on screen");
  const apply = functionBody(ZOOM_JS, "applyTransform");
  ok(/translate\(/.test(apply), "the transform no longer moves the page");
  ok(/visibleFrame\(\)/.test(apply), "the transform is not applied to the visible preview");
});

check("the zoom is applied at once and only re-rendered afterwards", () => {
  // Same trick as the drag: the frame is the page fitted to the sheet, so a CSS
  // scale shows a zoom immediately; the rebuild only makes it crisp.
  const apply = functionBody(ZOOM_JS, "applyTransform");
  ok(/scale\(/.test(apply), "the zoom is not applied to the screen");
  ok(/baked\.zoom/.test(apply), "the scale ignores what the preview already shows");
  ok(/layout\.zoom/.test(apply), "the scale ignores the zoom the broker set");
  // The outgoing frame keeps the transform it was shown at while it fades out.
  ok(!/for \(const frame of frames\)/.test(apply), "the fading frame is reset mid-fade");

  const slider = ZOOM_JS.slice(ZOOM_JS.indexOf('ZoomRange.addEventListener("input"'));
  const handler = slider.slice(0, slider.indexOf("});"));
  ok(/applyTransform\(\)/.test(handler), "the slider does not resize the page until it is rebuilt");
  ok(
    handler.indexOf("applyTransform()") < handler.indexOf("schedulePreview()"),
    "the page is redrawn before it is resized"
  );
  ok(/layout\.zoom = readValue\(\)/.test(handler), "the slider does not set the zoom");
});

check("the page can be dragged, and put back", () => {
  ok(/pointerdown/.test(ZOOM_JS) && /pointermove/.test(ZOOM_JS), "the sheet is not draggable");
  ok(/lostpointercapture/.test(ZOOM_JS), "a drag that leaves the window never ends");
  ok(/setPointerCapture/.test(ZOOM_JS), "the drag is lost as soon as the pointer leaves the sheet");
  ok(/function centreLayout\(/.test(ZOOM_JS), "there is no re-centre");
  ok(/ZoomCenter\.addEventListener\("click", \(\) => centreLayout\(\)\)/.test(ZOOM_JS), "the button does nothing");
  ok(/function clampOffset\(/.test(ZOOM_JS), "the page can be dragged off the sheet for good");
  ok(/ArrowRight|ArrowLeft/.test(ZOOM_JS), "the position cannot be nudged from the keyboard");
  // The move is immediate (a transform) and nothing is redrawn for it.
  ok(/function applyTransform\(/.test(ZOOM_JS), "the drag does not move anything on screen");
  ok(/baked\.dx/.test(ZOOM_JS), "the transform ignores what the preview already contains");
  ok(/position: absolute/.test(ruleBody(read("renderer/ZoomPage/ZoomPage.css"), ".zoom-sheet iframe")), "the dragging page would move the sheet");
});

check("the window sends the whole calibration, not just the zoom", () => {
  ok(/ZoomSave\(\{\s*\n?\s*zoom:/.test(ZOOM_JS), "the save carries only a zoom");
  ok(/dx: layout\.dx/.test(ZOOM_JS) && /dy: layout\.dy/.test(ZOOM_JS), "the position is never sent");
  ok(/ZoomPreview\(\{\s*\n?\s*zoom:/.test(ZOOM_JS), "the preview is not rebuilt from the layout");
  ok(/maxOffset/.test(ZOOM_JS), "the page window does not know its own limits");
});

check("the window talks to the main process for everything", () => {
  ok(/ZoomSetup\(\)/.test(ZOOM_JS), "the window never asks what it is showing");
  ok(/ZoomPreview\(/.test(ZOOM_JS), "the slider never rebuilds the preview");
  ok(/ZoomSave\(/.test(ZOOM_JS), "the zoom cannot be saved");
  ok(/ZoomCancel\(/.test(ZOOM_JS), "the window cannot be cancelled");
  ok(/function showError\(/.test(ZOOM_JS), "a failure has nowhere to go");
  ok(/zoom\.previewFailed/.test(ZOOM_JS), "a failed preview is silent");
  ok(/zoom\.saveFailed/.test(ZOOM_JS), "a failed save is silent");
  ok(/zoom\.setupFailed/.test(ZOOM_JS), "a window that could not be prepared is silent");
});

check("only the setup window may write a zoom", () => {
  ok(/function zoomSessionFor/.test(ZOOM_WINDOW), "any window may write the store");
  ok(
    /webContents\.id === webContents\.id|win\.webContents\.id === webContents\.id/.test(ZOOM_WINDOW),
    "the session is not tied to the window that asked"
  );
  ok(/is not a zoom setup window/.test(ZOOM_WINDOW), "a foreign window is not refused");
  ok(/fs\.rmSync\(current\.dir/.test(ZOOM_WINDOW), "the preview files are left on disk");
  ok(/clearZoomTemp/.test(ZOOM_WINDOW), "a killed run leaves its previews behind");
});

check("the preview is built on the printer's paper", () => {
  ok(/from "\.\/printPreview\.js"/.test(ZOOM_WINDOW), "the preview builder is not used");
  ok(/paper: options\.paper/.test(ZOOM_WINDOW), "the window does not keep the paper");
  ok(
    /buildPreview\(current\.bytes, \{\s*scale: layout\.zoom \/ 100,[\s\S]{0,120}?offset: \{ dx: layout\.dx, dy: layout\.dy \}/.test(
      ZOOM_WINDOW
    ),
    "a new zoom and position are not rebuilt on the paper"
  );
  ok(/previewUrl\(/.test(ZOOM_WINDOW) && /view=Fit/.test(ZOOM_WINDOW), "the page is not fitted to its box");
});

check("the auto-print choice lives in Settings, and is per computer", () => {
  const section = functionBody(PAGE_JS, "requestsSection");
  ok(section.includes("autoPrintEnabled()"), "the stored choice is read");
  ok(section.includes("setAutoPrintEnabled("), "and written");
  ok(section.includes("AutoPrintSetting"), "the switch has an id");
  for (const key of [
    "settings.requestsTitle",
    "settings.requestsHint",
    "settings.autoPrint",
    "settings.autoPrintHint",
    "settings.autoPrintOn",
    "settings.autoPrintOff",
  ]) {
    for (const lang of ["en", "bg", "tr"]) {
      ok(dictionary(lang).includes(`"${key}"`), `${key} is missing from ${lang}`);
    }
  }
  ok(
    /Content\.appendChild\(requestsSection\(\)\)/.test(functionBody(PAGE_JS, "render")),
    "the section is drawn"
  );
});

check("the board header carries the mode switch, not the print switch", () => {
  const page = read("renderer/RequestsPage/RequestsPage.html");
  ok(page.includes('id="RequestModeButton"'), "the mode switch is in the header");
  ok(!page.includes("AutoPrintInput"), "the print toggle left the header");
  const js = read("renderer/RequestsPage/RequestsPage.js");
  ok(js.includes("readRequestMode()"), "the board reads the saved mode");
  ok(js.includes("storeRequestMode("), "and writes the new one");
  ok(!js.includes("localStorage.setItem(AUTO_PRINT_KEY"), "the board no longer writes the print choice");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
