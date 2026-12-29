"use strict";

// What a scan read from Desktop\Scans fills in on the broker's request form.
//
// The office client's kiosk reads a scanned registration certificate and types
// the fields into the Bulins form. The broker client reads the certificate with
// the same reader (src/scans.js, ported from the kiosk) and puts what it read
// into its own request form instead: plate, VIN, engine number, make, model,
// colour, engine capacity and power become the form's values, and the owner
// becomes the client.
//
// Two things are worked out here rather than read:
//
//   * the portal's option values. Марка, Модел and Цвят are lists the office
//     matches by their exact text (requestFields.js): a make the list does not
//     know goes to "Друга ..." with the scanned name in the free-text box, and a
//     model the make's list does not know to "Друг ..." the same way. A colour
//     the list does not know is left empty - a wrong colour on the paperwork is
//     worse than one the broker picks;
//   * Обем на двигателя and Вид МПС. The certificate prints the engine size in
//     cm3 and the power in kW, but the portal asks for a size band and a kind
//     ("Лек автомобил до 120 Kw"). Those are picked from the form's own option
//     texts for the vehicle type the reader settled.
//
// Pure and DOM-free (like requestFields.js), so the same rules run in the page
// and in the Node test (test/client/requestScanFill.test.cjs).

// The form's own limits (requestFields.js), so a scan can never type more than
// the box takes.
const SCAN_FILL_NAME_MAX = 80; // clientName
const SCAN_FILL_ADDRESS_MAX = 120; // address
const SCAN_FILL_PLATE_MAX = 50; // carNumber
const SCAN_FILL_VIN_MAX = 50; // chassisNumber
const SCAN_FILL_ENGINE_MAX = 50; // engineNumber
const SCAN_FILL_OTHER_MAX = 50; // carBrandOther / carModelOther
const SCAN_FILL_CAPACITY_MAX = 10; // engineCapacity

// The volume list is a ladder of engine sizes; the portal's own option texts sit
// at these places in REQUEST_VOLUME_TYPE_OPTIONS (requestFields.js), which is in
// the same order as the generated volumeTypes list.
const SCAN_FILL_VOLUME_BANDS = [
  [1200, 0], // Леки автомобили до 1200 см3
  [1300, 1],
  [1400, 2],
  [1500, 3],
  [1600, 4],
  [1800, 5],
  [2000, 6],
  [2500, 7],
];
const SCAN_FILL_VOLUME_CAR_OVER = 8; // Леки автомобили над 2501 см3
const SCAN_FILL_VOLUME_MOTOR_UP_TO = 9; // Мотоциклети, мотопеди до 350 куб.см
const SCAN_FILL_VOLUME_MOTOR_OVER = 10; // МОТОЦИКЛЕТИ над 350 куб.см

// The vehicle kind the portal offers for the two types a certificate names: a
// car by its power (the certificate prints it in kW) and a motorcycle.
const SCAN_FILL_KIND_CAR_LOW = "Лек автомобил до 120 Kw";
const SCAN_FILL_KIND_CAR_HIGH = "Лек автомобил над 120 Kw";
const SCAN_FILL_KIND_MOTOR = "Мотопеди, мотоциклети, АТВ";

/** One value, spaced and trimmed the way the form reads it. */
function scanFillText(value) {
  if (value === undefined || value === null) return "";
  return String(value).replace(/\s+/g, " ").trim();
}

/**
 * A value as it is compared with the portal's option texts: upper case, without
 * diacritics, letters and digits only. "Тъмносин", "ТЪМНО СИН" and an OCR
 * "TÜMNO SIN" all come out alike, so the comparison does not depend on how the
 * certificate spelled it.
 */
