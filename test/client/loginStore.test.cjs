"use strict";

// Node test: the "Remember login details" record (src/loginStore.js).
//
// The module is plain Node code with Electron's safeStorage handed in, so its
// format can be checked without starting Electron: one JSON file in the user's
// profile, an encrypted blob and nothing readable from it, and null - never a
// throw - for every broken or foreign record. Only the asynchronous safeStorage
// API exists in Electron now (the synchronous one is gone in Electron 46), so
// the stand-in below has exactly those three methods: a store that reached for
// the old calls again would fail every check here instead of turning up as a
// deprecation warning at run time.
//
// Run with:  node test/client/loginStore.test.cjs   (or: npm test)

const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..", "..");
const MODULE = pathToFileURL(path.join(ROOT, "src", "loginStore.js")).href;

// Stand-in for Electron's safeStorage. "Encryption" is a visible marker plus the
// key generation it was made with (`enc:1:…`, `enc:2:…`), so a record written in
// clear text would show up in the file and fail the checks, and a re-encryption
// under a new OS key is visible too. `shouldReEncrypt` is what Electron reports
// once the key has been rotated, `failNextEncrypt` makes the next encryption
// fail (a key store that is busy), and `encryptedTexts` collects every plain
// text the store asked to encrypt.
let shouldReEncrypt = false;
let failNextEncrypt = false;
let keyGeneration = 1;
const encryptedTexts = [];

const fakeSafeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text) => {
    if (failNextEncrypt) {
      failNextEncrypt = false;
      throw new Error("the key store is busy");
    }
    encryptedTexts.push(text);
    return Buffer.from(`enc:${keyGeneration}:${text}`, "utf8");
  },
  decryptStringAsync: async (buffer) => {
    const text = buffer.toString("utf8");
    // Any generation decrypts, as with Electron: an old key still opens the
    // record it made, it is just no longer the key in use.
    const marker = /^enc:\d+:/.exec(text);
    if (!marker) throw new Error("not this account's record");
    return { shouldReEncrypt, result: text.slice(marker[0].length) };
  },
};
const noEncryption = Object.assign({}, fakeSafeStorage, {
  isAsyncEncryptionAvailable: async () => false,
});

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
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
  const onDisk = () => fs.readFileSync(file, "utf8");
  // Every check starts from nothing recorded, an untouched OS key and no
  // encryption left to fail.
  const reset = () => {
    fs.rmSync(file, { force: true });
    shouldReEncrypt = false;
    failNextEncrypt = false;
    keyGeneration = 1;
    encryptedTexts.length = 0;
  };

  await check("saves the credentials and reads them back", async () => {
    reset();
    const written = await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    if (!written.ok) throw new Error("not written: " + written.code);
    const read = await readRememberedLogin(file, fakeSafeStorage);
    if (!read) throw new Error("nothing read back");
    if (read.username !== "broker1") throw new Error("username: " + read.username);
    if (read.password !== "s3cret") throw new Error("password: " + read.password);
  });

  await check("the password is not readable in the file", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    const content = onDisk();
    if (content.includes("s3cret")) throw new Error("the password is in clear text");
    if (content.includes("broker1")) throw new Error("the username is in clear text");
    const stored = JSON.parse(content);
    if (stored.version !== 1) throw new Error("unexpected version: " + stored.version);
    if (typeof stored.encrypted !== "string") throw new Error("no encrypted blob");
  });

  await check("the record is encrypted through the asynchronous API", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    await readRememberedLogin(file, fakeSafeStorage);
    if (encryptedTexts.length !== 1) {
      throw new Error(`safeStorage was asked to encrypt ${encryptedTexts.length} time(s)`);
    }
    const reminder = JSON.parse(encryptedTexts[0]);
    if (reminder.username !== "broker1" || reminder.password !== "s3cret") {
      throw new Error("the credentials never reached safeStorage: " + encryptedTexts[0]);
    }
  });

  await check("an empty username or password is refused and nothing is written", async () => {
    reset();
    for (const [username, password] of [
      ["", "s3cret"],
      ["broker1", ""],
      [undefined, undefined],
    ]) {
      const result = await writeRememberedLogin(file, fakeSafeStorage, username, password);
      if (result.ok) throw new Error(`accepted ${JSON.stringify([username, password])}`);
      if (result.code !== "empty") throw new Error("wrong code: " + result.code);
    }
    if (fs.existsSync(file)) throw new Error("a file was written anyway");
  });

  await check("without encryption nothing is stored and nothing is read", async () => {
    reset();
    const written = await writeRememberedLogin(file, noEncryption, "broker1", "s3cret");
    if (written.ok) throw new Error("stored without encryption");
    if (written.code !== "unavailable") throw new Error("wrong code: " + written.code);
    if (fs.existsSync(file)) throw new Error("a file was written anyway");
    if ((await readRememberedLogin(file, noEncryption)) !== null) {
      throw new Error("a record was returned without encryption");
    }
  });

  await check("nothing remembered reads as null", async () => {
    reset();
    if ((await readRememberedLogin(file, fakeSafeStorage)) !== null) {
      throw new Error("a record appeared out of nowhere");
    }
  });

  await check("a corrupt or foreign record reads as null instead of throwing", async () => {
    reset();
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
      if ((await readRememberedLogin(file, fakeSafeStorage)) !== null) {
        throw new Error("accepted a broken record: " + content);
      }
    }
    reset();
  });

  await check("forgetting removes the record", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    if (!(await readRememberedLogin(file, fakeSafeStorage))) {
      throw new Error("nothing to forget");
    }
    const result = forgetRememberedLogin(file);
    if (!result.ok) throw new Error("forget failed: " + result.code);
    if (fs.existsSync(file)) throw new Error("the file is still there");
    if ((await readRememberedLogin(file, fakeSafeStorage)) !== null) {
      throw new Error("the record survived");
    }
    // Forgetting twice is not an error.
    if (!forgetRememberedLogin(file).ok) throw new Error("forget is not idempotent");
  });

  await check("saving again replaces the previous record", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "first");
    await writeRememberedLogin(file, fakeSafeStorage, "broker2", "second");
    const read = await readRememberedLogin(file, fakeSafeStorage);
    if (!read || read.username !== "broker2" || read.password !== "second") {
      throw new Error("the newest credentials are not the ones stored");
    }
  });

  await check("a rotated OS key re-encrypts the record and still reads it", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    const before = onDisk();
    // The OS rotated its key: the record opens, and Electron says it should be
    // stored again under the new one.
    shouldReEncrypt = true;
    keyGeneration = 2;
    const read = await readRememberedLogin(file, fakeSafeStorage);
    if (!read || read.username !== "broker1" || read.password !== "s3cret") {
      throw new Error("the credentials were not returned");
    }
    if (encryptedTexts.length !== 2) {
      throw new Error("the record was not encrypted again under the new key");
    }
    // The very same text goes back to safeStorage: nothing is re-read from the
    // broker, and nothing else is written.
    const renewedText = JSON.parse(encryptedTexts[1]);
    if (renewedText.username !== "broker1" || renewedText.password !== "s3cret") {
      throw new Error("a different text was stored again: " + encryptedTexts[1]);
    }
    const after = onDisk();
    if (after === before) throw new Error("the file still holds the old ciphertext");
    const stored = JSON.parse(after);
    if (stored.version !== 1) throw new Error("unexpected version: " + stored.version);
    const blob = Buffer.from(stored.encrypted, "base64").toString("utf8");
    if (!blob.startsWith("enc:2:")) {
      throw new Error("the new blob was not made with the new key: " + blob);
    }
    // The renewed record is a normal record: it reads back with the new key.
    shouldReEncrypt = false;
    const again = await readRememberedLogin(file, fakeSafeStorage);
    if (!again || again.password !== "s3cret") {
      throw new Error("the renewed record does not read back");
    }
  });

  await check("an unchanged key leaves the record alone", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    const before = onDisk();
    await readRememberedLogin(file, fakeSafeStorage);
    if (onDisk() !== before) throw new Error("the record was rewritten for nothing");
    if (encryptedTexts.length !== 1) throw new Error("it was encrypted again");
  });

  await check("a failed re-encryption keeps the old record and the credentials", async () => {
    reset();
    await writeRememberedLogin(file, fakeSafeStorage, "broker1", "s3cret");
    const before = onDisk();
    shouldReEncrypt = true;
    failNextEncrypt = true;
    const read = await readRememberedLogin(file, fakeSafeStorage);
    if (!read || read.password !== "s3cret") {
      throw new Error("the credentials were lost because the renewal failed");
    }
    if (onDisk() !== before) throw new Error("a half-written record was left behind");
  });

  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
