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
  carBrand: "Volkswagen",
  carModel: "Passat",
  color: "Черен",
  carNumber: "CB1234AB",
  blancNumber: "174505",
  duration: "1 месец",
  vehicleType: "Automobile",
  startDate: "2026-12-01",
  message: "Моля, издайте полицата.",
};
const FILES = [{ filename: "id.pdf", mimeType: "application/pdf", base64: "AA==" }];

// ---------------------------------------------------------------------------
// 1) The model
// ---------------------------------------------------------------------------

check("the seven client/vehicle fields are optional, in their groups", () => {
  eq(
    REQUEST_INFO_FIELDS.map((field) => field.key),
    ["country", "clientName", "address", "chassisNumber", "carBrand", "carModel", "color"]
  );
  ok(
    REQUEST_INFO_FIELDS.every((field) => !field.required),
    "none of them is required"
  );
  eq(
    REQUEST_CLIENT_FIELDS.map((field) => field.key),
    ["country", "clientName", "address"]
  );
  eq(
    REQUEST_CAR_FIELDS.map((field) => field.key),
    ["chassisNumber", "carBrand", "carModel", "color"]
  );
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

check("the client info block uses the fixed English keys", () => {
  eq(
    buildRequestInfoBlock(VALUES),
    [
      REQUEST_INFO_MARKER,
      "Client name: Иван Иванов",
      "Address: София, ул. „Витоша“ 12",
      "Chassis number: WVWZZZ1JZ3W386752",
      "Car brand: Volkswagen",
      "Color: Черен",
      "Country: Турция",
      "Car model: Passat",
    ].join("\n")
  );
});

check("only the facts that were filled in are written", () => {
  eq(
    buildRequestInfoBlock({ clientName: "Петър" }),
    "[Broker info]\nClient name: Петър"
  );
  eq(buildRequestInfoBlock({}), "");
});

check("the body is the block, a blank line, then the message", () => {
  eq(
    buildRequestBody({ clientName: "Петър" }, "Здравейте"),
    "[Broker info]\nClient name: Петър\n\nЗдравейте"
  );
});

check("a message without info (or info without a message) still works", () => {
  eq(buildRequestBody({}, "Здравейте"), "Здравейте");
  eq(buildRequestBody({ color: "Бял" }, ""), "[Broker info]\nColor: Бял");
  eq(buildRequestBody({}, ""), "");
});

check("the office can parse the facts back out of the body", () => {
  eq(parseBrokerInfo(buildRequestBody(VALUES, "text")), {
    clientName: "Иван Иванов",
    address: "София, ул. „Витоша“ 12",
    chassisNumber: "WVWZZZ1JZ3W386752",
    carBrand: "Volkswagen",
    color: "Черен",
    country: "Турция",
    carModel: "Passat",
  });
});

check("a plain message parses to empty facts", () => {
  eq(parseBrokerInfo("Моля, издайте полицата."), {
    clientName: "",
    address: "",
    chassisNumber: "",
    carBrand: "",
    color: "",
    country: "",
    carModel: "",
  });
  eq(parseBrokerInfo(null).clientName, "");
});

check("the message is what is left after the block", () => {
  eq(requestMessageText(buildRequestBody(VALUES, "Моля")), "Моля");
  eq(requestMessageText("Моля"), "Моля");
  eq(requestMessageText(buildRequestBody(VALUES, "")), "");
});

check("the message keeps its line breaks", () => {
  const payload = buildRequestPayload(
    { ...VALUES, message: "Първи ред\n\nВтори ред" },
    FILES
  );
  ok(payload.body.endsWith("Първи ред\n\nВтори ред"), "both lines travel");
  eq(requestMessageText(payload.body), "Първи ред\n\nВтори ред");
});


// ---------------------------------------------------------------------------
// 4) Validation
// ---------------------------------------------------------------------------

check("a complete form has no errors", () => {
  eq(validateRequestValues(VALUES, FILES), []);
});

check("each required value that is missing is reported", () => {
  const errors = validateRequestValues({ ...VALUES, startDate: "" }, FILES);
  eq(errors.length, 1, "one error");
  eq(errors[0].key, "startDate");
  eq(errors[0].messageKey, "requests.form.required");
});

check("the blanc must be a positive whole number", () => {
  for (const bad of ["0", "-3", "12.5", "abc"]) {
    const errors = validateRequestValues({ ...VALUES, blancNumber: bad }, FILES);
    ok(
      errors.some((error) => error.messageKey === "requests.form.blancInvalid"),
      `"${bad}" must be refused`
    );
  }
});

check("an empty blanc is reported as missing, not invalid", () => {
  const errors = validateRequestValues({ ...VALUES, blancNumber: "" }, FILES);
  eq(
    errors.map((error) => error.messageKey),
    ["requests.form.required"]
  );
});

check("a request without files is refused", () => {
  const errors = validateRequestValues(VALUES, []);
  eq(
    errors.map((error) => error.key),
    ["documents"]
  );
  eq(errors[0].messageKey, "requests.form.filesRequired");
});

check("no more than five files", () => {
  const many = Array.from({ length: 6 }, () => FILES[0]);
  const errors = validateRequestValues(VALUES, many);
  eq(
    errors.map((error) => error.messageKey),
    ["requests.form.tooManyFiles"]
  );
});

// ---------------------------------------------------------------------------
// 5) The payload
// ---------------------------------------------------------------------------

check("the payload carries the policy values the office form uses", () => {
  const payload = buildRequestPayload(VALUES, FILES);
  eq(payload.carNumber, "CB1234AB");
  eq(payload.blancNumber, 174505);
  eq(payload.duration, "1 месец");
  eq(payload.vehicleType, "Automobile");
  eq(payload.startDate, "2026-12-01");
  ok(payload.subject.includes("Blanc Number: 174505"), "subject carries the blanc");
});

check("the payload sends the client facts both in the body and as keys", () => {
  const payload = buildRequestPayload(VALUES, FILES);
  ok(payload.body.includes("Client name: Иван Иванов"), "the body carries the facts");
  eq(payload.clientName, "Иван Иванов");
  eq(payload.chassisNumber, "WVWZZZ1JZ3W386752");
  eq(payload.carBrand, "Volkswagen");
  eq(payload.carModel, "Passat");
  eq(payload.color, "Черен");
  eq(payload.address, "София, ул. „Витоша“ 12");
  eq(payload.country, "Турция");
});

check("a request with nothing optional still says something", () => {
  const bare = {
    carNumber: "CB1234AB",
    blancNumber: "174505",
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
  };
  const payload = buildRequestPayload(bare, FILES);
  eq(payload.body, payload.subject, "the subject is the body the office reads");
  ok(payload.body.length > 0, "never an empty request");
});

check("the broker's facts win over the fallback", () => {
  const payload = buildRequestPayload({ ...VALUES, message: "" }, FILES);
  eq(
    payload.body,
    "[Broker info]\nClient name: Иван Иванов\nAddress: София, ул. „Витоша“ 12\n" +
      "Chassis number: WVWZZZ1JZ3W386752\nCar brand: Volkswagen\nColor: Черен\n" +
      "Country: Турция\nCar model: Passat"
  );
});

check("the payload no longer sends the removed fields", () => {
  const payload = buildRequestPayload(VALUES, FILES);
  ok(!("policyNumber" in payload), "no policy number");
  ok(!("currency" in payload), "no currency");
});

check("the payload carries the files without their local size", () => {
  const payload = buildRequestPayload(VALUES, [{ ...FILES[0], size: 1234 }]);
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

