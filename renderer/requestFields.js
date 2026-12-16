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

// ---------------------------------------------------------------------------
// Option labels
// ---------------------------------------------------------------------------
// A form option has two strings:
//
//   * its value - always the exact text the office matches against the Bulins
//     form or the server's fixed lists ("1 месец", "Automobile", "Да", "ЧЕРЕН"
//     ...). It is what the payload sends and must never be translated;
//   * its label - what the broker reads in the dropdown. Labels follow the UI
//     language, so switching BG/EN/TR relabels every option while the value
//     underneath stays the same.
//
// A value without a translation falls back to itself, so a regenerated Bulins
// list can never produce a blank option.

const REQUEST_OPTION_LANGUAGE_IDS = ["bg", "en", "tr"];

/** The language option labels should be shown in: explicit, current UI, or bg. */
function requestOptionLanguage(lang) {
  const explicit = String(lang || "").toLowerCase();
  if (REQUEST_OPTION_LANGUAGE_IDS.indexOf(explicit) !== -1) return explicit;
  try {
    if (
      typeof currentLang === "string" &&
      REQUEST_OPTION_LANGUAGE_IDS.indexOf(currentLang) !== -1
    ) {
      return currentLang;
    }
  } catch {
    // common.js is not loaded (the pure Node tests)
  }
  return "bg";
}

/** The translated label of a data key, falling back to `fallback`. */
function requestOptionLabel(labelKey, fallback, lang) {
  const language = requestOptionLanguage(lang);
  try {
    if (typeof I18N === "object" && I18N) {
      const dict = I18N[language];
      if (dict && dict[labelKey] !== undefined) return dict[labelKey];
      if (I18N.bg && I18N.bg[labelKey] !== undefined) return I18N.bg[labelKey];
    }
  } catch {
    // fall through to t()
  }
  if (typeof t === "function") {
    const value = t(labelKey);
    if (value && value !== labelKey) return value;
  }
  return fallback;
}

function requestLabeledOptions(entries, lang) {
  return (Array.isArray(entries) ? entries : []).map((entry) => ({
    value: entry.value,
    label: requestOptionLabel(entry.labelKey, entry.value, lang),
  }));
}

function requestLabelMap(entries) {
  const map = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    map.set(String(entry.value), entry.labelKey);
  }
  return map;
}

// The durations the server accepts (db/brokerRequests.js -> DURATIONS).
const REQUEST_DURATION_OPTIONS = [
  { value: "15 дена", labelKey: "requests.options.duration.days15" },
  { value: "1 месец", labelKey: "requests.options.duration.month1" },
  { value: "3 месеца", labelKey: "requests.options.duration.months3" },
];

// The vehicle types the server accepts (db/brokerRequests.js -> VEHICLE_TYPES).
const REQUEST_VEHICLE_TYPE_OPTIONS = [
  { value: "Automobile", labelKey: "requests.options.vehicleType.automobile" },
  { value: "Motor", labelKey: "requests.options.vehicleType.motor" },
  { value: "Bus", labelKey: "requests.options.vehicleType.bus" },
  { value: "Trailer", labelKey: "requests.options.vehicleType.trailer" },
];

// The alarm answers of the Bulins form; "Да" is the portal's default.
const REQUEST_ALARM_OPTIONS = [
  { value: REQUEST_ALARM_YES, labelKey: "requests.options.alarm.yes" },
  { value: REQUEST_ALARM_NO, labelKey: "requests.options.alarm.no" },
];

