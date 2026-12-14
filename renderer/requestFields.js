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
//        Car brand: BMW
//        Color: ЧЕРЕН
//        Country: Турция
//        Car model: X1
//        Engine number: ABC123
//        Vehicle type by volume: Леки автомобили от 1601 см3 до 1800 см3
//        Engine capacity: 1798
//        Coupe: Седан
//        Vehicle kind: Лек автомобил до 120 Kw
//        Seats: 5
//        Doors: 4
//        Alarm: Да
//        Mode: express
//
//        <the broker's own words, when there are any>
//
//      The mode is LAST and always present. Express writes the facts above (and
//      requires the ones Bulins requires); Standard writes only the mode line, so
//      an older office client - which stops at the first label it does not know -
//      still reads every fact that comes before it.
//
//      The words come from the form's optional message box (REQUEST_MESSAGE_FIELD)
//      and are written under the block, so the office reads them as the request's
//      opening message. A correction carries them back into the box, so nothing is
//      lost by sending the request again. The office renders the block as
//      translated rows (parseBrokerInfo) and those words on their own, so nothing
//      is read twice.

// The required values are the ones an employee cannot safely invent: the policy
// numbers and dates come from the blanc. Everything else only helps.
// The countries are the ones the Bulins border form lists, in BULGARIAN: that
// select is filled by matching the option's text, so the value the broker sends
// has to be the Bulgarian name ("Турция", not "Turkey"). The names are not
// translated here: the browser's own ICU data knows every ISO 3166-1 code, and
// is asked for the Bulgarian name. A few names are overridden because Bulins
// spells them the short way (САЩ, Великобритания, Холандия...).
const REQUEST_COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ " +
  "BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR " +
  "CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU " +
  "ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ " +
  "LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ " +
  "MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF " +
  "PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI " +
  "SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR " +
  "TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK"
).split(" ");

const REQUEST_COUNTRY_NAME_OVERRIDES_BG = {
  TR: "Турция",
  US: "САЩ",
  GB: "Великобритания",
  NL: "Холандия",
  MK: "Македония",
};

// What a broker may type instead of the Bulgarian name: the English and Turkish
// spellings (ICU says "Türkiye" for Turkey today), and the short names Bulins
// uses. The filter checks these too, so "turkey" finds Турция in an English UI.
const REQUEST_COUNTRY_ALIASES = {
  TR: ["Turkey", "Türkiye", "Turkiye"],
  US: ["USA", "United States"],
  GB: ["UK", "United Kingdom", "Britain", "England"],
  NL: ["Netherlands", "Holland"],
  MK: ["Macedonia", "North Macedonia"],
  AE: ["UAE", "United Arab Emirates"],
};

// The visible name in a non-Bulgarian UI, where the browser's ICU wording is
// not the one the brokers use ("Türkiye" for Turkey, for instance). The value
// is not affected: it is always the Bulgarian name.
const REQUEST_COUNTRY_LOCAL_OVERRIDES = {
  en: {
    TR: "Turkey",
    US: "United States",
    GB: "United Kingdom",
    NL: "Netherlands",
    MK: "North Macedonia",
  },
  tr: {
    TR: "Türkiye",
    US: "Amerika Birleşik Devletleri",
    GB: "Birleşik Krallık",
    NL: "Hollanda",
    MK: "Kuzey Makedonya",
  },
};

/** The Bulgarian name of an ISO 3166-1 region code. */
function requestCountryNameBg(code) {
  const key = String(code || "").toUpperCase();
  if (REQUEST_COUNTRY_NAME_OVERRIDES_BG[key]) return REQUEST_COUNTRY_NAME_OVERRIDES_BG[key];
  try {
    const names = new Intl.DisplayNames(["bg"], { type: "region" });
    return names.of(key) || key;
  } catch {
    return key;
  }
}

/** The same region in the broker's language, for the visible option label. */
function requestCountryName(code, lang) {
  const key = String(code || "").toUpperCase();
  const bulgarian = requestCountryNameBg(key);
  const language = String(lang || "bg").toLowerCase();
  if (language === "bg") return bulgarian;
  const overrides = REQUEST_COUNTRY_LOCAL_OVERRIDES[language];
  if (overrides && overrides[key]) return overrides[key];
  try {
    const names = new Intl.DisplayNames([language], { type: "region" });
    return names.of(key) || bulgarian;
  } catch {
    return bulgarian;
  }
}

