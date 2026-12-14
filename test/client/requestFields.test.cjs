"use strict";

// Node test for renderer/requestFields.js - the broker request's form model and
// the text it is sent as. Runs the REAL renderer file in a vm.
//
// Run with:  node test/client/requestFields.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CTX = { console };
vm.createContext(CTX);
// The generated lists are loaded first: requestFields.js reads them through the
// guarded helpers, so the test runs the data the client ships.
vm.runInContext(
  fs.readFileSync(
    path.join(__dirname, "..", "..", "renderer", "requestVehicleData.js"),
    "utf8"
  ),
  CTX,
  { filename: "requestVehicleData.js" }
);
const SOURCE = fs.readFileSync(
  path.join(__dirname, "..", "..", "renderer", "requestFields.js"),
  "utf8"
);
// `const` bindings are not properties of the sandbox object, so the model is
// copied onto it explicitly (the functions are visible on their own).
const EXPORTED = [
  "REQUEST_INFO_FIELDS",
  "REQUEST_CLIENT_FIELDS",
  "REQUEST_CAR_FIELDS",
  "REQUEST_FORM_GROUPS",
  "REQUEST_DEFAULT_COUNTRY",
  "REQUEST_POLICY_FIELDS",
  "REQUEST_FIELDS",
  "MIN_REQUEST_FILES",
  "MAX_REQUEST_FILES",
  "REQUEST_INFO_MARKER",
  "REQUEST_FILE_ACCEPT",
  "REQUEST_MODE_EXPRESS",
  "REQUEST_MODE_STANDARD",
  "REQUEST_MODES",
  "DEFAULT_REQUEST_MODE",
  "REQUEST_OTHER_MAKE",
  "REQUEST_OTHER_MODEL",
  "REQUEST_ALARM_YES",
  "REQUEST_ALARM_NO",
];
vm.runInContext(
  SOURCE +
    "\n" +
    EXPORTED.map((name) => `this.${name} = ${name};`).join("\n"),
  CTX,
  { filename: "requestFields.js" }
);
const {
  REQUEST_INFO_FIELDS,
  REQUEST_CLIENT_FIELDS,
  REQUEST_CAR_FIELDS,
  REQUEST_FORM_GROUPS,
  REQUEST_DEFAULT_COUNTRY,
  REQUEST_POLICY_FIELDS,
  REQUEST_FIELDS,
  MIN_REQUEST_FILES,
  MAX_REQUEST_FILES,
  REQUEST_INFO_MARKER,
  REQUEST_FILE_ACCEPT,
  REQUEST_MODE_EXPRESS,
  REQUEST_MODE_STANDARD,
  REQUEST_MODES,
  DEFAULT_REQUEST_MODE,
  REQUEST_OTHER_MAKE,
  REQUEST_OTHER_MODEL,
  REQUEST_ALARM_YES,
  REQUEST_ALARM_NO,
  buildRequestSubject,
  buildRequestInfoBlock,
  buildRequestBody,
  buildRequestPayload,
  parseBrokerInfo,
  requestMessageText,
  requestDayDisplay,
  validateRequestValues,
  isAcceptedRequestFile,
  requestFileExtension,
  requestCountryOptions,
  requestFieldRequired,
  requestGroupsForMode,
  requestMakeOptions,
  requestCarModelOptions,
  requestColourOptions,
  requestVolumeTypeOptions,
  requestCoupeOptions,
  requestVehicleKindOptions,
} = CTX;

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
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label || "value"}: expected ${e}, got ${a}`);
}
function ok(value, label) {
  if (!value) throw new Error(label || "expected a truthy value");
}

const VALUES = {
  country: "Турция",
  clientName: "Иван Иванов",
  address: "София, ул. „Витоша“ 12",
  chassisNumber: "WVWZZZ1JZ3W386752",
  engineNumber: "ABC123456",
  carBrand: "Volkswagen",
  carModel: "Passat",
  color: "ЧЕРЕН",
  vehicleTypeVolume: "Леки автомобили от 1601 см3 до 1800 см3",
  engineCapacity: "1798",
  coupe: "Седан",
  vehicleKind: "Лек автомобил до 120 Kw",
  seats: "5",
  doors: "4",
  alarm: "Да",
  carNumber: "CB1234AB",
  blancNumber: "174505",
  duration: "1 месец",
  vehicleType: "Automobile",
  startDate: "2026-12-01",
  message: "Моля, издайте полицата.",
};

/** Every parsed fact, empty - what parseBrokerInfo returns for a plain body. */
function emptyInfo() {
  return parseBrokerInfo("");
}
const FILES = [{ filename: "id.pdf", mimeType: "application/pdf", base64: "AA==" }];

// ---------------------------------------------------------------------------
// 1) The model
// ---------------------------------------------------------------------------

check("the client and vehicle fields are in their groups", () => {
  eq(
    REQUEST_INFO_FIELDS.map((field) => field.key),
    [
      "country",
      "clientName",
      "address",
      "chassisNumber",
      "engineNumber",
      "carBrand",
      "carBrandOther",
      "carModel",
      "carModelOther",
      "vehicleTypeVolume",
      "engineCapacity",
      "coupe",
      "vehicleKind",
      "color",
      "seats",
      "doors",
      "alarm",
    ]
  );
  eq(
    REQUEST_CLIENT_FIELDS.map((field) => field.key),
    ["country", "clientName", "address"]
  );
  eq(
    REQUEST_CAR_FIELDS.map((field) => field.key),
    [
      "chassisNumber",
      "engineNumber",
      "carBrand",
      "carBrandOther",
      "carModel",
      "carModelOther",
      "vehicleTypeVolume",
      "engineCapacity",
      "coupe",
      "vehicleKind",
      "color",
      "seats",
      "doors",
      "alarm",
    ]
  );
});

check("express requires the Bulins facts, standard requires none of them", () => {
  const express = REQUEST_INFO_FIELDS.filter((field) =>
    requestFieldRequired(field, REQUEST_MODE_EXPRESS, {})
  ).map((field) => field.key);
  eq(express, [
    "country",
    "clientName",
    "address",
    "chassisNumber",
    "carBrand",
    "carModel",
    "engineCapacity",
    "vehicleKind",
    "color",
    "seats",
    "alarm",
  ]);
  eq(
    REQUEST_INFO_FIELDS.filter((field) =>
      requestFieldRequired(field, REQUEST_MODE_STANDARD, {})
    ).length,
    0,
    "standard asks for nothing beyond the policy fields"
  );
  const otherBrand = REQUEST_INFO_FIELDS.find((field) => field.key === "carBrandOther");
  const otherModel = REQUEST_INFO_FIELDS.find((field) => field.key === "carModelOther");
  eq(requestFieldRequired(otherBrand, REQUEST_MODE_EXPRESS, { carBrand: "BMW" }), false);
  eq(
    requestFieldRequired(otherBrand, REQUEST_MODE_EXPRESS, {
      carBrand: REQUEST_OTHER_MAKE,
    }),
    true
  );
  eq(
    requestFieldRequired(otherModel, REQUEST_MODE_EXPRESS, {
      carModel: REQUEST_OTHER_MODEL,
    }),
    true
  );
});

check("the standard form shows only the insurance group", () => {
  eq(
    requestGroupsForMode(REQUEST_MODE_STANDARD).map((group) => group.key),
    ["insurance"]
  );
  eq(
    requestGroupsForMode(REQUEST_MODE_EXPRESS).map((group) => group.key),
    ["client", "car", "insurance"]
  );
});

check("the Bulins vehicle lists are bundled", () => {
  eq(REQUEST_MODES, ["express", "standard"]);
  eq(DEFAULT_REQUEST_MODE, "express");
  ok(requestMakeOptions().length > 500, "every make");
  ok(requestMakeOptions().some((option) => option.value === "BMW"), "BMW");
  ok(
    requestCarModelOptions("BMW").some((option) => option.value === "X1"),
    "BMW models"
  );
  ok(
    requestCarModelOptions("Toyota").some((option) => option.value === "Corolla"),
    "Toyota models"
  );
  eq(
    requestCarModelOptions("BMW").slice(-1)[0].value,
    REQUEST_OTHER_MODEL,
    "the model list ends with the portal's 'other' option"
  );
  eq(requestCarModelOptions("").length, 0, "no make, no models");
  ok(requestColourOptions().length > 150, "the colours");
  eq(requestVolumeTypeOptions().length, 25);
  eq(requestCoupeOptions().length, 12);
  eq(requestCoupeOptions()[0].value, "- няма -");
  eq(requestVehicleKindOptions().length, 16);
});

check("every form field belongs to exactly one group", () => {
  const grouped = REQUEST_FORM_GROUPS.flatMap((group) =>
    group.fields.map((field) => field.key)
  );
  const expected = REQUEST_FIELDS.filter((field) => field.key !== "message").map(
    (field) => field.key
  );
  eq(grouped.slice().sort(), expected.slice().sort());
});

check("the country starts as Turkey, in the Bulgarian spelling Bulins uses", () => {
  const country = REQUEST_INFO_FIELDS.find((field) => field.key === "country");
  ok(country, "the form has a country field");
  eq(country.type, "country");
  eq(country.defaultValue, "Турция");
  eq(REQUEST_DEFAULT_COUNTRY, "Турция");
  const bg = requestCountryOptions("bg");
  ok(bg.length > 200, "the whole world is offered");
  const turkey = bg.find((option) => option.code === "TR");
  eq(turkey.value, "Турция", "the value is the Bulgarian name");
  const en = requestCountryOptions("en");
  const turkeyEn = en.find((option) => option.code === "TR");
  eq(turkeyEn.value, "Турция", "the value stays Bulgarian in English too");
  ok(turkeyEn.label.includes("Турция"), "the label still names the portal's spelling");
  ok(turkeyEn.aliases.includes("Turkey"), "an English broker can type Turkey");
});

check("exactly car number, blanc, duration, vehicle type and date are required", () => {
  eq(
    REQUEST_POLICY_FIELDS.filter((field) => field.required).map((field) => field.key),
    ["carNumber", "blancNumber", "duration", "vehicleType", "startDate"]
  );
});

check("the removed fields are gone from the form model", () => {
  const keys = REQUEST_FIELDS.map((field) => field.key);
  for (const gone of ["subject", "policyNumber", "currency"]) {
    ok(!keys.includes(gone), `${gone} must not be a form field`);
  }
});

check("one file is the minimum", () => {
  eq(MIN_REQUEST_FILES, 1);
  eq(MAX_REQUEST_FILES, 5);
});

check("the message box is a field of its own, and optional", () => {
  const message = REQUEST_FIELDS.find((field) => field.key === "message");
  ok(message, "the form model has a message field");
  eq(message.type, "textarea", "it is multi-line");
  eq(message.labelKey, "requests.fields.message");
  ok(!message.required, "a request does not have to say anything");
});

// ---------------------------------------------------------------------------
// 2) The subject
// ---------------------------------------------------------------------------

check("the subject is composed from duration, date and blanc", () => {
  eq(
    buildRequestSubject(VALUES),
    "Duration: 1 месец, Starting Date: 01/12/2026, Blanc Number: 174505"
  );
});

check("the subject never exceeds the server's 150 characters", () => {
  const subject = buildRequestSubject({ ...VALUES, duration: "x".repeat(400) });
  ok(subject.length <= 150, `got ${subject.length} characters`);
});

check("dates read dd/mm/yyyy, the way the calendar shows them", () => {
  eq(requestDayDisplay("2026-12-01"), "01/12/2026");
  eq(requestDayDisplay("not a date"), "not a date");
  eq(requestDayDisplay(""), "");
});

// ---------------------------------------------------------------------------
// 3) The body the office reads
// ---------------------------------------------------------------------------

check("the client info block uses the fixed English keys, then the mode", () => {
  eq(
    buildRequestInfoBlock(VALUES, REQUEST_MODE_EXPRESS),
    [
      REQUEST_INFO_MARKER,
      "Client name: Иван Иванов",
      "Address: София, ул. „Витоша“ 12",
      "Chassis number: WVWZZZ1JZ3W386752",
      "Car brand: Volkswagen",
      "Color: ЧЕРЕН",
      "Country: Турция",
      "Car model: Passat",
      "Engine number: ABC123456",
      "Vehicle type by volume: Леки автомобили от 1601 см3 до 1800 см3",
      "Engine capacity: 1798",
      "Coupe: Седан",
      "Vehicle kind: Лек автомобил до 120 Kw",
      "Seats: 5",
      "Doors: 4",
      "Alarm: Да",
      "Mode: express",
    ].join("\n")
  );
});

check("only the facts that were filled in are written", () => {
  eq(
    buildRequestInfoBlock({ clientName: "Петър" }, REQUEST_MODE_EXPRESS),
    "[Broker info]\nClient name: Петър\nMode: express"
  );
  eq(
    buildRequestInfoBlock({}, REQUEST_MODE_EXPRESS),
    "[Broker info]\nMode: express"
  );
  // Standard carries no client/vehicle facts at all, only the mode.
  eq(
    buildRequestInfoBlock(VALUES, REQUEST_MODE_STANDARD),
    "[Broker info]\nMode: standard"
  );
});

check("the body is the block, a blank line, then the message", () => {
  eq(
    buildRequestBody({ clientName: "Петър" }, "Здравейте", REQUEST_MODE_EXPRESS),
    "[Broker info]\nClient name: Петър\nMode: express\n\nЗдравейте"
  );
});

check("a message without info (or info without a message) still works", () => {
  eq(
    buildRequestBody({}, "Здравейте", REQUEST_MODE_EXPRESS),
    "[Broker info]\nMode: express\n\nЗдравейте"
  );
  eq(
    buildRequestBody({ color: "Бял" }, "", REQUEST_MODE_EXPRESS),
    "[Broker info]\nColor: Бял\nMode: express"
  );
  eq(
    buildRequestBody({}, "", REQUEST_MODE_STANDARD),
    "[Broker info]\nMode: standard"
  );
});

check("the office can parse the facts back out of the body", () => {
  const expected = emptyInfo();
  Object.assign(expected, {
    clientName: "Иван Иванов",
    address: "София, ул. „Витоша“ 12",
    chassisNumber: "WVWZZZ1JZ3W386752",
    carBrand: "Volkswagen",
    color: "ЧЕРЕН",
    country: "Турция",
    carModel: "Passat",
    engineNumber: "ABC123456",
    vehicleTypeVolume: "Леки автомобили от 1601 см3 до 1800 см3",
    engineCapacity: "1798",
    coupe: "Седан",
    vehicleKind: "Лек автомобил до 120 Kw",
    seats: "5",
    doors: "4",
    alarm: "Да",
    mode: "express",
  });
  eq(
    parseBrokerInfo(buildRequestBody(VALUES, "text", REQUEST_MODE_EXPRESS)),
    expected
  );
});

check("a plain message parses to empty facts", () => {
  eq(parseBrokerInfo("Моля, издайте полицата."), emptyInfo());
  eq(parseBrokerInfo(""), emptyInfo());
  eq(parseBrokerInfo(null).clientName, "");
});

check("the message is what is left after the block", () => {
  eq(
    requestMessageText(buildRequestBody(VALUES, "Моля", REQUEST_MODE_EXPRESS)),
    "Моля"
  );
  eq(requestMessageText("Моля"), "Моля");
  eq(
    requestMessageText(buildRequestBody(VALUES, "", REQUEST_MODE_EXPRESS)),
    ""
  );
});

check("the message keeps its line breaks", () => {
  const payload = buildRequestPayload(
    { ...VALUES, message: "Първи ред\n\nВтори ред" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  ok(payload.body.endsWith("Първи ред\n\nВтори ред"), "both lines travel");
  eq(requestMessageText(payload.body), "Първи ред\n\nВтори ред");
});


// ---------------------------------------------------------------------------
// 4) Validation
// ---------------------------------------------------------------------------

check("a complete express form has no errors", () => {
  eq(validateRequestValues(VALUES, FILES, REQUEST_MODE_EXPRESS), []);
});

check("a standard request needs only the policy details and files", () => {
  const bare = {
    carNumber: "CB1234AB",
    blancNumber: "174505",
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
  };
  eq(validateRequestValues(bare, FILES, REQUEST_MODE_STANDARD), []);
});

check("express refuses a missing vehicle fact", () => {
  const errors = validateRequestValues(
    { ...VALUES, chassisNumber: "" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(errors.map((error) => error.key), ["chassisNumber"]);
  eq(errors[0].messageKey, "requests.form.required");
  eq(errors[0].labelKey, "requests.fields.chassisNumber");
});

check("each required value that is missing is reported", () => {
  const errors = validateRequestValues(
    { ...VALUES, startDate: "" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(errors.length, 1, "one error");
  eq(errors[0].key, "startDate");
  eq(errors[0].messageKey, "requests.form.required");
});

check("the blanc must be a positive whole number", () => {
  for (const bad of ["0", "-3", "12.5", "abc"]) {
    const errors = validateRequestValues(
      { ...VALUES, blancNumber: bad },
      FILES,
      REQUEST_MODE_EXPRESS
    );
    ok(
      errors.some((error) => error.messageKey === "requests.form.blancInvalid"),
      `"${bad}" must be refused`
    );
  }
});

check("an empty blanc is reported as missing, not invalid", () => {
  const errors = validateRequestValues(
    { ...VALUES, blancNumber: "" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(errors.map((error) => error.messageKey), ["requests.form.required"]);
});

check("seats and doors must be positive whole numbers", () => {
  for (const [key, bad] of [
    ["seats", "0"],
    ["seats", "abc"],
    ["doors", "-1"],
  ]) {
    const errors = validateRequestValues(
      { ...VALUES, [key]: bad },
      FILES,
      REQUEST_MODE_EXPRESS
    );
    ok(
      errors.some(
        (error) =>
          error.key === key &&
          error.messageKey === "requests.form.positiveNumber"
      ),
      `${key}="${bad}" must be refused`
    );
  }
});

check("the 'other' model text is required when the select is on 'other'", () => {
  const errors = validateRequestValues(
    { ...VALUES, carModel: REQUEST_OTHER_MODEL, carModelOther: "" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(errors.map((error) => error.key), ["carModelOther"]);
});

check("a request without files is refused", () => {
  const errors = validateRequestValues(VALUES, [], REQUEST_MODE_EXPRESS);
  eq(errors.map((error) => error.key), ["documents"]);
  eq(errors[0].messageKey, "requests.form.filesRequired");
});

check("no more than five files", () => {
  const many = Array.from({ length: 6 }, () => FILES[0]);
  const errors = validateRequestValues(VALUES, many, REQUEST_MODE_EXPRESS);
  eq(errors.map((error) => error.messageKey), ["requests.form.tooManyFiles"]);
});

// ---------------------------------------------------------------------------
// 5) The payload
// ---------------------------------------------------------------------------

check("the payload carries the policy values and the mode", () => {
  const payload = buildRequestPayload(VALUES, FILES, REQUEST_MODE_EXPRESS);
  eq(payload.carNumber, "CB1234AB");
  eq(payload.blancNumber, 174505);
  eq(payload.duration, "1 месец");
  eq(payload.vehicleType, "Automobile");
  eq(payload.startDate, "2026-12-01");
  eq(payload.mode, "express");
  ok(payload.subject.includes("Blanc Number: 174505"), "subject carries the blanc");
});

check("the payload sends the client facts both in the body and as keys", () => {
  const payload = buildRequestPayload(VALUES, FILES, REQUEST_MODE_EXPRESS);
  ok(payload.body.includes("Client name: Иван Иванов"), "the body carries the facts");
  eq(payload.clientName, "Иван Иванов");
  eq(payload.chassisNumber, "WVWZZZ1JZ3W386752");
  eq(payload.carBrand, "Volkswagen");
  eq(payload.carModel, "Passat");
  eq(payload.color, "ЧЕРЕН");
  eq(payload.address, "София, ул. „Витоша“ 12");
  eq(payload.country, "Турция");
  eq(payload.engineNumber, "ABC123456");
  eq(payload.vehicleTypeVolume, "Леки автомобили от 1601 см3 до 1800 см3");
  eq(payload.engineCapacity, "1798");
  eq(payload.coupe, "Седан");
  eq(payload.vehicleKind, "Лек автомобил до 120 Kw");
  eq(payload.seats, "5");
  eq(payload.doors, "4");
  eq(payload.alarm, "Да");
});

check("a standard payload carries only the policy, the files and the mode", () => {
  const bare = {
    carNumber: "CB1234AB",
    blancNumber: "174505",
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
  };
  const payload = buildRequestPayload(bare, FILES, REQUEST_MODE_STANDARD);
  eq(payload.mode, "standard");
  eq(payload.body, "[Broker info]\nMode: standard");
  for (const key of [
    "clientName",
    "address",
    "chassisNumber",
    "carBrand",
    "carModel",
    "color",
    "alarm",
  ]) {
    ok(!(key in payload), `${key} must not be sent in Standard`);
  }
});

check("the body always says which mode the request is", () => {
  const bare = {
    carNumber: "CB1234AB",
    blancNumber: "174505",
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
  };
  const payload = buildRequestPayload(bare, FILES, REQUEST_MODE_EXPRESS);
  eq(payload.body, "[Broker info]\nMode: express");
  ok(payload.body.length > 0, "never an empty request");
});

check("the 'other' text is dropped when its select is not on 'other'", () => {
  const normal = buildRequestPayload(
    {
      ...VALUES,
      carBrand: "BMW",
      carBrandOther: "Марка X",
      carModel: "X1",
      carModelOther: "Модел Y",
    },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(normal.carBrandOther, "");
  eq(normal.carModelOther, "");

  const other = buildRequestPayload(
    {
      ...VALUES,
      carBrand: REQUEST_OTHER_MAKE,
      carBrandOther: "Марка X",
      carModel: REQUEST_OTHER_MODEL,
      carModelOther: "Модел Y",
    },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  eq(other.carBrandOther, "Марка X");
  eq(other.carModelOther, "Модел Y");
});

check("the broker's facts are the body the office reads", () => {
  const payload = buildRequestPayload(
    { ...VALUES, message: "" },
    FILES,
    REQUEST_MODE_EXPRESS
  );
  ok(payload.body.startsWith("[Broker info]\nClient name: Иван Иванов\n"));
  ok(payload.body.includes("\nColor: ЧЕРЕН\n"));
  ok(payload.body.endsWith("\nMode: express"));
});

check("the payload no longer sends the removed fields", () => {
  const payload = buildRequestPayload(VALUES, FILES, REQUEST_MODE_EXPRESS);
  ok(!("policyNumber" in payload), "no policy number");
  ok(!("currency" in payload), "no currency");
});

check("the payload carries the files without their local size", () => {
  const payload = buildRequestPayload(
    VALUES,
    [{ ...FILES[0], size: 1234 }],
    REQUEST_MODE_EXPRESS
  );
  eq(payload.documents, [
    { filename: "id.pdf", mimeType: "application/pdf", base64: "AA==" },
  ]);
});

check("only PDFs and pictures may be attached", () => {
  eq(isAcceptedRequestFile({ filename: "scan.pdf", mimeType: "application/pdf" }), true, "a PDF");
  eq(isAcceptedRequestFile({ name: "photo.jpg", type: "image/jpeg" }), true, "a picture");
  eq(isAcceptedRequestFile({ name: "photo", type: "image/png" }), true, "by its mime type");
  eq(isAcceptedRequestFile({ filename: "SCAN.PDF" }), true, "an upper-case name");
  eq(isAcceptedRequestFile({ filename: "scan.pdf", mimeType: "application/octet-stream" }), true, "an unhelpful mime type");
  for (const name of ["notes.docx", "sheet.xlsx", "archive.zip", "clip.mp4", "no-extension"]) {
    eq(isAcceptedRequestFile({ filename: name, mimeType: "" }), false, name);
  }
  eq(isAcceptedRequestFile({ name: "file.exe", type: "application/x-msdownload" }), false, "an executable");
  eq(isAcceptedRequestFile(null), false, "nothing");
  eq(REQUEST_FILE_ACCEPT, ".pdf,image/*", "the picker's own filter matches the rule");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;