// The Bulins vehicle lists, keyed by the portal's exact option text so the
// value sent to the office never changes with the language.
const REQUEST_VOLUME_TYPE_OPTIONS = [
  { value: "Леки автомобили до 1200 см3", labelKey: "requests.options.volumeType.carsUpTo1200" },
  { value: "Леки автомобили от 1201 см3 до 1300 см3", labelKey: "requests.options.volumeType.cars1201to1300" },
  { value: "Леки автомобили от 1301 см3 до 1400 см3", labelKey: "requests.options.volumeType.cars1301to1400" },
  { value: "Леки автомобили от 1401 см3 до 1500 см3", labelKey: "requests.options.volumeType.cars1401to1500" },
  { value: "Леки автомобили от 1501 см3 до 1600 см3", labelKey: "requests.options.volumeType.cars1501to1600" },
  { value: "Леки автомобили от 1601 см3 до 1800 см3", labelKey: "requests.options.volumeType.cars1601to1800" },
  { value: "Леки автомобили от 1801 см3 до 2000 см3", labelKey: "requests.options.volumeType.cars1801to2000" },
  { value: "Леки автомобили от 2001 см3 до 2500 см3", labelKey: "requests.options.volumeType.cars2001to2500" },
  { value: "Леки автомобили над 2501 см3", labelKey: "requests.options.volumeType.carsOver2501" },
  { value: "Мотоциклети, мотопеди до 350 куб.см", labelKey: "requests.options.volumeType.motorcyclesUpTo350" },
  { value: "МОТОЦИКЛЕТИ над 350 куб.см", labelKey: "requests.options.volumeType.motorcyclesOver350" },
  { value: "Товарни автомобили с товароносимост до 1.5 т.", labelKey: "requests.options.volumeType.trucksUpTo1_5" },
  { value: "Товарни автомобили с товароносимост от 1.5 т. до 2.5 т.", labelKey: "requests.options.volumeType.trucks1_5To2_5" },
  { value: "Товарни автомобили с товароносимост от 2.5 т. до 3.5 т.", labelKey: "requests.options.volumeType.trucks2_5To3_5" },
  { value: "Товарни автомобили с товароносимост от 3.5 т. до 5 т.", labelKey: "requests.options.volumeType.trucks3_5To5" },
  { value: "Товарни автомобили с товароносимост от 5 т. до 10 т.", labelKey: "requests.options.volumeType.trucks5To10" },
  { value: "Товарни автомобили с товароносимост от 10 т. до 20 т.", labelKey: "requests.options.volumeType.trucks10To20" },
  { value: "Товарни автомобили с товароносимост над 20 т.", labelKey: "requests.options.volumeType.trucksOver20" },
  { value: "СЕДЛОВИ ВЛЕКАЧИ БЕЗ ПРИКАЧНИ УСТРОЙСТВА", labelKey: "requests.options.volumeType.tractorUnits" },
  { value: "Ремаркета", labelKey: "requests.options.volumeType.trailers" },
  { value: "Леки автомобили над 7 места и автобуси до 20 места", labelKey: "requests.options.volumeType.carsOver7BusesUpTo20" },
  { value: "Автобуси над 20 места до 40 места", labelKey: "requests.options.volumeType.buses20To40" },
  { value: "Автобуси над 40 места", labelKey: "requests.options.volumeType.busesOver40" },
  { value: "Тролейбуси, трамвай", labelKey: "requests.options.volumeType.trolleybusesTrams" },
  { value: "Строителна техника", labelKey: "requests.options.volumeType.constructionMachinery" },
];

const REQUEST_COUPE_OPTIONS = [
  { value: "- няма -", labelKey: "requests.options.coupe.none" },
  { value: "Ван", labelKey: "requests.options.coupe.van" },
  { value: "Кабрио", labelKey: "requests.options.coupe.convertible" },
  { value: "Катафалка", labelKey: "requests.options.coupe.hearse" },
  { value: "Комби", labelKey: "requests.options.coupe.estate" },
  { value: "Купе", labelKey: "requests.options.coupe.coupe" },
  { value: "Лимузина", labelKey: "requests.options.coupe.limousine" },
  { value: "Линейка", labelKey: "requests.options.coupe.ambulance" },
  { value: "Миниван", labelKey: "requests.options.coupe.minivan" },
  { value: "Пикап", labelKey: "requests.options.coupe.pickup" },
  { value: "Седан", labelKey: "requests.options.coupe.sedan" },
  { value: "Хечбек", labelKey: "requests.options.coupe.hatchback" },
];

