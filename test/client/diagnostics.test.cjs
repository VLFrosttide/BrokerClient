"use strict";

// Node test: the diagnostics bundle (src/diagnostics.js) and how src/main.js
// collects it.
//
// The bundle is what the office reads when a broker says "it prints wrong" or
// "nothing came out", and it is collected by itself when something fails. So:
//   * it holds the log tail, the printer, the paper and the zoom - and never a
//     token or a password, because it is a file that gets sent by email;
//   * it is written under a name the office already uses, newest kept, old ones
//     pruned;
//   * it is rate limited, so a failing print cannot fill the disk;
//   * it really is called from the failure paths it claims to cover.
//
// Run with:  node test/client/diagnostics.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "diagnostics.js")).href;
const MAIN = fs.readFileSync(path.join(ROOT, "src", "main.js"), "utf8");
const PRELOAD = fs.readFileSync(path.join(ROOT, "renderer", "preload.js"), "utf8");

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
  if (actual !== expected) {
    throw new Error(
      `${label || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

async function main() {
  const {
    DIAGNOSTICS_PREFIX,
    buildDiagnostics,
    countLogChannels,
    createErrorDiary,
    createRateLimiter,
    listDiagnostics,
    pruneDiagnostics,
    scrubSecrets,
    tailLog,
    writeDiagnostics,
  } = await import(MODULE);

  check("a credential never leaves the machine in a bundle", () => {
    const scrubbed = scrubSecrets(
      "Authorization: Bearer abcdef1234567890\ntoken=secretvalue\npassword: hunter22"
    );
    ok(!scrubbed.includes("abcdef1234567890"), "the bearer token survived");
    ok(!scrubbed.includes("secretvalue"), "the token survived");
    ok(!scrubbed.includes("hunter22"), "the password survived");
    ok(/\[redacted\]/.test(scrubbed), "nothing marks where the secret was");
    // Ordinary log text is left alone.
    const line = '2026-12-12T10:00:00.000Z [print] Printing on the default printer "Canon MF410".';
    eq(scrubSecrets(line), line, "a normal line was rewritten");
  });

  check("the log tail is the newest lines, capped", () => {
    const text = Array.from({ length: 100 }, (unused, index) => `line ${index}`).join("\n");
    const tail = tailLog(text, { maxLines: 10 });
    eq(tail.split("\n").length, 10, "lines kept");
    ok(tail.includes("line 99"), "the newest line is missing");
    ok(!tail.includes("line 89"), "an old line was kept");
    const short = tailLog("x".repeat(500), { maxChars: 100 });
    eq(short.length, 100, "characters kept");
  });

  check("the channels of the log are counted", () => {
    const counts = countLogChannels(
      [
        "2026-12-12T10:00:00.000Z [print] one",
        "2026-12-12T10:00:01.000Z [print] two",
        "2026-12-12T10:00:02.000Z [window] three",
        "not a log line",
      ].join("\n")
    );
    eq(counts.print, 2);
    eq(counts.window, 1);
  });

  check("a bundle says what a support call needs", () => {
    const report = buildDiagnostics({
      now: new Date("2026-12-12T10:00:00.000Z"),
      reason: "print-failed:no-printer",
      app: { version: "1.0.8" },
      os: { platform: "win32" },
      session: { username: "DARIAANGELOVA" },
      printer: { default: "Canon MF410", paper: { widthPt: 595 } },
      printZoom: { BG_02_FI: 96 },
      logText: "2026-12-12T10:00:00.000Z [print] hello\n",
      logFile: "C:\\logs\\network.log",
      errors: [{ code: "no-printer", message: "No printer is available on this computer" }],
    });
    eq(report.kind, "broker-client-diagnostics");
    eq(report.generatedAt, "2026-12-12T10:00:00.000Z");
    eq(report.reason, "print-failed:no-printer");
    eq(report.app.version, "1.0.8");
    eq(report.session.username, "DARIAANGELOVA");
    eq(report.printer.default, "Canon MF410");
    eq(report.printZoom.BG_02_FI, 96);
    ok(report.log.tail.includes("hello"), "the log tail is missing");
    eq(report.log.channels.print, 1, "the channels are not summarised");
    eq(report.errors.length, 1, "the last errors are missing");
  });

  check("only the last errors are kept", () => {
    const many = Array.from({ length: 80 }, (unused, index) => ({ code: `e${index}` }));
    const report = buildDiagnostics({ errors: many });
    eq(report.errors.length, 50, "the bundle grew without a limit");
    eq(report.errors[report.errors.length - 1].code, "e79", "the newest error was dropped");
  });

  check("errors are remembered before the bundle is asked for", () => {
    const diary = createErrorDiary(3);
    for (let index = 0; index < 5; index++) diary.remember({ code: `e${index}` });
    const list = diary.list();
    eq(list.length, 3, "the diary grew past its limit");
    eq(list[list.length - 1].code, "e4", "the newest entry is missing");
    ok(list[0].at, "an entry has no timestamp");
    diary.remember("a string becomes a message");
    eq(diary.list()[2].message, "a string becomes a message");
  });

  check("a bundle is not made a hundred times", () => {
    let clock = 1000;
    const limiter = createRateLimiter({ gapMs: 60000, now: () => clock });
    eq(limiter.allow("print-failed"), true, "the first one is allowed");
    clock += 30000;
    eq(limiter.allow("print-failed"), false, "a second one inside the gap");
    eq(limiter.allow("window:gone"), true, "another reason is its own bucket");
    clock += 60000;
    eq(limiter.allow("print-failed"), true, "allowed again after the gap");
    limiter.reset();
    eq(limiter.allow("print-failed"), true, "a reset forgets the gap");
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-diagnostics-"));
  try {
    check("the bundle is a file with a name the office knows", () => {
      const file = writeDiagnostics(dir, buildDiagnostics({ reason: "manual" }));
      ok(file.startsWith(path.join(dir, DIAGNOSTICS_PREFIX)), `unexpected name: ${file}`);
      ok(file.endsWith(".json"), "not JSON");
      const written = JSON.parse(fs.readFileSync(file, "utf8"));
      eq(written.reason, "manual");
      eq(DIAGNOSTICS_PREFIX, "client-diagnostics-", "the office's naming convention");
    });

    check("the newest bundles are kept, the rest pruned", () => {
      eq(listDiagnostics(dir).length >= 1, true, "nothing was listed");
      for (let index = 0; index < 5; index++) {
        writeDiagnostics(dir, buildDiagnostics({ reason: `run-${index}` }));
      }
      eq(listDiagnostics(dir, 0).length, 6, "the files were not written");
      const removed = pruneDiagnostics(dir, 2);
      eq(removed.length, 4, "the old bundles were not removed");
      const left = listDiagnostics(dir, 0);
      eq(left.length, 2, "the wrong number was kept");
      ok(left[0].name > left[1].name, "the newest bundle is not the first in the list");
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  check("a missing directory is not a crash", () => {
    const empty = path.join(os.tmpdir(), "broker-diagnostics-does-not-exist");
    eq(listDiagnostics(empty).length, 0);
    eq(pruneDiagnostics(empty, 1).length, 0);
  });

  check("main.js collects a bundle from the failure paths", () => {
    ok(/collectDiagnostics\(`print-failed:/.test(MAIN), "a failed print collects nothing");
    ok(
      /render-process-gone[\s\S]{0,600}?collectDiagnostics/.test(MAIN),
      "a dead renderer collects nothing"
    );
    ok(
      /uncaughtException[\s\S]{0,400}?writeDiagnosticsNow/.test(MAIN),
      "a crash collects nothing"
    );
    ok(
      /unhandledRejection[\s\S]{0,400}?collectDiagnostics/.test(MAIN),
      "an unhandled rejection collects nothing"
    );
    ok(/pruneDiagnostics\(DiagnosticsDir\(\), 10\)/.test(MAIN), "the folder can grow forever");
    // What must never end up in a file that gets emailed.
    ok(!/token/i.test(MAIN.slice(MAIN.indexOf("function writeDiagnosticsNow"), MAIN.indexOf("async function collectDiagnostics"))), "a token is written into the bundle");
    ok(!/base64/.test(MAIN.slice(MAIN.indexOf("function writeDiagnosticsNow"), MAIN.indexOf("async function collectDiagnostics"))), "document bytes reach the bundle");
  });

  check("the Settings tab can collect one and open the folder", () => {
    for (const channel of ["DiagnosticsCollect", "DiagnosticsReveal", "PrintSettings"]) {
      ok(new RegExp(`ipcMain\\.handle\\("${channel}"`).test(MAIN), `${channel} is not handled`);
      ok(new RegExp(`${channel}:`).test(PRELOAD), `${channel} is not on the bridge`);
    }
    ok(/shell\.showItemInFolder\(/.test(MAIN), "the folder is never opened");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAILED: " + ((err && err.stack) || err));
  process.exitCode = 1;
});
