#!/usr/bin/env node
"use strict";

// Builds renderer/requestVehicleData.js: the exact vehicle options the Bulins
// (online.bulins.bg) vehicle form offers, so the broker's form and the office's
// fill pass speak the same words.
//
//   node scripts/build-vehicle-data.mjs --capture <page.json> [--out <file>]
//
// Where the lists come from:
//
//   * the makes, colours, volume types, coupes and vehicle kinds are read out of
//     a saved capture of https://online.bulins.bg/ims/tpl/VehicleStep.isc (the
//     office client writes such captures to %APPDATA%/Insurance/bulins-captures;
//     pass one of their page.json files with --capture);
//   * the models are loaded per make from Bulins' own public endpoint
//     /ims/CommonAjax/GetVehicleModels.isc?vehMarkId=<id>&isAjax=true, which is
//     exactly what the portal calls when the make changes.
//
// The output is committed, because the broker client must work offline and its
// CSP does not allow calling online.bulins.bg at run time. Re-run this script
// when Bulins changes its lists.
//
// The script never writes a partial file: a failed model load aborts it.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL_URL =
  "https://online.bulins.bg/ims/CommonAjax/GetVehicleModels.isc?vehMarkId=";

function argument(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = process.argv[at + 1];
  return value === undefined || value.startsWith("--") ? fallback : value;
}

const capturePath = argument("capture", "");
const outPath = path.resolve(
  ROOT,
  argument("out", path.join("renderer", "requestVehicleData.js"))
);
// Bulins rate-limits the model endpoint: about a hundred requests in a window,
// then HTTP 429 for roughly a minute. The default pace stays below that, and the
// cache lets the harvest be run in batches (`--limit 120`) without starting over.
const requestDelay = Math.max(250, Number(argument("delay", "700")) || 700);
const batchLimit = Math.max(0, Number(argument("limit", "0")) || 0);
const cachePath = path.resolve(
  ROOT,
  argument("cache", path.join("scripts", ".vehicle-models-cache.json"))
);

if (!capturePath) {
  console.error(
    "Usage: node scripts/build-vehicle-data.mjs --capture <page.json> " +
      "[--out <file>] [--limit <n>] [--delay <ms>]"
  );
  process.exit(1);
}

const PLACEHOLDER_TEXTS = new Set([
  "",
  "--- изберете ---",
  "- изберете -",
  "изберете",
  "--- choose ---",
  "- choose -",
  "choose",
]);

function norm(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\s+/g, " ")
    .trim();
}

/** The visible text of one option, decoded from the portal's HTML/JS escaping. */
function decodeHtml(text) {
  return String(text)
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\n/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (match, code) =>
      String.fromCodePoint(parseInt(code, 16))
    );
}

