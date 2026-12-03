"use strict";

// The stored form of "Remember login details".
//
// The broker's username and password are kept in one small JSON file in the
// user's own profile (userData/login.json), never in localStorage, and encrypted
// with Electron's safeStorage - on Windows that is DPAPI, tied to the Windows
// account. The plain password therefore never touches the disk, and another
// user of the same computer cannot decrypt the record.
//
// safeStorage is a parameter instead of an import so the format can be tested
// outside Electron (test/client/loginStore.test.cjs); main.js passes the real
// one. Nothing here throws: a missing, unreadable or foreign record simply
// means "nothing is remembered".

import fs from "node:fs";
import path from "node:path";

// Bumped if the shape of the file ever changes; an older record is then simply
// ignored instead of being misread.
const RECORD_VERSION = 1;

function usableCredentials(username, password) {
  return (
    typeof username === "string" &&
    username.length > 0 &&
    typeof password === "string" &&
    password.length > 0
  );
}

/**
 * The remembered credentials, or null when there are none to use.
 *
 * @param {string} file        the record (userData/login.json)
 * @param {object} safeStorage Electron's safeStorage
 * @returns {{username: string, password: string}|null}
 */
export function readRememberedLogin(file, safeStorage) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!stored || stored.version !== RECORD_VERSION) return null;
    if (typeof stored.encrypted !== "string") return null;
    const decoded = JSON.parse(
      safeStorage.decryptString(Buffer.from(stored.encrypted, "base64"))
    );
    const username =
      decoded && typeof decoded.username === "string" ? decoded.username : "";
    const password =
      decoded && typeof decoded.password === "string" ? decoded.password : "";
    if (!usableCredentials(username, password)) return null;
    return { username, password };
  } catch {
    // No file yet, a truncated one, or a record encrypted by another Windows
    // account: the form starts empty instead of failing.
    return null;
  }
}

/**
 * Store the credentials. Both are encrypted together, so not even the username
 * can be read out of the file.
 *
 * @returns {{ok: true}|{ok: false, code: string, error?: string}} where code is
 *          "empty" (nothing worth storing), "unavailable" (no OS key store) or
 *          "io" (the file could not be written).
 */
export function writeRememberedLogin(file, safeStorage, username, password) {
  if (!usableCredentials(username, password)) return { ok: false, code: "empty" };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, code: "unavailable" };
  try {
    const encrypted = safeStorage.encryptString(
      JSON.stringify({ username, password })
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const record = JSON.stringify({
      version: RECORD_VERSION,
      encrypted: encrypted.toString("base64"),
    });
    // mode 0o600: only this account may read the file. (Windows ignores the
    // POSIX bits; there the encryption is what protects the record.)
    fs.writeFileSync(file, record, { encoding: "utf8", mode: 0o600 });
    return { ok: true };
  } catch (err) {
    return { ok: false, code: "io", error: (err && err.message) || String(err) };
  }
}

/**
 * Remove the record. Succeeds even when there was nothing to remove.
 *
 * @returns {{ok: true}|{ok: false, code: string, error?: string}}
 */
export function forgetRememberedLogin(file) {
  try {
    fs.rmSync(file, { force: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, code: "io", error: (err && err.message) || String(err) };
  }
}