const REQUEST_VEHICLE_KIND_OPTIONS = [
  { value: "Лек автомобил до 120 Kw", labelKey: "requests.options.vehicleKind.carUpTo120" },
  { value: "Лек автомобил над 120 Kw", labelKey: "requests.options.vehicleKind.carOver120" },
  { value: "Микробуси и ЛТ автомобили до 3.5 тона", labelKey: "requests.options.vehicleKind.minibusesUpTo3_5" },
  { value: "Мотопеди, мотоциклети, АТВ", labelKey: "requests.options.vehicleKind.mopedsMotorcyclesAtv" },
  { value: "Багажни и къмпинг ремаркета", labelKey: "requests.options.vehicleKind.luggageCampingTrailers" },
  { value: "Товарни автомобили до 3.5 - 20 тона", labelKey: "requests.options.vehicleKind.trucks3_5To20" },
  { value: "Товарни автомобили над 20 тона", labelKey: "requests.options.vehicleKind.trucksOver20" },
  { value: "Седлови влекач без прикач. у-ства", labelKey: "requests.options.vehicleKind.tractorUnit" },
  { value: "Товарни ремаркета до 10 тона", labelKey: "requests.options.vehicleKind.truckTrailersUpTo10" },
  { value: "Товарни ремаркета над 10 тона", labelKey: "requests.options.vehicleKind.truckTrailersOver10" },
  { value: "Автобуси до 10 - 20 места", labelKey: "requests.options.vehicleKind.busesUpTo20" },
  { value: "Автобуси над 20 - 40 места", labelKey: "requests.options.vehicleKind.buses20To40" },
  { value: "Автобуси над 40 места", labelKey: "requests.options.vehicleKind.busesOver40" },
  { value: "Тролейбуси", labelKey: "requests.options.vehicleKind.trolleybuses" },
  { value: "Вътрешно заводски транспорт", labelKey: "requests.options.vehicleKind.internalTransport" },
  { value: "Строителна и земеделска техн.", labelKey: "requests.options.vehicleKind.constructionAgriculture" },
];

