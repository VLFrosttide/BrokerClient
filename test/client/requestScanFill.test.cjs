"use strict";

// Node test for renderer/requestScanFill.js - what a scan read out of
// Desktop\Scans fills in on the broker's request form. Runs the REAL renderer
// files in a vm: the generated lists, the form model and the mapping.
//
// Run with:  node test/client/requestScanFill.test.cjs   (or: npm test)

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "..");
const readRenderer = (name) =>
  fs.readFileSync(path.join(ROOT, "renderer", name), "utf8");

const CTX = { console };
vm.createContext(CTX);
// The generated lists first: the form model and the mapping both read them.
vm.runInContext(readRenderer("requestVehicleData.js"), CTX, {
  filename: "requestVehicleData.js",
});
vm.runInContext(readRenderer("requestFields.js"), CTX, { filename: "requestFields.js" });
// `const` bindings are not properties of the sandbox object, so the ones the
// mapping and this test read are copied onto it explicitly.
vm.runInContext(
  [
    "REQUEST_OTHER_MAKE",
    "REQUEST_OTHER_MODEL",
    "REQUEST_VEHICLE_TYPES",
    "REQUEST_VOLUME_TYPE_OPTIONS",
    "REQUEST_VEHICLE_KIND_OPTIONS",
  ]
    .map((name) => `this.${name} = ${name};`)
    .join("\n"),
  CTX,
  { filename: "requestFields-exports.js" }
);
vm.runInContext(
  readRenderer("requestScanFill.js") +
    "\nthis.requestScanFillValues = requestScanFillValues;" +
    "\nthis.scanFillKey = scanFillKey;",
  CTX,
  { filename: "requestScanFill.js" }
);