/**
 * The country options of the form: the value is always the Bulgarian name the
 * Bulins select is matched against, the label is what the broker reads (the
 * local name too, when it is not Bulgarian).
 *
 * @param {string} [lang]  The UI language ("bg", "en", "tr").
 * @returns {Array<{code: string, value: string, label: string, aliases: string[]}>}
 */
function requestCountryOptions(lang) {
  const language = String(lang || "bg").toLowerCase() || "bg";
  return REQUEST_COUNTRY_CODES.map((code) => {
    const value = requestCountryNameBg(code);
    const local = requestCountryName(code, language);
    return {
      code,
      value,
      label: language === "bg" || local === value ? value : `${local} — ${value}`,
      aliases: REQUEST_COUNTRY_ALIASES[code] || [],
    };
  }).sort((a, b) => a.value.localeCompare(b.value, "bg"));
}

// The broker's country starts as the one most of them insure: Turkey, as the
// Bulins form spells it.
const REQUEST_DEFAULT_COUNTRY = requestCountryNameBg("TR");

// ---------------------------------------------------------------------------
// The two request modes
// ---------------------------------------------------------------------------
// Express asks for everything the Bulins vehicle form needs, so the office can
// issue the policy straight away. Standard asks only for the policy details and
// the files; the office fills in the rest, which takes longer. The names are the
// broker's language for the outcome, not for the amount of typing.
const REQUEST_MODE_EXPRESS = "express";
const REQUEST_MODE_STANDARD = "standard";
const REQUEST_MODES = [REQUEST_MODE_EXPRESS, REQUEST_MODE_STANDARD];
const DEFAULT_REQUEST_MODE = REQUEST_MODE_EXPRESS;

/** "express" or "standard"; anything else (an old request) is express. */
function normalizeRequestMode(value) {
  const text = String(value === undefined || value === null ? "" : value)
    .trim()
    .toLowerCase();
  return REQUEST_MODES.indexOf(text) !== -1 ? text : DEFAULT_REQUEST_MODE;
}

// ---------------------------------------------------------------------------
// The vehicle options copied from the Bulins form
// ---------------------------------------------------------------------------
// renderer/requestVehicleData.js is generated from the portal itself. Values are
// the portal's own option texts: the office's fill pass matches a Bulins select
// by its text, so the broker must choose the exact words the portal shows
// ("BMW", "ЧЕРЕН", "Лек автомобил до 120 Kw"), never a translation.
const REQUEST_OTHER_MAKE = "Друга ...";
const REQUEST_OTHER_MODEL = "Друг ...";
const REQUEST_ALARM_YES = "Да";
const REQUEST_ALARM_NO = "Не";

function requestVehicleData() {
  try {
    return typeof REQUEST_VEHICLE_DATA === "object" && REQUEST_VEHICLE_DATA
      ? REQUEST_VEHICLE_DATA
      : null;
  } catch {
    return null;
  }
}

function requestVehicleList(name) {
  const data = requestVehicleData();
  return data && Array.isArray(data[name]) ? data[name] : [];
}

function requestTextOptions(list) {
  return (Array.isArray(list) ? list : []).map((text) => ({
    value: String(text),
    label: String(text),
  }));
}

function requestMakeOptions() {
  return requestTextOptions(requestVehicleList("makes"));
}

function requestColourOptions() {
  return requestTextOptions(requestVehicleList("colours"));
}

function requestVolumeTypeOptions() {
  return requestTextOptions(requestVehicleList("volumeTypes"));
}

function requestCoupeOptions() {
  return requestTextOptions(requestVehicleList("coupes"));
}

function requestVehicleKindOptions() {
  return requestTextOptions(requestVehicleList("vehicleKinds"));
}

/** The models Bulins offers for one make (empty until a make is chosen). */
function requestCarModelOptions(make) {
  const text = String(make === undefined || make === null ? "" : make).trim();
  const data = requestVehicleData();
  if (!text || !data || !data.models || !Array.isArray(data.models[text])) {
    return [];
  }
  return requestTextOptions(data.models[text]);
}


