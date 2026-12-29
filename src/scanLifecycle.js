"use strict";

// What one version of a scan file is: its name and the signature of its bytes
// on disk (size, time, identity). Two reads of the same file version are one
// scan; the same name written again is a new scan.
//
// Ported from the office client's scanLifecycle.js - its dismissal/issued
// ledger belongs to the kiosk and has no place here, only the identity the
// scans folder watcher keys on (src/scans.js). Pure: plain Node, so it is
// tested without Electron (test/client/scans.test.cjs).
import crypto from "node:crypto";

export function scanIdentity(file, signature) {
  return crypto.createHash("sha256").update(`${file.toLowerCase()}\n${signature}`).digest("hex");
}

export function scanSignature(stat) {
  return `${stat.size}:${stat.mtimeMs}:${stat.birthtimeMs}:${stat.dev}:${stat.ino}`;
}
