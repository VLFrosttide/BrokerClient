"use strict";

// The file the office reads when a broker says "it prints wrong / it does not
// print / it went white": one JSON bundle with the client's own log, the
// printer it chose, the paper it read and the zoom it uses.
//
// Why it exists: every step of a print job is already written to
// userData/logs/network.log, but that file lives three folders deep in the
// broker's profile, and asking a broker to find it is how a support call becomes
// an hour long. The bundle is COLLECTED AUTOMATICALLY when something fails (see
// src/main.js: print failures, renderer deaths, main-process crashes) and kept
// next to the log, so support only has to ask for "the newest diagnostics file".
// The Settings tab can also collect one on demand and open the folder.
//
// What it contains: the log tail, versions, the OS, the default printer and the
// paper the client read from its driver, the stored print zoom, and the last
// errors the client recorded. What it does NOT contain: the login token, the
// password, login.json, or any document's bytes. A failed document contributes
// its name, type and size only - the office sent it, so the office knows it.
//
// No Electron here: paths and plain objects in, strings out, so
// test/client/diagnostics.test.cjs can run it.

import fs from "node:fs";
import path from "node:path";

export const DIAGNOSTICS_PREFIX = "client-diagnostics-";
export const KEEP_DIAGNOSTICS = 10;
const MAX_LOG_LINES = 2000;
const MAX_LOG_CHARS = 400000;

/**
 * Anything that looks like a credential is replaced before the text leaves the
 * machine. The log is written by this client and holds no token today; this is
 * the belt to that pair of braces, because a bundle is a file that gets emailed.
 */
export function scrubSecrets(text) {
  return String(text == null ? "" : text)
    // "Bearer <token>" first: the keyword rule below would otherwise redact the
    // word "Bearer" and leave the token standing next to it.
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, "Bearer [redacted]")
    .replace(
      /((?:token|password|passwd|secret|authorization|api[-_]?key)\s*["']?\s*[:=]\s*["']?)([^\s"',;}]{4,})/gi,
      "$1[redacted]"
    );
}

/**
 * The tail of a log: the newest lines, capped in both lines and characters so a
 * bundle stays a file a person can send.
 *
 * @param {string} text
 * @returns {string}
 */
export function tailLog(text, options = {}) {
  const maxLines = Number(options.maxLines) || MAX_LOG_LINES;
  const maxChars = Number(options.maxChars) || MAX_LOG_CHARS;
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  let tail = lines.slice(-maxLines).join("\n");
  if (tail.length > maxChars) tail = tail.slice(tail.length - maxChars);
  return scrubSecrets(tail);
}

/**
 * How much of the log belongs to each channel ("print", "window", …): a bundle
 * that says `print: 0` before a print failure already explains a lot.
 *
 * @param {string} text
 * @returns {Object<string, number>}
 */
export function countLogChannels(text) {
  const counts = {};
  for (const line of String(text == null ? "" : text).split(/\r?\n/)) {
    const match = /^\S+ \[([^\]]+)\]/.exec(line);
    if (!match) continue;
    counts[match[1]] = (counts[match[1]] || 0) + 1;
  }
  return counts;
}

/**
 * The bundle itself: a plain object, ready to be written as JSON.
 *
 * @param {Object} context  Whatever main.js could read - every field is optional
 *   and a missing one is simply left out, so a bundle made during a crash still
 *   holds the little that was known.
 * @returns {Object}
 */
export function buildDiagnostics(context = {}) {
  const report = {
    kind: "broker-client-diagnostics",
    generatedAt: new Date(context.now instanceof Date ? context.now : Date.now()).toISOString(),
    reason: String(context.reason || "manual"),
    app: Object.assign({}, context.app || {}),
    os: Object.assign({}, context.os || {}),
    session: Object.assign({}, context.session || {}),
    printer: Object.assign({}, context.printer || {}),
    printZoom: Object.assign({}, context.printZoom || {}),
    errors: Array.isArray(context.errors) ? context.errors.slice(-50) : [],
  };
  const logText = String(context.logText == null ? "" : context.logText);
  report.log = {
    file: String(context.logFile || ""),
    channels: countLogChannels(logText),
    tail: tailLog(logText),
  };
  return report;
}

