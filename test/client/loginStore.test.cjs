"use strict";

// Node test: the "Remember login details" record (src/loginStore.js).
//
// The module is plain Node code with Electron's safeStorage handed in, so its
// format can be checked without starting Electron: one JSON file in the user's
// profile, an encrypted blob and nothing readable from it, and null - never a
// throw - for every broken or foreign record.
//
// Run with:  node test/client/loginStore.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "loginStore.js")).href;

// Stand-in for Electron's safeStorage. "Encryption" is a visible marker, so a
// record written in clear text would show up in the file and fail the checks.
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`enc:${text}`, "utf8"),
  decryptString: (buffer) => {
    const text = buffer.toString("utf8");
    if (!text.startsWith("enc:")) throw new Error("not this account's record");
    return text.slice(4);
  },
};
const noEncryption = Object.assign({}, fakeSafeStorage, {
  isEncryptionAvailable: () => false,
});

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

(async function run() {
  const { readRememberedLogin, writeRememberedLogin, forgetRememberedLogin } =
    await import(MODULE);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-login-"));
  const file = path.join(dir, "login.json");
  const reset = () => fs.rmSync(file, { force: true });

  check("saves the credentials and reads them back", () => {
    reset();
    const written = writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    if (!written.ok) throw new Error("not written: " + written.code);
    const read = readRememberedLogin(file, fakeSafeStorage);
    if (!read) throw new Error("nothing read back");
    if (read.username !== "broker1") throw new Error("username: " + read.username);
    if (read.password !== "s3cret") throw new Error("password: " + read.password);
  });

  check("the password is not readable in the file", () => {
    reset();
    writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    const onDisk = fs.readFileSync(file, "utf8");
    if (onDisk.includes("s3cret")) throw new Error("the password is in clear text");
    if (onDisk.includes("broker1")) throw new Error("the username is in clear text");
    const stored = JSON.parse(onDisk);
    if (stored.version !== 1) throw new Error("unexpected version: " + stored.version);
    if (typeof stored.encrypted !== "string") throw new Error("no encrypted blob");
  });

  check("an empty username or password is refused and nothing is written", () => {
    reset();
    for (const [username, password] of [
      ["", "s3cret"],
      ["broker1", ""],
      [undefined, undefined],
    ]) {
      const result = writeRememberedLogin(file, fakeSafeStorage, username, password);
      if (result.ok) throw new Error(`accepted ${JSON.stringify([username, password])}`);
      if (result.code !== "empty") throw new Error("wrong code: " + result.code);
    }
    if (fs.existsSync(file)) throw new Error("a file was written anyway");
  });

  check("without encryption nothing is stored and nothing is read", () => {
    reset();
    const written = writeRememberedLogin(file, noEncryption, "broker1", "s3cret");
    if (written.ok) throw new Error("stored without encryption");
    if (written.code !== "unavailable") throw new Error("wrong code: " + written.code);
    if (fs.existsSync(file)) throw new Error("a file was written anyway");
    if (readRememberedLogin(file, noEncryption) !== null) {
      throw new Error("a record was returned without encryption");
    }
  });

  check("nothing remembered reads as null", () => {
    reset();
    if (readRememberedLogin(file, fakeSafeStorage) !== null) {
      throw new Error("a record appeared out of nowhere");
    }
  });

  check("a corrupt or foreign record reads as null instead of throwing", () => {
    const cases = [
      "not json at all",
      "{}",
      JSON.stringify({ version: 99, encrypted: "AAAA" }),
      JSON.stringify({ version: 1 }),
      JSON.stringify({
        version: 1,
        encrypted: Buffer.from("plain, not enc:").toString("base64"),
      }),
    ];
    for (const content of cases) {
      fs.writeFileSync(file, content, "utf8");
      if (readRememberedLogin(file, fakeSafeStorage) !== null) {
        throw new Error("accepted a broken record: " + content);
      }
    }
    reset();
  });

  check("forgetting removes the record", () => {
    reset();
    writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    if (!readRememberedLogin(file, fakeSafeStorage)) throw new Error("nothing to forget");
    const result = forgetRememberedLogin(file);
    if (!result.ok) throw new Error("forget failed: " + result.code);
    if (fs.existsSync(file)) throw new Error("the file is still there");
    if (readRememberedLogin(file, fakeSafeStorage) !== null) {
      throw new Error("the record survived");
    }
    // Forgetting twice is not an error.
    if (!forgetRememberedLogin(file).ok) throw new Error("forget is not idempotent");
  });

  check("saving again replaces the previous record", () => {
    reset();
    writeRememberedLogin(file, fakeSafeStorage, "broker1", "first");
    writeRememberedLogin(file, fakeSafeStorage, "broker2", "second");
    const read = readRememberedLogin(file, fakeSafeStorage);
    if (!read || read.username !== "broker2" || read.password !== "second") {
      throw new Error("the newest credentials are not the ones stored");
    }
  });

  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