// Colours are long combinations of a small vocabulary ("СВЕТЛО СИН МЕТАЛИК",
// "ЧЕРЕН - ПЕРЛА"). Translating them word by word keeps every one of the 203
// portal values covered without a 203-line dictionary; a word the table does
// not know stays as it came.
const REQUEST_COLOR_WORDS = {
  en: {
    "св. сив": "light grey",
    "т.кафяв": "dark brown",
    "сл кост": "ivory",
    "слоноова кост": "ivory",
    "слоноова": "ivory",
    "слонова кост": "ivory",
    "слонова": "ivory",
    "сивозелен": "grey-green",
    "синьозелен": "blue-green",
    "майфеър": "mayfair",
    "марон": "maroon",
    "металик": "metallic",
    "метално": "metal",
    "масл.": "olive",
    "бананов": "banana",
    "банан": "banana",
    "бежов": "beige",
    "бял": "white",
    "бледо": "pale",
    "бордо": "bordeaux",
    "винено": "wine",
    "виолетов": "violet",
    "вишнево": "cherry",
    "графит": "graphite",
    "гълъбово": "dove",
    "електриково": "electric",
    "електриков": "electric",
    "електрик": "electric",
    "жълт": "yellow",
    "жълто": "yellow",
    "жълта": "yellow",
    "зелен": "green",
    "зелено": "green",
    "златен": "gold",
    "златист": "gold",
    "злато": "gold",
    "карамел": "caramel",
    "кафяв": "brown",
    "кафява": "brown",
    "кварцов": "quartz",
    "кремав": "cream",
    "лилав": "lilac",
    "лилаво": "lilac",
    "лимон": "lemon",
    "лимоново": "lemon",
    "лимонено": "lemon",
    "маслено": "olive",
    "машинно": "machine",
    "млечно": "milky",
    "мръсно": "dirty",
    "небесно": "sky",
    "неразпознат": "unrecognized",
    "оксидно": "oxide",
    "оксид": "oxide",
    "оловен": "tin",
    "оранжев": "orange",
    "оранж": "orange",
    "осн.": "main",
    "доп.": "aux",
    "охра": "ochre",
    "перлен": "pearl",
    "перла": "pearl",
    "петролено": "petrol",
    "платина": "platinum",
    "пурпур": "purple",
    "пясъчно": "sand",
    "резеда": "reseda",
    "розов": "pink",
    "светло": "light",
    "сив": "grey",
    "сиво": "grey",
    "сигнално": "signal",
    "син": "blue",
    "синьо": "blue",
    "сребрист": "silver",
    "старо": "old",
    "тъмно": "dark",
    "турско": "turkish",
    "тютюнев": "tobacco",
    "хромово": "chrome",
    "чер": "black",
    "черен": "black",
    "черно": "black",
    "червен": "red",
    "червено": "red",
    "червена": "red",
    "червени": "red",
    "черв.": "red",
    "шампанско": "champagne",
    "цветни": "coloured",
    "рекл.": "advert.",
    "надписи": "lettering",
    "ленти": "stripes",
    "лента": "stripe",
    "с": "with",
    "и": "and",
  },
  tr: {
    "св. сив": "açık gri",
    "т.кафяв": "koyu kahverengi",
    "сл кост": "fildişi",
    "слоноова кост": "fildişi",
    "слоноова": "fildişi",
    "слонова кост": "fildişi",
    "слонова": "fildişi",
    "сивозелен": "gri-yeşil",
    "синьозелен": "mavi-yeşil",
    "майфеър": "mayfair",
    "марон": "bordo",
    "металик": "metalik",
    "метално": "metal",
    "масл.": "zeytin",
    "бананов": "muz",
    "банан": "muz",
    "бежов": "bej",
    "бял": "beyaz",
    "бледо": "soluk",
    "бордо": "bordo",
    "винено": "şarap",
    "виолетов": "menekşe",
    "вишнево": "vişne",
    "графит": "grafit",
    "гълъбово": "güvercin",
    "електриково": "elektrik",
    "електриков": "elektrik",
    "електрик": "elektrik",
    "жълт": "sarı",
    "жълто": "sarı",
    "жълта": "sarı",
    "зелен": "yeşil",
    "зелено": "yeşil",
    "златен": "altın",
    "златист": "altın",
    "злато": "altın",
    "карамел": "karamel",
    "кафяв": "kahverengi",
    "кафява": "kahverengi",
    "кварцов": "kuvars",
    "кремав": "krem",
    "лилав": "lila",
    "лилаво": "lila",
    "лимон": "limon",
    "лимоново": "limon",
    "лимонено": "limon",
    "маслено": "zeytin",
    "машинно": "makine",
    "млечно": "süt",
    "мръсно": "kirli",
    "небесно": "gök",
    "неразпознат": "tanımsız",
    "оксидно": "oksit",
    "оксид": "oksit",
    "оловен": "kalay",
    "оранжев": "turuncu",
    "оранж": "turuncu",
    "осн.": "ana",
    "доп.": "ek",
    "охра": "oker",
    "перлен": "inci",
    "перла": "inci",
    "петролено": "petrol",
    "платина": "platin",
    "пурпур": "mor",
    "пясъчно": "kum",
    "резеда": "rezada",
    "розов": "pembe",
    "светло": "açık",
    "сив": "gri",
    "сиво": "gri",
    "сигнално": "sinyal",
    "син": "mavi",
    "синьо": "mavi",
    "сребрист": "gümüş",
    "старо": "eski",
    "тъмно": "koyu",
    "турско": "türk",
    "тютюнев": "tütün",
    "хромово": "krom",
    "чер": "siyah",
    "черен": "siyah",
    "черно": "siyah",
    "червен": "kırmızı",
    "червено": "kırmızı",
    "червена": "kırmızı",
    "червени": "kırmızı",
    "черв.": "kırmızı",
    "шампанско": "şampanya",
    "цветни": "renkli",
    "рекл.": "reklam",
    "надписи": "yazı",
    "ленти": "şerit",
    "лента": "şerit",
    "с": "ile",
    "и": "ve",
  },
};

function requestEscapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A colour label in the broker's language; the portal's value is untouched. */
function requestColorLabel(value, lang) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  const language = requestOptionLanguage(lang);
  if (!text || language === "bg") return text;
  const dict = REQUEST_COLOR_WORDS[language];
  if (!dict || Object.keys(dict).length === 0) return text;
  const keys = Object.keys(dict).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(keys.map(requestEscapeRegExp).join("|"), "gi");
  const translated = text
    .replace(pattern, (match) => dict[match.toLowerCase()] || match)
    .replace(/\s+/g, " ")
    .trim();
  return translated.charAt(0).toUpperCase() + translated.slice(1);
}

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

function requestTextOptions(list, labelKeys) {
  const keys = labelKeys instanceof Map ? labelKeys : null;
  return (Array.isArray(list) ? list : []).map((text) => {
    const value = String(text);
    const key = keys ? keys.get(value) : "";
    return {
      value,
      label: key ? requestOptionLabel(key, value) : value,
    };
  });
}

function requestMakeOptions(lang) {
  const other = requestOptionLabel("requests.options.otherMake", REQUEST_OTHER_MAKE, lang);
  return requestVehicleList("makes").map((text) => {
    const value = String(text);
    return { value, label: value === REQUEST_OTHER_MAKE ? other : value };
  });
}