function scanFillKey(value) {
  return String(value === undefined || value === null ? "" : value)
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * The option value that reads as `text`, or "". `options` is a list of
 * {value, label} pairs or plain strings (requestMakeOptions and friends).
 */
function scanFillOption(options, text) {
  const key = scanFillKey(text);
  if (!key) return "";
  for (const option of Array.isArray(options) ? options : []) {
    const value = option && option.value !== undefined ? option.value : option;
    if (scanFillKey(value) === key) return String(value);
  }
  return "";
}

/** The portal's volume-type option text for an engine size, or "". */
function scanFillVolumeType(vehicleType, capacity) {
  const cc = Number(String(capacity || "").replace(/\D/g, ""));
  if (!Number.isFinite(cc) || cc <= 0) return "";
  const entries =
    typeof REQUEST_VOLUME_TYPE_OPTIONS !== "undefined" ? REQUEST_VOLUME_TYPE_OPTIONS : [];
  const valueAt = (index) => (entries[index] ? String(entries[index].value) : "");
  if (vehicleType === "Automobile") {
    for (const [limit, index] of SCAN_FILL_VOLUME_BANDS) {
      if (cc <= limit) return valueAt(index);
    }
    return valueAt(SCAN_FILL_VOLUME_CAR_OVER);
  }
  if (vehicleType === "Motor") {
    return cc <= 350 ? valueAt(SCAN_FILL_VOLUME_MOTOR_UP_TO) : valueAt(SCAN_FILL_VOLUME_MOTOR_OVER);
  }
  return "";
}

/** The portal's vehicle-kind option text for the type and power (kW), or "". */
function scanFillVehicleKind(vehicleType, powerKw) {
  if (vehicleType === "Automobile") {
    if (!Number.isFinite(powerKw) || powerKw <= 0) return "";
    return powerKw <= 120 ? SCAN_FILL_KIND_CAR_LOW : SCAN_FILL_KIND_CAR_HIGH;
  }
  if (vehicleType === "Motor") return SCAN_FILL_KIND_MOTOR;
  return "";
}

/**
 * The request-form values one scanned certificate fills.
 *
 * The scan's own keys are the office client's (src/scans.js -> scanRecord):
 * CarNumber, Vin, EngineNumber, Make, Model, Colour, EngineCapacity, Seats,
 * Power, Otomobil (the vehicle type: Automobile/Motor/Bus/Trailer) and the
 * owner's OwnerName / OwnerAddress. Everything missing or unreadable is simply
 * left out: the broker types it.
 *
 * @param {Object} scanFields   The scan's fields ({ Vin, CarNumber, ... }).
 * @param {string[]} [suspicious]  Scan keys whose value does not look like what
 *   its field expects (src/scans.js -> scanFieldLooksOff). The request keys they
 *   filled come back in `suspect`, so the page can point at them.
 * @returns {{fields: Object, suspect: string[]}}
 */
function requestScanFillValues(scanFields, suspicious) {
  const scan = scanFields && typeof scanFields === "object" ? scanFields : {};
  const fields = {};
  const suspect = [];
  const suspectScan = new Set(Array.isArray(suspicious) ? suspicious.map(String) : []);
  const mark = (scanKey, requestKey) => {
    if (suspectScan.has(scanKey)) suspect.push(requestKey);
  };
  const put = (key, value, max) => {
    const text = scanFillText(value);
    if (!text) return;
    fields[key] = max ? text.slice(0, max) : text;
  };

  // --- The certificate's own cells -----------------------------------------
  put("chassisNumber", scan.Vin, SCAN_FILL_VIN_MAX);
  mark("Vin", "chassisNumber");
  put("carNumber", scan.CarNumber, SCAN_FILL_PLATE_MAX);
  mark("CarNumber", "carNumber");
  put("engineNumber", scan.EngineNumber, SCAN_FILL_ENGINE_MAX);
  mark("EngineNumber", "engineNumber");

  const capacity = scanFillText(scan.EngineCapacity).replace(/\D/g, "");
  if (capacity) {
    fields.engineCapacity = capacity.slice(0, SCAN_FILL_CAPACITY_MAX);
    mark("EngineCapacity", "engineCapacity");
  }

  const seats = Number(scanFillText(scan.Seats));
  if (Number.isInteger(seats) && seats >= 1 && seats <= 99) {
    fields.seats = String(seats);
    mark("Seats", "seats");
  }

  // The owner is the client the request is for.
  put("clientName", scan.OwnerName, SCAN_FILL_NAME_MAX);
  put("address", scan.OwnerAddress, SCAN_FILL_ADDRESS_MAX);

  // --- The portal's lists --------------------------------------------------
  // A make the list knows is chosen by its own text (the office matches the
  // option by it); one it does not goes to "Друга ..." with the scanned name
  // beside it. The model follows the make's own list the same way.
  const makeText = scanFillText(scan.Make);
  const makes = typeof requestMakeOptions === "function" ? requestMakeOptions() : [];
  const brand = makeText ? scanFillOption(makes, makeText) : "";
  if (brand) {
    fields.carBrand = brand;
  } else if (makeText) {
    fields.carBrand = REQUEST_OTHER_MAKE;
    fields.carBrandOther = makeText.slice(0, SCAN_FILL_OTHER_MAX);
  }
  const modelText = scanFillText(scan.Model);
  if (modelText) {
    const models =
      brand && brand !== REQUEST_OTHER_MAKE && typeof requestCarModelOptions === "function"
        ? requestCarModelOptions(brand)
        : [];
    const model = scanFillOption(models, modelText);
    if (model && model !== REQUEST_OTHER_MODEL) {
      fields.carModel = model;
    } else {
      fields.carModel = REQUEST_OTHER_MODEL;
      fields.carModelOther = modelText.slice(0, SCAN_FILL_OTHER_MAX);
    }
  }
  const colourText = scanFillText(scan.Colour);
  if (colourText && typeof requestColourOptions === "function") {
    const colour = scanFillOption(requestColourOptions(), colourText);
    if (colour) fields.color = colour;
  }

  // --- The vehicle type, its size band and its kind -------------------------
  const types = typeof REQUEST_VEHICLE_TYPES !== "undefined" ? REQUEST_VEHICLE_TYPES : [];
  const vehicleType = scanFillText(scan.Otomobil);
  if (vehicleType && types.indexOf(vehicleType) !== -1) {
    fields.vehicleType = vehicleType;
  }
  const volume = scanFillVolumeType(fields.vehicleType || "", capacity);
  if (volume) fields.vehicleTypeVolume = volume;
  const power = Number(scanFillText(scan.Power).replace(/\D/g, ""));
  const kind = scanFillVehicleKind(fields.vehicleType || "", power);
  if (kind) {
    fields.vehicleKind = kind;
    mark("Power", "vehicleKind");
  }

  return { fields, suspect };
}
