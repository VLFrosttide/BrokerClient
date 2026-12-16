"use strict";

// Node test for the translated FORM DROPDOWN options (renderer/requestFields.js).
//
// The value of an option is always the exact text the office/server matches
// ("1 месец", "Automobile", "Да", "ЧЕРЕН"); the label is what the broker reads
// and must follow BG / EN / TR. This runs the REAL files in a vm and switches
// the language with common.js's setLang, the way the page's language switch
// does.
//
// Run with:  node test/client/requestOptions.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (relative) =>
  fs.readFileSync(path.join(ROOT, relative), "utf8");

const CTX = {
  console,
  localStorage: { getItem: () => null, setItem: () => {} },
};
vm.createContext(CTX);
vm.runInContext(
  read("renderer/requestVehicleData.js") +
    "\n" +
    read("renderer/common.js") +
    "\n" +
    read("renderer/requestFields.js") +
    "\nthis.__api = {" +
    " setLang," +
    " requestDurationOptions, requestVehicleTypeOptions, requestAlarmOptions," +
    " requestColourOptions, requestVolumeTypeOptions, requestCoupeOptions," +
    " requestVehicleKindOptions, requestMakeOptions, requestFieldDisplayValue," +
    " buildRequestPayload, REQUEST_OTHER_MAKE, REQUEST_OTHER_MODEL };",
  CTX,
  { filename: "request-options.js" }
);
const api = CTX.__api;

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
const option = (list, value) => list.find((entry) => entry.value === value);

check("the duration and vehicle-type labels follow the language, values stay raw", () => {
  api.setLang("bg");
  const bgDuration = option(api.requestDurationOptions(), "1 месец");
  eq(bgDuration.label, "1 месец");
  eq(option(api.requestVehicleTypeOptions(), "Automobile").label, "Автомобил");

  api.setLang("en");
  const enDuration = option(api.requestDurationOptions(), "1 месец");
  eq(enDuration.label, "1 month", "English label");
  eq(enDuration.value, "1 месец", "the value stays the server's");
  eq(option(api.requestVehicleTypeOptions(), "Automobile").label, "Car");
  eq(option(api.requestAlarmOptions(), "Да").label, "Yes");
  eq(option(api.requestAlarmOptions(), "Да").value, "Да");
  eq(option(api.requestAlarmOptions(), "Не").label, "No");

  api.setLang("tr");
  eq(option(api.requestDurationOptions(), "3 месеца").label, "3 ay");
  eq(option(api.requestVehicleTypeOptions(), "Bus").label, "Otobüs");
  eq(option(api.requestAlarmOptions(), "Да").label, "Evet");
});

check("the Bulins vehicle lists translate their labels, not their values", () => {
  api.setLang("en");
  const volume = api.requestVolumeTypeOptions();
  eq(volume.length, 25);
  const first = volume[0];
  eq(first.value, "Леки автомобили до 1200 см3");
  eq(first.label, "Cars up to 1200 cc");
  eq(option(api.requestCoupeOptions(), "Седан").label, "Sedan");
  eq(option(api.requestCoupeOptions(), "- няма -").value, "- няма -");
  eq(option(api.requestVehicleKindOptions(), "Лек автомобил до 120 Kw").label, "Car up to 120 kW");
  eq(option(api.requestMakeOptions(), api.REQUEST_OTHER_MAKE).label, "Other ...");

  api.setLang("tr");
  eq(option(api.requestCoupeOptions(), "Седан").label, "Sedan");
  eq(option(api.requestVolumeTypeOptions(), "Ремаркета").label, "Römorklar");
});

check("the colour options are readable in every language", () => {
  api.setLang("bg");
  eq(option(api.requestColourOptions(), "ЧЕРЕН").label, "ЧЕРЕН");

  api.setLang("en");
  const en = api.requestColourOptions();
  eq(en.length, 203);
  eq(option(en, "ЧЕРЕН").value, "ЧЕРЕН", "the portal's value is untouched");
  eq(option(en, "ЧЕРЕН").label, "Black");
  eq(option(en, "БЯЛ МЕТАЛИК").label, "White metallic");
  eq(option(en, "ЧЕРЕН").label, "Black");

  api.setLang("tr");
  const tr = api.requestColourOptions();
  eq(option(tr, "ЧЕРЕН").label, "Siyah");
  eq(option(tr, "ЧЕРЕН").value, "ЧЕРЕН");
});

check("the colour labels carry no leftover Bulgarian in EN and TR", () => {
  for (const lang of ["en", "tr"]) {
    api.setLang(lang);
    const leftovers = api
      .requestColourOptions()
      .filter((entry) => /[\u0400-\u04FF]/.test(entry.label));
    eq(leftovers, [], `${lang}: untranslated colours`);
  }
});

check("a stored value is shown in the current language", () => {
  api.setLang("en");
  eq(api.requestFieldDisplayValue("alarm", "Да"), "Yes");
  eq(api.requestFieldDisplayValue("duration", "1 месец"), "1 month");
  eq(api.requestFieldDisplayValue("color", "ЧЕРЕН"), "Black");
  eq(api.requestFieldDisplayValue("country", "Турция"), "Turkey — Турция");
  api.setLang("bg");
  eq(api.requestFieldDisplayValue("alarm", "Да"), "Да");
  eq(api.requestFieldDisplayValue("unknown", "as it was"), "as it was");
});

check("the payload still sends the raw office values", () => {
  api.setLang("en");
  const values = {
    carNumber: "CB1234AB",
    blancNumber: "174505",
    duration: "1 месец",
    vehicleType: "Automobile",
    startDate: "2026-12-01",
    alarm: "Да",
  };
  const payload = api.buildRequestPayload(values, [], "express");
  eq(payload.duration, "1 месец");
  eq(payload.vehicleType, "Automobile");
  eq(payload.alarm, "Да");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
