"use strict";

// The print zoom setup window (src/zoomWindow.js opens it, on the first print of
// a document of a calibrated series).
//
// The job is small: show what the main process built (the document's content at
// the current zoom over a blank sheet of the printer's paper), let the broker set
// the zoom AND drag the page to where it belongs, and hand both numbers back.
//
// Dragging is instant: the preview frame is moved with a CSS transform while the
// pointer is down (the sheet clips it, exactly as the printer will), and the PDF
// with the offset baked in is rebuilt when the pointer is released. The transform
// is always the DIFFERENCE between what is on screen and what the last built
// preview already contains, so a second nudge never doubles a shift.
//
// Everything that can fail is SAID HERE, in the window: if the preview cannot be
// rebuilt or the calibration cannot be saved, the reason stays on screen with the
// broker's values untouched - they do not lose the position they just found and
// they are never left with a blank window and no explanation.

const ZoomRange = document.getElementById("ZoomRange");
const ZoomValue = document.getElementById("ZoomValue");
const ZoomOffset = document.getElementById("ZoomOffset");
const ZoomSub = document.getElementById("ZoomSub");
const ZoomSave = document.getElementById("ZoomSave");
const ZoomCancel = document.getElementById("ZoomCancel");
const ZoomCenter = document.getElementById("ZoomCenter");
const ZoomSheet = document.getElementById("ZoomSheet");
const ZoomStage = document.getElementById("ZoomStage");
const ZoomPreview = document.getElementById("ZoomPreview");
const ZoomPreviewNext = document.getElementById("ZoomPreviewNext");
const ZoomError = document.getElementById("ZoomError");
const ZoomHint = document.getElementById("ZoomHint");

// Two frames, one visible: the PDF viewer paints nothing while it loads a
// document, and that blank is the blink. The next preview is loaded into the
// hidden frame and swapped in - with a short cross-fade - only once it is ready.
const frames = [ZoomPreview, ZoomPreviewNext];
let visibleIndex = 0;

function visibleFrame() {
  return frames[visibleIndex];
}

function incomingFrame() {
  return frames[1 - visibleIndex];
}

// The preview is rebuilt by pdf-lib in the main process, which takes a moment on
// a big document; the layout is read this long after the broker stops moving it,
// so dragging does not queue a rebuild per pixel. Neither a drag nor a zoom waits
// for it: both are on screen already (a CSS transform), so this only decides when
// the crisply rendered copy replaces the scaled one.
const PREVIEW_DEBOUNCE_MS = 200;
// THE BLINK: a frame's `load` fires when the viewer page exists, ~250 ms BEFORE it
// has drawn the document (measured for the print pipeline - src/print.js: "the
// plugin is attached before the document's size is known"). Swapping in a frame
// that has not painted shows its blank page, which is exactly the flash after a
// zoom. So the swap waits this long after `load`; the sheet already shows the new
// zoom, scaled, so the wait costs nothing.
const PREVIEW_PAINT_MS = 450;
// A viewer that never reports at all must not leave the old picture up for ever.
const PREVIEW_LOAD_FALLBACK_MS = 2500;

// NOT the bare word "bridge": the preload exposes window.bridge as a
// non-configurable global, and a top-level const of that name in a page collides
// with it (SyntaxError, and the whole page script never runs).
const ZoomBridge = window.bridge || null;

// What the broker wants (zoom + where the page sits, in percent of the sheet);
// what the preview on screen already contains; and the rebuild sequence number.
let layout = { zoom: 100, dx: 0, dy: 0 };
let baked = { zoom: 100, dx: 0, dy: 0 };
let maxOffset = 50;
// The paper's own proportions, so the sheet on screen is the sheet in the tray.
let paperRatio = 210 / 297;
let previewSeq = 0;
let latestResult = null;
let pendingPreview = null;
let cancelSwap = null;
let dragging = null;
let saving = false;

/** One failure, on screen, with its reason. */
function showError(message) {
  ZoomError.textContent = String(message || "");
  ZoomError.hidden = !ZoomError.textContent;
}

function hideError() {
  ZoomError.textContent = "";
  ZoomError.hidden = true;
}

/** The bridge is missing or the window was opened by hand: nothing to set up. */
function unavailable() {
  showError(t("zoom.notAvailable"));
  ZoomRange.disabled = true;
  ZoomSave.disabled = true;
  ZoomCenter.disabled = true;
  ZoomCancel.addEventListener("click", () => window.close());
}

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function clampOffset(value) {
  return round1(Math.min(maxOffset, Math.max(-maxOffset, Number(value) || 0)));
}