function requestColourOptions(lang) {
  return requestVehicleList("colours").map((text) => {
    const value = String(text);
    return { value, label: requestColorLabel(value, lang) };
  });
}

function requestMappedOptions(listName, entries, lang) {
  const keys = requestLabelMap(entries);
  return requestVehicleList(listName).map((text) => {
    const value = String(text);
    const key = keys.get(value);
    return { value, label: key ? requestOptionLabel(key, value, lang) : value };
  });
}

function requestDurationOptions(lang) {
  return requestLabeledOptions(REQUEST_DURATION_OPTIONS, lang);
}

function requestVehicleTypeOptions(lang) {
  return requestLabeledOptions(REQUEST_VEHICLE_TYPE_OPTIONS, lang);
}

function requestAlarmOptions(lang) {
  return requestLabeledOptions(REQUEST_ALARM_OPTIONS, lang);
}

function requestVolumeTypeOptions(lang) {
  return requestMappedOptions("volumeTypes", REQUEST_VOLUME_TYPE_OPTIONS, lang);
}

function requestCoupeOptions(lang) {
  return requestMappedOptions("coupes", REQUEST_COUPE_OPTIONS, lang);
}

function requestVehicleKindOptions(lang) {
  return requestMappedOptions("vehicleKinds", REQUEST_VEHICLE_KIND_OPTIONS, lang);
}

/** The models Bulins offers for one make (empty until a make is chosen). */
function requestCarModelOptions(make, lang) {
  const text = String(make === undefined || make === null ? "" : make).trim();
  const data = requestVehicleData();
  if (!text || !data || !data.models || !Array.isArray(data.models[text])) {
    return [];
  }
  const other = requestOptionLabel("requests.options.otherModel", REQUEST_OTHER_MODEL, lang);
  return data.models[text].map((value) => {
    const optionValue = String(value);
    return {
      value: optionValue,
      label: optionValue === REQUEST_OTHER_MODEL ? other : optionValue,
    };
  });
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
    options: requestAlarmOptions,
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
    options: requestDurationOptions,
    required: true,
  },
  {
    key: "vehicleType",
    labelKey: "requests.fields.vehicleType",
    type: "select",
    options: requestVehicleTypeOptions,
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

/** The option table of a fixed-list field, for showing a stored value. */
function requestFieldOptionEntries(key) {
  if (key === "duration") return REQUEST_DURATION_OPTIONS;
  if (key === "vehicleType") return REQUEST_VEHICLE_TYPE_OPTIONS;
  if (key === "alarm") return REQUEST_ALARM_OPTIONS;
  if (key === "vehicleTypeVolume") return REQUEST_VOLUME_TYPE_OPTIONS;
  if (key === "coupe") return REQUEST_COUPE_OPTIONS;
  if (key === "vehicleKind") return REQUEST_VEHICLE_KIND_OPTIONS;
  if (key === "carBrand") {
    return [{ value: REQUEST_OTHER_MAKE, labelKey: "requests.options.otherMake" }];
  }
  if (key === "carModel") {
    return [{ value: REQUEST_OTHER_MODEL, labelKey: "requests.options.otherModel" }];
  }
  return null;
}

/**
 * A stored field value as the broker should read it in the current language.
 *
 * The data stays exactly as the office stored it (the form sends the same raw
 * value back), only the visible label is translated. Values with no option
 * table (a name, a number, an old free-text answer) come back unchanged.
 *
 * @param {string} key   The field key ("duration", "color", ...).
 * @param {*} value      The raw stored value.
 * @param {string} [lang]  Optional explicit UI language.
 * @returns {string}
 */
function requestFieldDisplayValue(key, value, lang) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  if (!text) return "";
  if (key === "country") {
    const code = REQUEST_COUNTRY_CODES.find(
      (entry) => requestCountryNameBg(entry) === text
    );
    if (!code) return text;
    const language = requestOptionLanguage(lang);
    const local = requestCountryName(code, language);
    return language === "bg" || local === text ? text : `${local} — ${text}`;
  }
  if (key === "color") return requestColorLabel(text, lang);
  const entries = requestFieldOptionEntries(key);
  if (!entries) return text;
  const entry = entries.find((option) => String(option.value) === text);
  return entry ? requestOptionLabel(entry.labelKey, text, lang) : text;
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