// Client and car first, then the insurance details: each group is its own
// section on the form (see REQUEST_FORM_GROUPS below). Express asks for the facts
// the Bulins form needs and requires the ones Bulins itself requires; Standard
// shows only the insurance group, so a broker can send a request with less.
const REQUEST_CLIENT_FIELDS = [
  {
    key: "country",
    labelKey: "requests.fields.country",
    type: "country",
    options: requestCountryOptions,
    defaultValue: REQUEST_DEFAULT_COUNTRY,
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "clientName",
    labelKey: "requests.fields.clientName",
    maxLength: 80,
    autocomplete: "name",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "address",
    labelKey: "requests.fields.address",
    maxLength: 120,
    autocomplete: "street-address",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
];

const REQUEST_CAR_FIELDS = [
  {
    key: "chassisNumber",
    labelKey: "requests.fields.chassisNumber",
    maxLength: 50,
    autocomplete: "off",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "engineNumber",
    labelKey: "requests.fields.engineNumber",
    maxLength: 50,
    autocomplete: "off",
  },
  {
    key: "carBrand",
    labelKey: "requests.fields.carBrand",
    type: "searchable",
    options: requestMakeOptions,
    placeholderKey: "requests.form.carBrandPlaceholder",
    noMatchKey: "requests.form.carBrandNoMatch",
    toggleKey: "requests.form.carBrandToggle",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "carBrandOther",
    labelKey: "requests.fields.carBrandOther",
    maxLength: 50,
    autocomplete: "off",
    placeholderKey: "requests.form.otherPlaceholder",
    conditional: { key: "carBrand", value: REQUEST_OTHER_MAKE },
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "carModel",
    labelKey: "requests.fields.carModel",
    type: "searchable",
    options: () => [],
    placeholderKey: "requests.form.carModelPlaceholder",
    noMatchKey: "requests.form.carModelNoMatch",
    toggleKey: "requests.form.carModelToggle",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "carModelOther",
    labelKey: "requests.fields.carModelOther",
    maxLength: 50,
    autocomplete: "off",
    placeholderKey: "requests.form.otherPlaceholder",
    conditional: { key: "carModel", value: REQUEST_OTHER_MODEL },
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "vehicleTypeVolume",
    labelKey: "requests.fields.vehicleTypeVolume",
    type: "select",
    options: requestVolumeTypeOptions,
  },
  {
    key: "engineCapacity",
    labelKey: "requests.fields.engineCapacity",
    maxLength: 10,
    inputMode: "numeric",
    autocomplete: "off",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "coupe",
    labelKey: "requests.fields.coupe",
    type: "select",
    options: requestCoupeOptions,
  },
  {
    key: "vehicleKind",
    labelKey: "requests.fields.vehicleKind",
    type: "select",
    options: requestVehicleKindOptions,
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "color",
    labelKey: "requests.fields.color",
    type: "searchable",
    options: requestColourOptions,
    placeholderKey: "requests.form.colourPlaceholder",
    noMatchKey: "requests.form.colourNoMatch",
    toggleKey: "requests.form.colourToggle",
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "seats",
    labelKey: "requests.fields.seats",
    type: "number",
    numeric: true,
    min: 1,
    max: 99,
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
  {
    key: "doors",
    labelKey: "requests.fields.doors",
    type: "number",
    numeric: true,
    min: 1,
    max: 9,
  },
  {
    key: "alarm",
    labelKey: "requests.fields.alarm",
    type: "select",
    options: [REQUEST_ALARM_YES, REQUEST_ALARM_NO],
    defaultValue: REQUEST_ALARM_YES,
    requiredIn: [REQUEST_MODE_EXPRESS],
  },
];

const REQUEST_INFO_FIELDS = REQUEST_CLIENT_FIELDS.concat(REQUEST_CAR_FIELDS);

/** Whether a field's conditional sibling is on its "other" option. */
function requestFieldConditionMet(field, values) {
  const on = field && field.conditional;
  if (!on) return true;
  return requestFieldValue(values, on.key) === on.value;
}

/** Whether this field must be filled in for the given mode. */
function requestFieldRequired(field, mode, values) {
  if (!field) return false;
  if (field.required) return true;
  const modes = Array.isArray(field.requiredIn) ? field.requiredIn : [];
  if (modes.indexOf(normalizeRequestMode(mode)) === -1) return false;
  return requestFieldConditionMet(field, values);
}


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

// The broker's own words to the office, typed under the facts. Optional: plenty
// of requests say everything their fields say, and a box that had to be filled
// would only make the broker write something the office does not need. It is the
// one multi-line field, and its line breaks are kept in the body.
const REQUEST_MESSAGE_FIELD = {
  key: "message",
  labelKey: "requests.fields.message",
  placeholderKey: "requests.form.messagePlaceholder",
  type: "textarea",
  rows: 4,
  maxLength: 2000,
  autocomplete: "off",
};

const REQUEST_FIELDS = REQUEST_INFO_FIELDS.concat(
  REQUEST_POLICY_FIELDS,
  [REQUEST_MESSAGE_FIELD]
);

// How the form is laid out: the client and car facts first, the policy details
// last. Express shows all three groups; Standard shows only the insurance one.
// The read-only view of a request uses the same groups (for its own mode), so
// what the broker typed and what the office reads are grouped alike.
const REQUEST_FORM_GROUPS = [
  {
    key: "client",
    labelKey: "requests.groups.client",
    optional: true,
    fields: REQUEST_CLIENT_FIELDS,
  },
  {
    key: "car",
    labelKey: "requests.groups.car",
    optional: true,
    fields: REQUEST_CAR_FIELDS,
  },
  {
    key: "insurance",
    labelKey: "requests.groups.insurance",
    optional: false,
    fields: REQUEST_POLICY_FIELDS,
  },
];

/** The groups the form (and the read-only view) shows for a mode. */
function requestGroupsForMode(mode) {
  const current = normalizeRequestMode(mode);
  if (current === REQUEST_MODE_STANDARD) {
    return REQUEST_FORM_GROUPS.filter((group) => group.key === "insurance");
  }
  return REQUEST_FORM_GROUPS;
}

// A request without at least one attached file cannot be acted on: the office
// needs the document it is asked to issue.
const MIN_REQUEST_FILES = 1;
const MAX_REQUEST_FILES = 5;
const MAX_REQUEST_FILE_BYTES = 10 * 1024 * 1024;

// The files a request may carry: what the office can actually use - the scanned
// document or a photo of it. The picker offers only these, and the form refuses
// anything else, INCLUDING a file dragged onto the drop area (a picker filter is
// a hint, not a rule: a drop never sees it).
const REQUEST_FILE_ACCEPT = ".pdf,image/*";
const REQUEST_IMAGE_FILE_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "heic",
  "heif",
  "tif",
  "tiff",
];

/** The lower-case extension of a file name, or "". */
function requestFileExtension(filename) {
  const name = String(filename === undefined || filename === null ? "" : filename)
    .trim()
    .toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1);
}