function signed(value) {
  return `${value > 0 ? "+" : ""}${value}`;
}

function readValue() {
  const value = Number(ZoomRange.value);
  return Number.isFinite(value) ? value : 100;
}

/** The zoom and the position, as the two readouts show them. */
function paintLayout() {
  // `<output>` is labelled by its text: setting `.value` would replace the label
  // with a bare number (the element reflects its own text content).
  ZoomValue.textContent = `${layout.zoom} %`;
  const moved = round1(layout.dx) !== 0 || round1(layout.dy) !== 0;
  ZoomOffset.textContent = moved
    ? fmt(t("zoom.offset"), { x: signed(round1(layout.dx)), y: signed(round1(layout.dy)) })
    : t("zoom.centred");
  ZoomOffset.classList.toggle("is-centred", !moved);
}

/**
 * How far (and how large) the preview must be drawn to show the layout the
 * broker is holding.
 *
 * The frame IS the sheet: its document is the page fitted to the paper, scaled
 * and moved exactly as the printer will draw it. So the difference between what
 * is on screen and what the last built preview already contains is a plain CSS
 * transform - a move, a scale, or both. Nothing has to be re-rendered to show a
 * change; the rebuild only makes it crisp again.
 *
 * Only the VISIBLE frame is touched: the other one may still be fading out with
 * the transform it was shown at, and clearing it would make it jump while it
 * disappears.
 */
function applyTransform() {
  const box = ZoomSheet.getBoundingClientRect();
  const x = ((layout.dx - baked.dx) / 100) * box.width;
  // The screen's y points down; the page is drawn with y up.
  const y = -((layout.dy - baked.dy) / 100) * box.height;
  // Scaling happens about the frame's centre, which is the sheet's centre and
  // the centre of the page drawn on it - the same point the built preview scales
  // about, so the two never disagree.
  const factor = baked.zoom > 0 ? layout.zoom / baked.zoom : 1;
  const scale = Math.abs(factor - 1) > 0.0005 ? ` scale(${factor.toFixed(4)})` : "";
  const transform =
    x || y || scale ? `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)${scale}` : "";
  visibleFrame().style.transform = transform;
}

/**
 * The sheet drawn at the paper's own proportions, as large as the window allows.
 *
 * The CSS aspect ratio alone cannot do this: `max-height` on a flex item clamps
 * the height without narrowing the width, and a squashed sheet makes the broker
 * judge the wrong edge - and the drag is a percentage of that edge.
 */
function fitSheet() {
  const stage = ZoomSheet.parentElement;
  if (!stage) return;
  const style = getComputedStyle(stage);
  const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  const hint = (ZoomHint.offsetHeight || 0) + 12;
  const availableWidth = Math.max(160, stage.clientWidth - padX);
  const availableHeight = Math.max(160, stage.clientHeight - padY - hint);
  const width = Math.max(120, Math.min(availableWidth, availableHeight * paperRatio));
  ZoomSheet.style.width = `${Math.round(width)}px`;
  ZoomSheet.style.height = `${Math.round(width / paperRatio)}px`;
  applyTransform();
}

/** Move the page on screen at once. No rebuild: the offset is the transform. */
function setOffset(dx, dy) {
  layout.dx = clampOffset(dx);
  layout.dy = clampOffset(dy);
  paintLayout();
  applyTransform();
}

/** Back to the middle of the sheet - the "I fudged it up" button. */
function centreLayout() {
  layout.dx = 0;
  layout.dy = 0;
  paintLayout();
  applyTransform();
}

/**
 * Put a freshly built preview on the sheet without a blink.
 *
 * The frame it was loaded into is still invisible; making it visible and the old
 * one invisible in the same task is one composited change, and the CSS fade
 * turns it into a transition from the old picture to the new one.
 */
function showPreview(incoming, result) {
  if (result !== latestResult) return; // a newer preview is already on its way
  baked = { zoom: result.zoom, dx: result.dx, dy: result.dy };
  incoming.style.transform = "";
  incoming.classList.add("is-visible");
  for (const frame of frames) {
    if (frame !== incoming) frame.classList.remove("is-visible");
  }
  visibleIndex = frames.indexOf(incoming);
  hideError();
  ZoomSheet.removeAttribute("aria-busy");
  applyTransform();
}

