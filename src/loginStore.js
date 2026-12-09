"use strict";

// The stored form of "Remember login details".
//
// The broker's username and password are kept in one small JSON file in the
// user's own profile (userData/login.json), never in localStorage, and encrypted
// with Electron's safeStorage - on Windows that is DPAPI, tied to the Windows
// account. The plain password therefore never touches the disk, and another
// user of the same computer cannot decrypt the record.
//
// Only the ASYNCHRONOUS safeStorage API is used (isAsyncEncryptionAvailable /
// encryptStringAsync / decryptStringAsync): the synchronous one
// (isEncryptionAvailable / encryptString / decryptString) is deprecated since
// Electron 45 and removed in Electron 46. The asynchronous one is also what
// keeps the record alive across an OS key change - decryptStringAsync reports
// shouldReEncrypt, and the text is then stored again under the new key here,
// without the broker noticing (a record written by the old synchronous calls
// still decrypts, so nothing has to be re-entered).
//
// safeStorage is a parameter instead of an import so the format can be tested
// outside Electron (test/client/loginStore.test.cjs); main.js passes the real
// one. Nothing here throws or rejects: a missing, unreadable or foreign record
// simply means "nothing is remembered".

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

// One JSON record, one encrypted blob. Both writing paths (a new login and a
// key rotation) go through here, so the file can never end up with two shapes.
function writeRecord(file, encrypted) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const record = JSON.stringify({
    version: RECORD_VERSION,
    encrypted: encrypted.toString("base64"),
  });
  // mode 0o600: only this account may read the file. (Windows ignores the
  // POSIX bits; there the encryption is what protects the record.)
  fs.writeFileSync(file, record, { encoding: "utf8", mode: 0o600 });
}

/**
 * Store the same text again under the current OS key, after
 * decryptStringAsync reported shouldReEncrypt (the key was rotated, or a
 * stronger one became available). Best effort: a renewal that cannot be
 * written leaves the old ciphertext in place, which still decrypts, so the
 * broker is never locked out of a record they asked to keep.
 */
async function renewRecord(file, safeStorage, plainText) {
  try {
    writeRecord(file, await safeStorage.encryptStringAsync(plainText));
  } catch {
    // Nothing to report: the next launch simply decrypts the old blob again.
  }
}

/**
 * The remembered credentials, or null when there are none to use.
 *
 * @param {string} file        the record (userData/login.json)
 * @param {object} safeStorage Electron's safeStorage (asynchronous API)
 * @returns {Promise<{username: string, password: string}|null>}
 */
export async function readRememberedLogin(file, safeStorage) {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!stored || stored.version !== RECORD_VERSION) return null;
    if (typeof stored.encrypted !== "string") return null;
    const decrypted = await safeStorage.decryptStringAsync(
      Buffer.from(stored.encrypted, "base64")
    );
    const plainText =
      decrypted && typeof decrypted.result === "string" ? decrypted.result : "";
    if (!plainText) return null;
    const decoded = JSON.parse(plainText);
    const username =
      decoded && typeof decoded.username === "string" ? decoded.username : "";
    const password =
      decoded && typeof decoded.password === "string" ? decoded.password : "";
    if (!usableCredentials(username, password)) return null;
    // The credentials are good, so the record is worth keeping: shouldReEncrypt
    // means the OS key was rotated and this ciphertext is tied to the old one.
    // Re-store the very same text under the new key (best effort, see above).
    if (decrypted.shouldReEncrypt) {
      await renewRecord(file, safeStorage, plainText);
    }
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
 * @returns {Promise<{ok: true}|{ok: false, code: string, error?: string}>} where
 *          code is "empty" (nothing worth storing), "unavailable" (no OS key
 *          store) or "io" (the file could not be written).
 */
export async function writeRememberedLogin(file, safeStorage, username, password) {
  if (!usableCredentials(username, password)) return { ok: false, code: "empty" };
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      return { ok: false, code: "unavailable" };
    }
    const encrypted = await safeStorage.encryptStringAsync(
      JSON.stringify({ username, password })
    );
    writeRecord(file, encrypted);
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