/**
 * Whether a file may be attached to a request: a PDF or a picture.
 *
 * Both shapes are accepted - a picker's `File` (`name`, `type`) and a request's
 * stored document (`filename`, `mimeType`) - because the same rule checks what
 * is being added and what a request already carries.
 *
 * @param {{name?: string, type?: string, filename?: string, mimeType?: string}} file
 * @returns {boolean}
 */
function isAcceptedRequestFile(file) {
  if (!file || typeof file !== "object") return false;
  const mime = String(file.mimeType || file.type || "")
    .trim()
    .toLowerCase();
  if (mime === "application/pdf") return true;
  if (mime.startsWith("image/")) return true;
  // Browsers report application/octet-stream for some uploads, so the name is
  // the fallback the rule has to trust.
  const extension = requestFileExtension(file.filename || file.name);
  if (extension === "pdf") return true;
  return REQUEST_IMAGE_FILE_EXTENSIONS.indexOf(extension) !== -1;
}

// Fixed on purpose: the office client matches these exact words. New facts are
// APPENDED, never inserted: an older office client stops at the first label it
// does not know, and must still read the seven facts before it. `mode` is last
// for the same reason.
const REQUEST_INFO_MARKER = "[Broker info]";
const REQUEST_INFO_KEYS = [
  ["clientName", "Client name"],
  ["address", "Address"],
  ["chassisNumber", "Chassis number"],
  ["carBrand", "Car brand"],
  ["color", "Color"],
  ["country", "Country"],
  ["carModel", "Car model"],
  ["engineNumber", "Engine number"],
  ["carBrandOther", "Other car brand"],
  ["carModelOther", "Other car model"],
  ["vehicleTypeVolume", "Vehicle type by volume"],
  ["engineCapacity", "Engine capacity"],
  ["coupe", "Coupe"],
  ["vehicleKind", "Vehicle kind"],
  ["seats", "Seats"],
  ["doors", "Doors"],
  ["alarm", "Alarm"],
  ["mode", "Mode"],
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

/**
 * The labelled client/vehicle block, plus the mode. The mode is always written,
 * last, so the office knows how the request was made and an older office client
 * (which stops at the first label it does not know) still reads every fact above
 * it.
 */
function buildRequestInfoBlock(values, mode) {
  const current = normalizeRequestMode(mode);
  const lines = [];
  if (current === REQUEST_MODE_EXPRESS) {
    for (const [key, label] of REQUEST_INFO_KEYS) {
      if (key === "mode") continue;
      const value = requestFieldValue(values, key);
      if (value) lines.push(`${label}: ${value}`);
    }
  }
  lines.push(`Mode: ${current}`);
  return [REQUEST_INFO_MARKER].concat(lines).join("\n");
}

/** The body: the info block, a blank line, then the broker's own message. */
function buildRequestBody(values, message, mode) {
  const block = buildRequestInfoBlock(values, mode);
  const text = String(message === undefined || message === null ? "" : message)
    .replace(/\r\n?/g, "\n")
    .trim();
  return [block, text].filter(Boolean).join("\n\n");
}

/**
 * The broker's own words, with their line breaks kept.
 *
 * requestFieldValue() flattens every value to one line, which is right for a name
 * or a number and wrong for a message: a broker writing two paragraphs means
 * them. buildRequestBody() normalises the line endings itself.
 */
function requestMessageValue(values) {
  if (!values || values.message === undefined || values.message === null) return "";
  return String(values.message).replace(/\r\n?/g, "\n").trim();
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
 * Express requires the facts the Bulins form needs; Standard only requires the
 * policy details and the files. The "other" make/model text is required exactly
 * when its select is on the portal's "other" option.
 *
 * @param {Object} values
 * @param {Array} documents  The files already picked.
 * @param {string} [mode]  "express" or "standard".
 * @returns {Array<{key: string, messageKey: string, labelKey?: string}>}
 */
function validateRequestValues(values, documents, mode) {
  const current = normalizeRequestMode(mode);
  const errors = [];
  const checked =
    current === REQUEST_MODE_EXPRESS
      ? REQUEST_INFO_FIELDS.concat(REQUEST_POLICY_FIELDS)
      : REQUEST_POLICY_FIELDS;

  for (const field of checked) {
    if (!requestFieldRequired(field, current, values)) continue;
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

  for (const key of ["seats", "doors"]) {
    const value = requestFieldValue(values, key);
    if (!value) continue;
    const number = Number(value);
    if (!/^\d+$/.test(value) || number <= 0) {
      errors.push({
        key,
        messageKey: "requests.form.positiveNumber",
        labelKey: `requests.fields.${key}`,
      });
    }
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

/** The values with the "other" text dropped when its select is not on "other". */
function requestCleanValues(values) {
  const clean = Object.assign({}, values);
  if (requestFieldValue(clean, "carBrand") !== REQUEST_OTHER_MAKE) {
    clean.carBrandOther = "";
  }
  if (requestFieldValue(clean, "carModel") !== REQUEST_OTHER_MODEL) {
    clean.carModelOther = "";
  }
  return clean;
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
function buildRequestPayload(values, documents, mode) {
  const current = normalizeRequestMode(mode);
  const clean = requestCleanValues(values);
  const subject = buildRequestSubject(clean);
  const payload = {
    subject,
    // The broker's own words travel in the body, under the info block, so the
    // office reads them as the request's opening message. The mode is always in
    // the block, so the body can never be empty; the subject stays the fallback.
    body:
      buildRequestBody(clean, requestMessageValue(clean), current) || subject,
    mode: current,
    carNumber: requestFieldValue(clean, "carNumber"),
    blancNumber: Number(requestFieldValue(clean, "blancNumber")),
    duration: requestFieldValue(clean, "duration"),
    vehicleType: requestFieldValue(clean, "vehicleType"),
    startDate: requestFieldValue(clean, "startDate"),
    documents: (Array.isArray(documents) ? documents : []).map((file) => ({
      filename: file.filename,
      mimeType: file.mimeType,
      base64: file.base64,
    })),
  };
  if (current === REQUEST_MODE_EXPRESS) {
    for (const [key] of REQUEST_INFO_KEYS) {
      if (key === "mode") continue;
      payload[key] = requestFieldValue(clean, key);
    }
  }
  return payload;
}