/** Ask the main process for the preview of this layout and fade it in. */
async function refreshPreview() {
  const seq = ++previewSeq;
  // A swap still waiting for its paint belongs to the previous build: drop it, so
  // two documents cannot race for the same frame.
  if (cancelSwap) {
    cancelSwap();
    cancelSwap = null;
  }
  try {
    const result = await ZoomBridge.ZoomPreview({
      zoom: layout.zoom,
      dx: layout.dx,
      dy: layout.dy,
    });
    if (!result || !result.ok) {
      ZoomSheet.removeAttribute("aria-busy");
      showError(
        fmt(t("zoom.previewFailed"), {
          reason: (result && result.error) || t("serverError"),
        })
      );
      return;
    }
    if (seq !== previewSeq) return; // a newer layout is already being built
    latestResult = result;
    const incoming = incomingFrame();
    let swapped = false;
    let paintTimer = null;
    const swap = () => {
      if (swapped) return;
      swapped = true;
      cancelSwap = null;
      clearTimeout(paintTimer);
      clearTimeout(fallback);
      incoming.removeEventListener("load", painted);
      showPreview(incoming, result);
    };
    // `load` is the viewer page arriving, not the document being drawn: give it
    // time to paint before it is put on screen, or the flash is back.
    const painted = () => {
      incoming.removeEventListener("load", painted);
      paintTimer = setTimeout(swap, PREVIEW_PAINT_MS);
    };
    const fallback = setTimeout(swap, PREVIEW_LOAD_FALLBACK_MS);
    cancelSwap = () => {
      clearTimeout(paintTimer);
      clearTimeout(fallback);
      incoming.removeEventListener("load", painted);
    };
    incoming.addEventListener("load", painted);
    // A new file each time (the viewer does not reload a document it already
    // has), so the frame is pointed at the new URL.
    incoming.src = result.preview;
  } catch (err) {
    ZoomSheet.removeAttribute("aria-busy");
    console.error("Could not refresh the zoom preview:", err);
    showError(fmt(t("zoom.previewFailed"), { reason: (err && err.message) || String(err) }));
  }
}

function schedulePreview() {
  ZoomSheet.setAttribute("aria-busy", "true");
  if (pendingPreview) clearTimeout(pendingPreview);
  pendingPreview = setTimeout(() => {
    pendingPreview = null;
    void refreshPreview();
  }, PREVIEW_DEBOUNCE_MS);
}

async function save() {
  if (saving) return;
  saving = true;
  ZoomSave.disabled = true;
  ZoomCancel.disabled = true;
  ZoomCenter.disabled = true;
  try {
    const result = await ZoomBridge.ZoomSave({
      zoom: readValue(),
      dx: layout.dx,
      dy: layout.dy,
    });
    if (!result || !result.ok) {
      // The window stays open with the broker's values: nothing is lost.
      showError(
        fmt(t("zoom.saveFailed"), { reason: (result && result.error) || t("serverError") })
      );
      saving = false;
      ZoomSave.disabled = false;
      ZoomCancel.disabled = false;
      ZoomCenter.disabled = false;
      return;
    }
    hideError();
    logEvent(
      "print",
      `print zoom set to ${result.zoom} %` +
        (result.dx || result.dy ? ` (offset ${result.dx} %, ${result.dy} %)` : "")
    );
    // main.js prints the waiting document and closes this window.
  } catch (err) {
    console.error("Could not save the print zoom:", err);
    showError(fmt(t("zoom.saveFailed"), { reason: (err && err.message) || String(err) }));
    saving = false;
    ZoomSave.disabled = false;
    ZoomCancel.disabled = false;
    ZoomCenter.disabled = false;
  }
}

async function cancel() {
  try {
    await ZoomBridge.ZoomCancel();
  } catch (err) {
    console.error("Could not close the zoom window:", err);
    window.close();
  }
}

// ---------------------------------------------------------------------------
// Dragging the page on the sheet
// ---------------------------------------------------------------------------
// The pointer is taken by the STAGE, not by the sheet: the preview is a PDF
// viewer frame, which swallows the pointer (that is why only the strip around it
// could be grabbed before), and the paper is not interactive here anyway - no
// text is meant to be selected in this window. The sheet's own box is still what
// the movement is measured against, because the sheet is the paper.

function startDrag(event) {
  if (saving || event.button !== 0) return;
  if (event.target.closest && event.target.closest("button, input, output")) return;
  const box = ZoomSheet.getBoundingClientRect();
  if (!box.width || !box.height) return;
  try {
    ZoomStage.setPointerCapture(event.pointerId);
  } catch {
    // a pointer that is already gone: the move handler simply never fires
  }
  dragging = {
    pointerId: event.pointerId,
    fromX: event.clientX,
    fromY: event.clientY,
    dx: layout.dx,
    dy: layout.dy,
    width: box.width,
    height: box.height,
  };
  ZoomStage.classList.add("is-dragging");
  ZoomStage.focus({ preventScroll: true });
  event.preventDefault();
}