/** "2026-12-12T15-04-05-123Z": a file name Windows accepts, in ISO order. */
export function diagnosticsStamp(date = new Date()) {
  return date.toISOString().replace(/:/g, "-").replace(/\./g, "-");
}

/**
 * Write one bundle into `dir`.
 *
 * @param {string} dir
 * @param {Object} report
 * @returns {string} the file's path.
 * @throws when the directory or the file cannot be written - the caller logs it
 *   and keeps whatever else it was doing.
 */
export function writeDiagnostics(dir, report) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = diagnosticsStamp();
  let file = path.join(dir, `${DIAGNOSTICS_PREFIX}${stamp}.json`);
  // Two bundles inside the same millisecond must not overwrite each other. "~"
  // sorts after "." so the suffixed file still counts as the newer one.
  for (let index = 2; fs.existsSync(file); index++) {
    file = path.join(dir, `${DIAGNOSTICS_PREFIX}${stamp}~${index}.json`);
  }
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return file;
}

/** The bundles in `dir`, newest first. */
export function listDiagnostics(dir, limit = KEEP_DIAGNOSTICS) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const files = [];
  for (const name of names) {
    if (!name.startsWith(DIAGNOSTICS_PREFIX) || !name.endsWith(".json")) continue;
    const file = path.join(dir, name);
    try {
      const stat = fs.statSync(file);
      files.push({ file, name, size: stat.size, at: stat.mtime.toISOString() });
    } catch {
      // gone between the listing and the stat
    }
  }
  files.sort((left, right) => (left.name < right.name ? 1 : -1));
  return Number(limit) > 0 ? files.slice(0, Number(limit)) : files;
}

/**
 * Keep the newest `keep` bundles (a print that keeps failing must not fill the
 * broker's disk).
 *
 * @returns {string[]} the paths that were removed.
 */
export function pruneDiagnostics(dir, keep = KEEP_DIAGNOSTICS) {
  const removed = [];
  for (const entry of listDiagnostics(dir, 0).slice(Math.max(0, Number(keep) || 0))) {
    try {
      fs.unlinkSync(entry.file);
      removed.push(entry.file);
    } catch {
      // in use / already gone: try again next time
    }
  }
  return removed;
}

/**
 * The last few errors the client saw, so a bundle made later still explains what
 * happened earlier (a print failure is often reported minutes after it failed).
 *
 * @param {number} [limit]
 * @returns {{remember: (entry: Object) => void, list: () => Object[]}}
 */
export function createErrorDiary(limit = 50) {
  const entries = [];
  return {
    remember(entry) {
      const value = entry && typeof entry === "object" ? entry : { message: String(entry) };
      entries.push(Object.assign({ at: new Date().toISOString() }, value));
      if (entries.length > limit) entries.splice(0, entries.length - limit);
    },
    list() {
      return entries.slice();
    },
  };
}

/**
 * "Collect it, but not a hundred times": one bundle per reason per gap, so a
 * print loop or a renderer that keeps dying cannot turn into hundreds of files.
 *
 * @param {{gapMs?: number, now?: () => number}} [options]
 * @returns {{allow: (reason: string) => boolean, reset: () => void}}
 */
export function createRateLimiter(options = {}) {
  const gapMs = Number(options.gapMs) || 10 * 60 * 1000;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const lastAt = new Map();
  return {
    allow(reason) {
      const key = String(reason || "unknown");
      const at = lastAt.get(key);
      const time = now();
      if (at !== undefined && time - at < gapMs) return false;
      lastAt.set(key, time);
      return true;
    },
    reset() {
      lastAt.clear();
    },
  };
}