/** The option texts of a capture's field, in the portal's own order. */
function captureOptions(page, id) {
  const fields = [];
  for (const frame of page.frames || []) {
    for (const field of frame.fields || []) fields.push(field);
  }
  const field = fields.find((entry) => entry && entry.id === id);
  if (!field || !Array.isArray(field.options)) {
    throw new Error(`The capture has no options for "${id}".`);
  }
  const seen = new Set();
  const out = [];
  for (const option of field.options) {
    const text = norm(option && option.text);
    if (!text || seen.has(text)) continue;
    // "--- изберете ---" is not a choice. "- няма -" IS one: it means "none".
    if (PLACEHOLDER_TEXTS.has(text.toLowerCase())) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

/** The make options WITH their Bulins ids, for the model endpoint. */
function captureMakes(page) {
  const fields = [];
  for (const frame of page.frames || []) {
    for (const field of frame.fields || []) fields.push(field);
  }
  const field = fields.find((entry) => entry && entry.id === "vehicle_mark_id");
  if (!field || !Array.isArray(field.options)) {
    throw new Error('The capture has no "vehicle_mark_id" options.');
  }
  const seen = new Set();
  const out = [];
  for (const option of field.options) {
    const text = norm(option && option.text);
    const value = norm(option && option.value);
    if (!text || !value || value === "-") continue;
    if (PLACEHOLDER_TEXTS.has(text.toLowerCase())) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push({ id: value, text });
  }
  return out;
}

/** The model option texts of one Bulins make, as the portal renders them. */
function parseModels(body) {
  const html = String(body || "").replace(/\\"/g, '"');
  const options = [];
  const re = /<option\b[^>]*value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    const value = norm(match[1]);
    const text = norm(decodeHtml(match[2].replace(/<[^>]*>/g, "")));
    if (!text || value === "-") continue;
    if (PLACEHOLDER_TEXTS.has(text.toLowerCase())) continue;
    options.push(text);
  }
  const seen = new Set();
  return options.filter((text) => {
    if (seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchModels(make, attempt = 1) {
  const url = `${MODEL_URL}${encodeURIComponent(make.id)}&isAjax=true`;
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent":
          "BrokerClient-vehicle-data/1.0 (office tooling; one-off list import)",
      },
    });
    if (response.status === 429) {
      // The whole endpoint is throttled for a while, not just this make: wait the
      // window out instead of burning the remaining attempts.
      if (attempt > 4) throw new Error("HTTP 429 persisted");
      console.warn(`  429 from Bulins - waiting 70 s (attempt ${attempt})`);
      await delay(70000);
      return fetchModels(make, attempt + 1);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const models = parseModels(await response.text());
    if (models.length === 0) throw new Error("the endpoint returned no models");
    return models;
  } catch (err) {
    if (attempt < 3) {
      await delay(500 * attempt);
      return fetchModels(make, attempt + 1);
    }
    throw new Error(`Could not load the models of "${make.text}": ${err.message}`);
  }
}

/** The makes already harvested by an earlier run, so a batch can resume. */
function readCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function writeCache(cache) {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(cache), "utf8");
}

function writeData(data) {
  const header = [
    '"use strict";',
    "",
    "// The vehicle options of the Bulins border form, copied so the broker's form",
    "// offers exactly what the office's portal offers. Generated - do not edit.",
    "//",
    "// Source: https://online.bulins.bg",
    "//   * VehicleStep.isc, for the make / colour / volume-type / coupe / kind lists;",
    "//   * CommonAjax/GetVehicleModels.isc, for each make's models.",
    "// Regenerate with: node scripts/build-vehicle-data.mjs --capture <page.json>",
    `// Generated: ${new Date().toISOString()}`,
    "",
    `const REQUEST_VEHICLE_DATA = ${JSON.stringify(data)};`,
    "",
  ].join("\n");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, header, "utf8");
}

async function main() {
  const page = JSON.parse(fs.readFileSync(capturePath, "utf8"));
  const makesWithIds = captureMakes(page);
  const makes = makesWithIds.map((make) => make.text);
  const colours = captureOptions(page, "vehicle_colour_id");
  const volumeTypes = captureOptions(page, "vehicle_type_id");
  const coupes = captureOptions(page, "vehicle_coupe_id");
  const vehicleKinds = captureOptions(page, "vehicle_vehiclehp_id");

  if (makes.length < 100) {
    throw new Error(
      `Only ${makes.length} makes were found - is this the right capture?`
    );
  }

  console.log(
    `Makes: ${makes.length}, colours: ${colours.length}, ` +
      `volume types: ${volumeTypes.length}, coupes: ${coupes.length}, ` +
      `kinds: ${vehicleKinds.length}. Loading models…`
  );

  const cache = readCache();
  const pending = makesWithIds.filter((make) => !Array.isArray(cache[make.text]));
  const batch = batchLimit > 0 ? pending.slice(0, batchLimit) : pending;

  console.log(
    `Makes: ${makes.length}, colours: ${colours.length}, ` +
      `volume types: ${volumeTypes.length}, coupes: ${coupes.length}, ` +
      `kinds: ${vehicleKinds.length}. ` +
      `${Object.keys(cache).length} already cached, ${batch.length} to load.`
  );

  let done = 0;
  for (const make of batch) {
    const models = await fetchModels(make);
    cache[make.text] = models;
    done += 1;
    if (done % 10 === 0 || done === batch.length) {
      writeCache(cache);
      console.log(
        `  ${done}/${batch.length} in this batch ` +
          `(${Object.keys(cache).length}/${makes.length} overall)`
      );
    }
    await delay(requestDelay);
  }
  writeCache(cache);

  const missing = makesWithIds.filter((make) => !Array.isArray(cache[make.text]));
  if (missing.length > 0) {
    console.log(
      `Harvested ${makes.length - missing.length}/${makes.length} makes. ` +
        `Re-run the command to continue (the cache is kept in ` +
        `${path.relative(ROOT, cachePath)}).`
    );
    return;
  }

  const models = {};
  for (const make of makesWithIds) models[make.text] = cache[make.text];

  const data = { makes, models, colours, volumeTypes, coupes, vehicleKinds };
  writeData(data);

  const modelCount = Object.values(models).reduce(
    (sum, list) => sum + list.length,
    0
  );
  const bytes = fs.statSync(outPath).size;
  console.log(
    `Wrote ${path.relative(ROOT, outPath)}: ` +
      `${makes.length} makes, ${modelCount} model names, ` +
      `${colours.length} colours, ${volumeTypes.length} volume types, ` +
      `${coupes.length} coupes, ${vehicleKinds.length} kinds ` +
      `(${Math.round(bytes / 1024)} KB).`
  );
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});