function moveDrag(event) {
  if (!dragging || event.pointerId !== dragging.pointerId) return;
  // A fraction of the SHEET, which is what the store keeps: the same gesture
  // means the same place on the paper at any window size.
  const dx = dragging.dx + ((event.clientX - dragging.fromX) / dragging.width) * 100;
  const dy = dragging.dy - ((event.clientY - dragging.fromY) / dragging.height) * 100;
  setOffset(dx, dy);
  event.preventDefault();
}

function endDrag(event) {
  if (!dragging || (event && event.pointerId !== dragging.pointerId)) return;
  dragging = null;
  ZoomStage.classList.remove("is-dragging");
  // Nothing is rebuilt here: the offset lives in the CSS transform until the zoom
  // changes, so the sheet does not blink at the end of every drag.
}

/** Arrow keys nudge the page; Shift moves it five times as far. */
function nudge(event) {
  const step = event.shiftKey ? 5 : 1;
  const moves = {
    ArrowRight: [layout.dx + step, layout.dy],
    ArrowLeft: [layout.dx - step, layout.dy],
    ArrowUp: [layout.dx, layout.dy + step],
    ArrowDown: [layout.dx, layout.dy - step],
  };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  setOffset(move[0], move[1]);
}

async function init() {
  if (!ZoomBridge || typeof ZoomBridge.ZoomSetup !== "function") {
    unavailable();
    return;
  }

  const state = await ZoomBridge.ZoomSetup();
  if (!state || !state.ok) {
    showError(
      fmt(t("zoom.setupFailed"), {
        reason: (state && state.error) || t("serverError"),
      })
    );
    ZoomRange.disabled = true;
    ZoomSave.disabled = true;
    ZoomCenter.disabled = true;
    return;
  }

  document.title = `${state.label || t("zoom.title")} - Broker`;
  ZoomSub.textContent = fmt(t("zoom.subtitle"), {
    label: state.label || "",
    file: state.filename || "",
  });
  ZoomSub.title = ZoomSub.textContent;
  ZoomHint.textContent = fmt(t("zoom.hint"), { label: state.label || "" });

  maxOffset = Number(state.maxOffset) > 0 ? Number(state.maxOffset) : 50;
  layout = { zoom: Number(state.zoom) || 100, dx: round1(state.dx), dy: round1(state.dy) };
  // The preview handed over was built with exactly this layout, so it needs no
  // transform on top of it.
  baked = { zoom: layout.zoom, dx: layout.dx, dy: layout.dy };

  ZoomRange.min = String(state.min || 50);
  ZoomRange.max = String(state.max || 150);
  ZoomRange.value = String(layout.zoom);
  paintLayout();

  // The sheet keeps the printer's own proportions, so the edge the broker is
  // judging is the paper's edge and not a screen-shaped white box.
  const paper = state.paper;
  if (paper && paper.widthPt > 0 && paper.heightPt > 0) {
    paperRatio = paper.widthPt / paper.heightPt;
    ZoomSheet.style.aspectRatio = `${paper.widthPt} / ${paper.heightPt}`;
  }
  fitSheet();
  window.addEventListener("resize", fitSheet);
  // The first preview is already built with this layout; the frame is visible
  // from the start (class in the markup), so nothing has to fade in on opening.
  ZoomPreview.addEventListener(
    "load",
    () => {
      ZoomSheet.removeAttribute("aria-busy");
      applyTransform();
    },
    { once: true }
  );
  ZoomPreview.src = state.preview;

  ZoomRange.addEventListener("input", () => {
    layout.zoom = readValue();
    paintLayout();
    // The page resizes under the slider at once; the crisply re-rendered version
    // is built in the background and fades in when it is ready.
    applyTransform();
    schedulePreview();
  });

  ZoomStage.addEventListener("pointerdown", startDrag);
  ZoomStage.addEventListener("pointermove", moveDrag);
  ZoomStage.addEventListener("pointerup", endDrag);
  ZoomStage.addEventListener("pointercancel", endDrag);
  ZoomStage.addEventListener("lostpointercapture", endDrag);
  ZoomStage.addEventListener("keydown", nudge);

  ZoomCenter.addEventListener("click", () => centreLayout());
  ZoomSave.addEventListener("click", () => void save());
  ZoomCancel.addEventListener("click", () => void cancel());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void cancel();
  });
}

void init();
