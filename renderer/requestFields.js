"use strict";

// The fields a broker request is made of, and the text it is sent as.
//
// Pure, DOM-free helpers (like requestsSearch.js / requestsStatus.js), so the
// same rules run in the page and in the Node test harness
// (test/client/requestFields.test.cjs).
//
// Two things live here:
//
//   1. The form model. The page renders the new-request form from these
//      definitions, validates the values against them and builds the payload,
//      so the form, the validation and the payload can never drift apart.
//
//   2. The body text. The request's `body` is what the office reads, and it is
//      also the broker's opening message, so the client and vehicle facts are
//      written into it as labelled lines. The labels are FIXED ENGLISH KEYS
//      (never translated), which is what lets the office client parse them
//      whatever language the broker is using:
//
//        [Broker info]
//        Client name: Иван Иванов
//        Address: София, ул. „Витоша“ 12
//        Chassis number: WVWZZZ1JZ3W386752
//        Car brand: Volkswagen
//        Color: Черен
//
//        <the broker's own words, when there are any>
//
//      Writing to the office is done in the request's conversation, not on the
//      form, so a new request has no words of its own; a correction carries the
//      words the request was sent with, so nothing is lost by sending it again.
//      The office renders the block as translated rows (parseBrokerInfo) and
//      those words on its own, so nothing is read twice.

// The required values are the ones an employee cannot safely invent: the policy
// numbers and dates come from the blanc. Everything else only helps.
const REQUEST_INFO_FIELDS = [
  {
    key: "clientName",
    labelKey: "requests.fields.clientName",
    maxLength: 80,
    autocomplete: "name",
  },
  {
    key: "address",
    labelKey: "requests.fields.address",
    maxLength: 120,
    autocomplete: "street-address",
  },
  {
    key: "chassisNumber",
    labelKey: "requests.fields.chassisNumber",
    maxLength: 50,
    autocomplete: "off",
  },
  {
    key: "carBrand",
    labelKey: "requests.fields.carBrand",
    maxLength: 50,
    autocomplete: "off",
  },
  {
    key: "color",
    labelKey: "requests.fields.color",
    maxLength: 30,
    autocomplete: "off",
  },
];

const REQUEST_DURATIONS = ["15 дена", "1 месец", "3 месеца"];
const REQUEST_VEHICLE_TYPES = ["Automobile", "Motor", "Bus", "Trailer"];

const REQUEST_POLICY_FIELDS = [
  {
    key: "carNumber",
    labelKey: "requests.fields.carNumber",
    maxLength: 50,
    required: true,
    autocomplete: "off",
  },
  {
    key: "blancNumber",
    labelKey: "requests.fields.blancNumber",
    type: "number",
    required: true,
    numeric: true,
    autocomplete: "off",
  },
  {
    key: "duration",
    labelKey: "requests.fields.duration",
    type: "select",
    options: REQUEST_DURATIONS,
    required: true,
  },
  {
    key: "vehicleType",
    labelKey: "requests.fields.vehicleType",
    type: "select",
    options: REQUEST_VEHICLE_TYPES,
    required: true,
  },
  {
    key: "startDate",
    labelKey: "requests.fields.startDate",
    type: "date",
    required: true,
  },
];

const REQUEST_FIELDS = REQUEST_INFO_FIELDS.concat(REQUEST_POLICY_FIELDS);

// A request without at least one attached file cannot be acted on: the office
// needs the document it is asked to issue.
const MIN_REQUEST_FILES = 1;
const MAX_REQUEST_FILES = 5;
const MAX_REQUEST_FILE_BYTES = 10 * 1024 * 1024;

// Fixed on purpose: the office client matches these exact words.
const REQUEST_INFO_MARKER = "[Broker info]";
const REQUEST_INFO_KEYS = [
  ["clientName", "Client name"],
  ["address", "Address"],
  ["chassisNumber", "Chassis number"],
  ["carBrand", "Car brand"],
  ["color", "Color"],
];

// The subject the server still expects, composed from the required values so an
// employee sees the essentials before opening anything. {placeholders} are
// filled here; the wording is translated in common.js.
const REQUEST_SUBJECT_TEMPLATE =
  "Duration: {duration}, Starting Date: {startDate}, Blanc Number: {blancNumber}";

function requestText(key, fallback) {
  if (typeof t === "function") {
    const value = t(key);
    if (value && value !== key) return value;
  }
  return fallback;
}

function requestFormat(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (match, key) =>
    values && values[key] !== undefined && values[key] !== null
      ? String(values[key])
      : match
  );
}

/** The trimmed text of one value, whatever the caller passed. */
function requestFieldValue(values, key) {
  if (!values || values[key] === undefined || values[key] === null) return "";
  return String(values[key]).replace(/\s+/g, " ").trim();
}

/** The field definition of one key, or null. */
function requestField(key) {
  return REQUEST_FIELDS.find((field) => field.key === key) || null;
}

/** "2026-12-01" -> "01/12/2026"; anything else is returned as it came. */
function requestDayDisplay(value) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) return text;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * The subject the request is sent with - the office still requires one, and
 * this is the line an employee reads on the card.
 */
function buildRequestSubject(values) {
  const subject = requestFormat(
    requestText("requests.subjectTemplate", REQUEST_SUBJECT_TEMPLATE),
    {
      duration: requestFieldValue(values, "duration"),
      startDate: requestDayDisplay(requestFieldValue(values, "startDate")),
      blancNumber: requestFieldValue(values, "blancNumber"),
    }
  )
    .replace(/\s+/g, " ")
    .trim();
  // The server caps the subject at 150 characters.
  return subject.slice(0, 150);
}