const {
  requestScanFillValues,
  requestVolumeTypeOptions,
  requestVehicleKindOptions,
  REQUEST_OTHER_MAKE,
  REQUEST_OTHER_MODEL,
  REQUEST_VEHICLE_TYPES,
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

// A registration certificate as the reader hands it over (src/scans.js ->
// scanRecord): the Bulgarian colour the panel translator made, the rest as
// printed.
const SCAN = {
  Vin: "WVWZZZ1JZ3W386752",
  CarNumber: "34CGR718",
  EngineNumber: "ABC123456",
  Make: "Volkswagen",
  Model: "Passat",
  Colour: "Бял",
  EngineCapacity: "1798",
  Seats: "5",
  Power: "110",
  Otomobil: "Automobile",
  OwnerName: "AHMET YILMAZ",
  OwnerAddress: "ISTANBUL KADIKOY MODA CAD 12",
};

const valuesOf = (fields, suspect) => requestScanFillValues(fields, suspect).fields;

check("a full certificate fills the form's own fields", () => {
  const values = valuesOf(SCAN);
  eq(values.chassisNumber, "WVWZZZ1JZ3W386752", "VIN");
  eq(values.carNumber, "34CGR718", "plate");
  eq(values.engineNumber, "ABC123456", "engine number");
  eq(values.engineCapacity, "1798", "capacity");
  eq(values.seats, "5", "seats");
  eq(values.clientName, "AHMET YILMAZ", "the owner is the client");
  eq(values.address, "ISTANBUL KADIKOY MODA CAD 12", "the owner's address");
});

check("a make and model the portal lists are chosen by their own text", () => {
  const values = valuesOf(SCAN);
  eq(values.carBrand, "Volkswagen", "make");
  eq(values.carModel, "Passat", "model");
  ok(!("carBrandOther" in values), "no free-text make");
  ok(!("carModelOther" in values), "no free-text model");
});

check("a make the list does not know goes to \"other\", with its name beside it", () => {
  const values = valuesOf({ Make: "TOGG", Model: "T10X" });
  eq(values.carBrand, REQUEST_OTHER_MAKE, "the make select");
  eq(values.carBrandOther, "TOGG", "the typed make");
  eq(values.carModel, REQUEST_OTHER_MODEL, "the model select");
  eq(values.carModelOther, "T10X", "the typed model");
});

check("a model the make's list does not know goes to \"other\" too", () => {
  const values = valuesOf({ Make: "Volkswagen", Model: "ID.7 PRO" });
  eq(values.carBrand, "Volkswagen", "the make is still the list's");
  eq(values.carModel, REQUEST_OTHER_MODEL, "the model select");
  eq(values.carModelOther, "ID.7 PRO", "the typed model");
});

check("make and model match whatever case and spacing the read gives", () => {
  eq(valuesOf({ Make: "VOLKSWAGEN", Model: "passat" }).carBrand, "Volkswagen", "upper case");
  eq(valuesOf({ Make: " volkswagen ", Model: "PASSAT" }).carModel, "Passat", "spaced");
});

check("a colour the portal lists is chosen, one it does not is left for the broker", () => {
  eq(valuesOf({ Colour: "Бял" }).color, "БЯЛ", "white");
  eq(valuesOf({ Colour: "Тъмносин" }).color, "ТЪМНО СИН", "a colour the list spells apart");
  eq(valuesOf({ Colour: "Сребрист" }).color, "СРЕБРИСТ", "silver");
  // "Златен" is not one of the portal's colours: an empty box is honest.
  ok(!("color" in valuesOf({ Colour: "Златен" })), "unknown colour");
  // The reader translates the certificate's Turkish before this runs.
  ok(!("color" in valuesOf({ Colour: "BEYAZ" })), "untranslated Turkish");
});

check("the engine size becomes the portal's size band", () => {
  const band = (cc) =>
    valuesOf({ Otomobil: "Automobile", EngineCapacity: String(cc) }).vehicleTypeVolume;
  eq(band(1198), "Леки автомобили до 1200 см3", "up to 1200");
  eq(band(1798), "Леки автомобили от 1601 см3 до 1800 см3", "1601-1800");
  eq(band(2500), "Леки автомобили от 2001 см3 до 2500 см3", "2001-2500");
  eq(band(2998), "Леки автомобили над 2501 см3", "over 2500");
  eq(
    valuesOf({ Otomobil: "Motor", EngineCapacity: "249" }).vehicleTypeVolume,
    "Мотоциклети, мотопеди до 350 куб.см",
    "a motorcycle"
  );
  eq(
    valuesOf({ Otomobil: "Motor", EngineCapacity: "650" }).vehicleTypeVolume,
    "МОТОЦИКЛЕТИ над 350 куб.см",
    "a bigger motorcycle"
  );
  ok(!("vehicleTypeVolume" in valuesOf({ EngineCapacity: "1798" })), "no type, no band");
});

check("the vehicle type and kind come from the certificate", () => {
  const car = valuesOf({ Otomobil: "Automobile", Power: "110" });
  eq(car.vehicleType, "Automobile", "type");
  eq(car.vehicleKind, "Лек автомобил до 120 Kw", "a car up to 120 kW");
  eq(
    valuesOf({ Otomobil: "Automobile", Power: "140" }).vehicleKind,
    "Лек автомобил над 120 Kw",
    "a car over 120 kW"
  );
  const motor = valuesOf({ Otomobil: "Motor", Power: "25" });
  eq(motor.vehicleType, "Motor", "motorcycle type");
  eq(motor.vehicleKind, "Мотопеди, мотоциклети, АТВ", "motorcycle kind");
  // A car whose power was not read keeps its type and size band, no kind.
  ok(!("vehicleKind" in valuesOf({ Otomobil: "Automobile", EngineCapacity: "1600" })), "no power");
  ok(!("vehicleType" in valuesOf({ Otomobil: "Boat" })), "a type the portal has not got");
});

check("every band and kind this picks is one the form really offers", () => {
  const volumes = requestVolumeTypeOptions().map((option) => option.value);
  const kinds = requestVehicleKindOptions().map((option) => option.value);
  for (const cc of [1000, 1250, 1350, 1450, 1550, 1700, 1900, 2200, 3000]) {
    const band = valuesOf({ Otomobil: "Automobile", EngineCapacity: String(cc) })
      .vehicleTypeVolume;
    ok(volumes.includes(band), `car ${cc} cc -> ${band} is not offered`);
  }
  for (const cc of [125, 500]) {
    const band = valuesOf({ Otomobil: "Motor", EngineCapacity: String(cc) }).vehicleTypeVolume;
    ok(volumes.includes(band), `motor ${cc} cc -> ${band} is not offered`);
  }
  ok(kinds.includes("Лек автомобил до 120 Kw"), "the low car kind");
  ok(kinds.includes("Лек автомобил над 120 Kw"), "the high car kind");
  ok(kinds.includes("Мотопеди, мотоциклети, АТВ"), "the motorcycle kind");
  for (const type of ["Automobile", "Motor", "Bus", "Trailer"]) {
    ok(REQUEST_VEHICLE_TYPES.includes(type), type);
  }
});

check("a value the reader was unsure of is named for the broker to check", () => {
  const fill = requestScanFillValues(SCAN, ["Vin", "CarNumber", "RegistrationDate"]);
  eq(fill.suspect, ["chassisNumber", "carNumber"], "the request's own keys");
  eq(requestScanFillValues(SCAN, []).suspect, [], "nothing flagged");
  eq(requestScanFillValues(SCAN).suspect, [], "no flag list at all");
});

check("a blank or broken scan fills nothing and does not throw", () => {
  eq(valuesOf({}), {}, "no fields");
  eq(valuesOf(null), {}, "nothing at all");
  eq(valuesOf({ Vin: "", CarNumber: "   ", Seats: "0", Power: "" }), {}, "empty values");
  eq(requestScanFillValues(null).suspect, [], "no suspect keys");
});

check("no value is longer than the box it goes into", () => {
  const long = "A".repeat(200);
  const values = valuesOf({ OwnerName: long, OwnerAddress: long, Make: long, Model: long });
  eq(values.clientName.length, 80, "client name");
  eq(values.address.length, 120, "address");
  eq(values.carBrandOther.length, 50, "other make");
  eq(values.carModelOther.length, 50, "other model");
});

check("the form's own keys and defaults are untouched", () => {
  const values = valuesOf(SCAN);
  ok(!("country" in values), "the country keeps the form's default");
  ok(!("alarm" in values), "the alarm keeps the form's default");
  ok(!("blancNumber" in values), "the blanc is the broker's to type");
  ok(!("startDate" in values), "the start date is the broker's to pick");
  ok(!("duration" in values), "the duration is the broker's to pick");
  ok(!("message" in values), "a scan writes no message");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