/** The labelled client/vehicle block, or "" when nothing was filled in. */
function buildRequestInfoBlock(values) {
  const lines = [];
  for (const [key, label] of REQUEST_INFO_KEYS) {
    const value = requestFieldValue(values, key);
    if (value) lines.push(`${label}: ${value}`);
  }
  if (lines.length === 0) return "";
  return [REQUEST_INFO_MARKER].concat(lines).join("\n");
}

/** The body: the info block, a blank line, then the broker's own message. */
function buildRequestBody(values, message) {
  const block = buildRequestInfoBlock(values);
  const text = String(message === undefined || message === null ? "" : message)
    .replace(/\r\n?/g, "\n")
    .trim();
  return [block, text].filter(Boolean).join("\n\n");
}

function requestInfoLabelMap() {
  const map = new Map();
  for (const [key, label] of REQUEST_INFO_KEYS) {
    map.set(label.toLowerCase(), key);
  }
  return map;
}

/**
 * The client/vehicle facts a body carries. Unknown text is ignored, so a body
 * that is only a message (or today's plain message) yields empty values.
 *
 * @param {string} body
 * @returns {{clientName: string, address: string, chassisNumber: string,
 *   carBrand: string, color: string}}
 */
function parseBrokerInfo(body) {
  const info = {};
  for (const [key] of REQUEST_INFO_KEYS) info[key] = "";

  const text = String(body === undefined || body === null ? "" : body).replace(
    /\r\n?/g,
    "\n"
  );
  if (!text.trim()) return info;

  const lines = text.split("\n");
  const marker = REQUEST_INFO_MARKER.toLowerCase();
  let start = lines.findIndex((line) => line.trim().toLowerCase() === marker);
  start = start >= 0 ? start + 1 : 0;

  const labels = requestInfoLabelMap();
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) break;
    const match = /^([A-Za-z][A-Za-z ]*):\s*(.*)$/.exec(line);
    if (!match) break;
    const key = labels.get(match[1].trim().toLowerCase());
    if (!key) break;
    info[key] = match[2].trim();
  }
  return info;
}

/** The body without the info block: the broker's own words only. */
function requestMessageText(body) {
  const text = String(body === undefined || body === null ? "" : body).replace(
    /\r\n?/g,
    "\n"
  );
  const lines = text.split("\n");
  const marker = REQUEST_INFO_MARKER.toLowerCase();
  const start = lines.findIndex((line) => line.trim().toLowerCase() === marker);
  if (start < 0) return text.trim();

  let end = start + 1;
  while (end < lines.length && lines[end].trim()) end++;

  return [
    lines.slice(0, start).join("\n").trim(),
    lines.slice(end).join("\n").trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * What is still wrong with a form. Each error carries the field it belongs to
 * (so the page can outline it) and the i18n key that explains it.
 *
 * @param {Object} values
 * @param {Array} documents  The files already picked.
 * @returns {Array<{key: string, messageKey: string, labelKey?: string}>}
 */
function validateRequestValues(values, documents) {
  const errors = [];
  for (const field of REQUEST_POLICY_FIELDS) {
    if (!field.required) continue;
    if (requestFieldValue(values, field.key)) continue;
    errors.push({
      key: field.key,
      messageKey: "requests.form.required",
      labelKey: field.labelKey,
    });
  }

  const blanc = requestFieldValue(values, "blancNumber");
  if (blanc && (!/^\d+$/.test(blanc) || Number(blanc) <= 0)) {
    errors.push({
      key: "blancNumber",
      messageKey: "requests.form.blancInvalid",
      labelKey: "requests.fields.blancNumber",
    });
  }

  const files = Array.isArray(documents) ? documents.length : 0;
  if (files < MIN_REQUEST_FILES) {
    errors.push({ key: "documents", messageKey: "requests.form.filesRequired" });
  } else if (files > MAX_REQUEST_FILES) {
    errors.push({
      key: "documents",
      messageKey: "requests.form.tooManyFiles",
      values: { n: MAX_REQUEST_FILES },
    });
  }
  return errors;
}

/**
 * The body of POST /client/requests, built from the form values.
 *
 * The client/vehicle facts travel BOTH ways on purpose: inside the readable
 * body (so the office can show them today) and as top-level keys (so a server
 * that stores them later needs no change here). The server ignores what it does
 * not know.
 *
 * @param {Object} values
 * @param {Array<{filename: string, mimeType: string, base64: string}>} documents
 * @returns {Object}
 */
function buildRequestPayload(values, documents) {
  const subject = buildRequestSubject(values);
  const payload = {
    subject,
    // The broker's own words travel with the conversation now, so the body is
    // often just the info block. When it would be empty - no client/vehicle
    // facts, no earlier message carried over by a correction - the subject is
    // sent instead, so the office never receives a request with nothing in it.
    body:
      buildRequestBody(values, requestFieldValue(values, "message")) || subject,
    carNumber: requestFieldValue(values, "carNumber"),
    blancNumber: Number(requestFieldValue(values, "blancNumber")),
    duration: requestFieldValue(values, "duration"),
    vehicleType: requestFieldValue(values, "vehicleType"),
    startDate: requestFieldValue(values, "startDate"),
    documents: (Array.isArray(documents) ? documents : []).map((file) => ({
      filename: file.filename,
      mimeType: file.mimeType,
      base64: file.base64,
    })),
  };
  for (const [key] of REQUEST_INFO_KEYS) {
    payload[key] = requestFieldValue(values, key);
  }
  return payload;
}
