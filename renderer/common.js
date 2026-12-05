"use strict";

// Shared helpers for the broker client's windows.
// Load this file before any page-specific logic script.
//
// This is deliberately NOT the office client's common.js: a broker must not
// receive the office's strings, endpoints or helpers (payroll, expenses,
// employee tools). The function names and meanings are the same, so the login
// form that came from the office client behaves exactly as it does there.

// API host. The value is defined once in src/config.js (API_DOMAIN) and handed
// over by renderer/preload.js. The fallbacks only apply outside the Electron
// shell (unit tests, a plain-browser preview).
const FALLBACK_API_BASE = "https://bulsig.online";
const FALLBACK_WS_URL = "wss://bulsig.online/ws";

const BridgeConfig = (typeof window !== "undefined" && window.bridge) || {};

const API_BASE = String(BridgeConfig.ApiBase || FALLBACK_API_BASE).replace(
  /\/+$/,
  ""
);
const WS_URL = String(BridgeConfig.WsUrl || FALLBACK_WS_URL).replace(/\/+$/, "");

// ---------------------------------------------------------------------------
// Internationalisation (Bulgarian, English, Turkish).
//
// Bulgarian is the default, like the office client. The choice is stored under
// "lang"; setLang() re-translates static markup and the pages re-render the
// generated parts.
// ---------------------------------------------------------------------------
const I18N = {
  en: {
    brand: "Broker Portal",
    username: "Username",
    password: "Password",
    login: "Login",
    logout: "Logout",
    showPassword: "Show password",
    hidePassword: "Hide password",
    rememberLogin: "Remember login details",
    rememberLoginHint:
      "The username and password are kept encrypted on this computer, so the form is filled in next time.",
    enterCredentials: "Enter username and password",
    accessDenied: "Access Denied",
    sessionExpired: "Session expired",
    serverError: "Server Error",
    blockedBeforeServer:
      "The request was blocked before reaching the server (hosting firewall, antivirus or network proxy)",
    "err.invalidCredentials": "Invalid username or password",
    "err.credentialsRequired": "Enter a username and a password",
    "err.accountSuspended": "This account is suspended",
    "err.notBrokerRole": "This account is not a broker account",
    loading: "Loading…",
    close: "Close",
    cancel: "Cancel",
    error: "Error",
    retry: "Retry",
    refresh: "Refresh",

    "net.connected": "Connected",
    "net.offline": "Offline",
    "net.checking": "Checking…",
    "net.slow": "Slow connection",

    "login.signingIn": "Signing in…",
    "login.retrying": "Server unreachable — retrying…",
    "login.retryingSlow": "The server is slow — retrying…",
    "login.waitingServer": "Waiting for the server…",
    "login.offline": "No connection — the server is unreachable",
    "login.success": "Login successful — loading…",
    "login.elapsed": "{seconds} s",
    "login.timeout": "The server did not answer in time.",
    "login.networkFailed": "Could not reach the server.",
    "login.noToken":
      "The answer did not come from our server. Check the connection and try again.",
    "login.notBroker": "This account is not a broker account.",
    "login.brokerUnlinked":
      "This account is not linked to a broker yet. Ask the office to link it.",

    "requests.title": "Requests",
    "requests.new": "New request",
    "requests.searchPlaceholder": "Search requests…",
    "requests.searchClear": "Clear the search",
    "requests.searchNoResults": "Nothing matches “{q}”.",
    "requests.empty": "You have not sent any requests yet.",
    "requests.pendingSection": "Awaiting approval",
    "requests.decidedSection": "Answered",
    "requests.status.pending": "Awaiting approval",
    "requests.status.approved": "Approved",
    "requests.status.rejected": "Rejected",
    "requests.status.cancelled": "Cancelled",
    "requests.messageFromOffice": "Message from the office",
    "requests.unreadOfficeMessage": "New message from the office",
    "requests.you": "You",
    "requests.office": "Office",
    "requests.cancelRequest": "Cancel request",
    "requests.cancelConfirm":
      "Withdraw this request? The office will no longer see it.",
    "requests.cancelFailed": "The request could not be withdrawn.",
    "requests.replyPlaceholder": "Write a message…",
    "requests.sendMessage": "Send",
    "requests.messageSent": "Message sent.",
    "requests.messageFailed": "The message could not be sent.",

    "requests.fields.title": "Policy details",
    "requests.fields.hint": "Fill in what you know — the office completes the rest.",
    "requests.fields.infoTitle": "Client and vehicle",
    "requests.fields.clientName": "Client name",
    "requests.fields.address": "Address",
    "requests.fields.chassisNumber": "Chassis number",
    "requests.fields.carBrand": "Car brand",
    "requests.fields.color": "Color",
    "requests.fields.carNumber": "Car number",
    "requests.fields.policyNumber": "Policy number",
    "requests.fields.blancNumber": "Blanc number",
    "requests.fields.duration": "Duration",
    "requests.fields.vehicleType": "Vehicle type",
    "requests.fields.startDate": "Start date",
    "requests.fields.currency": "Currency",
    "requests.fields.notProvided": "not provided",
    "requests.subjectTemplate":
      "Duration: {duration}, Starting Date: {startDate}, Blanc Number: {blancNumber}",

    "requests.form.subjectPreview": "Subject: {subject}",
    "requests.form.required": "Fill in “{field}”.",
    "requests.form.requiredHint": "Fields marked * are required.",
    "requests.form.blancInvalid":
      "The Blanc number must be a positive whole number.",
    "requests.form.filesRequired": "Attach at least one file.",
    "requests.form.files": "Files",
    "requests.form.dropTitle": "Drop files here",
    "requests.form.dropHint":
      "or click to choose — at least {n}, up to {max}, {size} MB each",
    "requests.form.filesNote":
      "The office needs the document in order to issue the policy.",
    "requests.form.message": "Message",
    "requests.form.messageOptional": "optional",
    "requests.form.messagePlaceholder": "Anything else the office should know…",
    "requests.form.removeFile": "Remove",
    "requests.form.fileTooBig": "“{name}” is larger than {size} MB.",
    "requests.form.tooManyFiles": "You can attach at most {n} files.",
    "requests.form.send": "Send request",
    "requests.form.sending": "Sending…",
    "requests.form.sent": "Request sent.",
    "requests.form.queued":
      "No connection — the request is saved here and will be sent automatically.",
    "requests.form.queueFailed":
      "No connection, and this request is too large to keep on this computer. Reconnect and send it again.",
    "requests.form.failed": "The request could not be sent: {reason}",

    "requests.documents": "Documents",
    "requests.noDocuments": "No documents yet.",
    "requests.print": "Print",
    "requests.printing": "Printing…",
    "requests.printed": "Sent to the printer",
    "requests.printFailed": "Print failed: {reason}",
    "requests.noPrinter":
      "No printer is available on this computer. Set a default printer and try again.",
    "requests.autoPrint": "Print approved files automatically",
    "requests.autoPrintHint":
      "New documents are printed as soon as a request is approved.",
  },

  bg: {
    brand: "Портал за брокери",
    username: "Потребител",
    password: "Парола",
    login: "Вход",
    logout: "Изход",
    showPassword: "Покажи паролата",
    hidePassword: "Скрий паролата",
    rememberLogin: "Запомни данните за вход",
    rememberLoginHint:
      "Потребителят и паролата се запазват шифровани на този компютър, за да се попълват при следващо стартиране.",
    enterCredentials: "Въведете потребител и парола",
    accessDenied: "Достъпът е отказан",
    sessionExpired: "Сесията изтече",
    serverError: "Грешка в сървъра",
    blockedBeforeServer:
      "Заявката беше блокирана, преди да стигне до сървъра (защитна стена, антивирусна програма или мрежов прокси сървър)",
    "err.invalidCredentials": "Грешно потребителско име или парола",
    "err.credentialsRequired": "Въведете потребителско име и парола",
    "err.accountSuspended": "Този профил е спрян",
    "err.notBrokerRole": "Този профил не е брокерски",
    loading: "Зареждане…",
    close: "Затвори",
    cancel: "Отказ",
    error: "Грешка",
    retry: "Опитай отново",
    refresh: "Обнови",

    "net.connected": "Свързан",
    "net.offline": "Няма връзка",
    "net.checking": "Проверка…",
    "net.slow": "Бавна връзка",

    "login.signingIn": "Влизане…",
    "login.retrying": "Сървърът не отговаря — нов опит…",
    "login.retryingSlow": "Сървърът е бавен — нов опит…",
    "login.waitingServer": "Изчакване на сървъра…",
    "login.offline": "Няма връзка — сървърът е недостъпен",
    "login.success": "Успешен вход — зареждане…",
    "login.elapsed": "{seconds} сек",
    "login.timeout": "Сървърът не отговори навреме.",
    "login.networkFailed": "Сървърът не може да бъде достигнат.",
    "login.noToken":
      "Отговорът не е от нашия сървър. Проверете връзката и опитайте отново.",
    "login.notBroker": "Този профил не е брокерски.",
    "login.brokerUnlinked":
      "Този профил все още не е свързан с брокер. Помолете офиса да го свърже.",

    "requests.title": "Заявки",
    "requests.new": "Нова заявка",
    "requests.searchPlaceholder": "Търсене в заявките…",
    "requests.searchClear": "Изчисти търсенето",
    "requests.searchNoResults": "Няма съвпадения за „{q}“.",
    "requests.empty": "Все още не сте изпратили заявки.",
    "requests.pendingSection": "Чакащи одобрение",
    "requests.decidedSection": "Отговорени",
    "requests.status.pending": "Чака одобрение",
    "requests.status.approved": "Одобрена",
    "requests.status.rejected": "Отказана",
    "requests.status.cancelled": "Оттеглена",
    "requests.messageFromOffice": "Съобщение от офиса",
    "requests.unreadOfficeMessage": "Ново съобщение от офиса",
    "requests.you": "Вие",
    "requests.office": "Офис",
    "requests.cancelRequest": "Оттегли заявката",
    "requests.cancelConfirm":
      "Да се оттегли ли заявката? Офисът вече няма да я вижда.",
    "requests.cancelFailed": "Заявката не може да бъде оттеглена.",
    "requests.replyPlaceholder": "Напишете съобщение…",
    "requests.sendMessage": "Изпрати",
    "requests.messageSent": "Съобщението е изпратено.",
    "requests.messageFailed": "Съобщението не може да бъде изпратено.",

    "requests.fields.title": "Данни за полицата",
    "requests.fields.hint": "Попълнете каквото знаете — останалото го допълва офисът.",
    "requests.fields.infoTitle": "Клиент и автомобил",
    "requests.fields.clientName": "Име на клиент",
    "requests.fields.address": "Адрес",
    "requests.fields.chassisNumber": "Номер на рама",
    "requests.fields.carBrand": "Марка автомобил",
    "requests.fields.color": "Цвят",
    "requests.fields.carNumber": "Номер автомобил",
    "requests.fields.policyNumber": "Полица номер",
    "requests.fields.blancNumber": "Бланка номер",
    "requests.fields.duration": "Срок",
    "requests.fields.vehicleType": "Вид превозно средство",
    "requests.fields.startDate": "Начална дата",
    "requests.fields.currency": "Валута",
    "requests.fields.notProvided": "не е подадено",
    "requests.subjectTemplate":
      "Срок: {duration}, Начална дата: {startDate}, Бланка номер: {blancNumber}",

    "requests.form.subjectPreview": "Тема: {subject}",
    "requests.form.required": "Попълнете „{field}“.",
    "requests.form.requiredHint": "Полетата с * са задължителни.",
    "requests.form.blancInvalid":
      "Бланка номер трябва да е положително цяло число.",
    "requests.form.filesRequired": "Прикачете поне един файл.",
    "requests.form.files": "Файлове",
    "requests.form.dropTitle": "Пуснете файлове тук",
    "requests.form.dropHint":
      "или щракнете, за да изберете — поне {n}, до {max}, по {size} MB",
    "requests.form.filesNote":
      "Офисът се нуждае от документа, за да издаде полицата.",
    "requests.form.message": "Съобщение",
    "requests.form.messageOptional": "по избор",
    "requests.form.messagePlaceholder": "Друго, което офисът трябва да знае…",
    "requests.form.removeFile": "Премахни",
    "requests.form.fileTooBig": "„{name}“ е по-голям от {size} MB.",
    "requests.form.tooManyFiles": "Може да прикачите най-много {n} файла.",
    "requests.form.send": "Изпрати заявката",
    "requests.form.sending": "Изпращане…",
    "requests.form.sent": "Заявката е изпратена.",
    "requests.form.queued":
      "Няма връзка — заявката е запазена тук и ще бъде изпратена автоматично.",
    "requests.form.queueFailed":
      "Няма връзка, а заявката е твърде голяма, за да се запази на този компютър. Свържете се отново и я изпратете.",
    "requests.form.failed": "Заявката не може да бъде изпратена: {reason}",

    "requests.documents": "Документи",
    "requests.noDocuments": "Все още няма документи.",
    "requests.print": "Печат",
    "requests.printing": "Печат…",
    "requests.printed": "Изпратено към принтера",
    "requests.printFailed": "Печатът не успя: {reason}",
    "requests.noPrinter":
      "На този компютър няма принтер. Задайте принтер по подразбиране и опитайте отново.",
    "requests.autoPrint": "Автоматичен печат на одобрените файлове",
    "requests.autoPrintHint":
      "Новите документи се печатат веднага щом заявката бъде одобрена.",
  },


  tr: {
    brand: "Broker Portalı",
    username: "Kullanıcı adı",
    password: "Şifre",
    login: "Giriş",
    logout: "Çıkış",
    showPassword: "Şifreyi göster",
    hidePassword: "Şifreyi gizle",
    rememberLogin: "Giriş bilgilerini hatırla",
    rememberLoginHint:
      "Kullanıcı adı ve şifre bu bilgisayarda şifrelenmiş olarak saklanır; form bir sonraki açılışta doldurulur.",
    enterCredentials: "Kullanıcı adı ve şifre girin",
    accessDenied: "Erişim reddedildi",
    sessionExpired: "Oturum sona erdi",
    serverError: "Sunucu hatası",
    blockedBeforeServer:
      "İstek sunucuya ulaşmadan engellendi (güvenlik duvarı, antivirüs veya ağ proxy'si)",
    "err.invalidCredentials": "Kullanıcı adı veya şifre hatalı",
    "err.credentialsRequired": "Kullanıcı adı ve şifre girin",
    "err.accountSuspended": "Bu hesap askıya alındı",
    "err.notBrokerRole": "Bu hesap bir broker hesabı değil",
    loading: "Yükleniyor…",
    close: "Kapat",
    cancel: "İptal",
    error: "Hata",
    retry: "Tekrar dene",
    refresh: "Yenile",

    "net.connected": "Bağlı",
    "net.offline": "Bağlantı yok",
    "net.checking": "Kontrol ediliyor…",
    "net.slow": "Yavaş bağlantı",

    "login.signingIn": "Giriş yapılıyor…",
    "login.retrying": "Sunucuya ulaşılamıyor — yeniden deneniyor…",
    "login.retryingSlow": "Sunucu yavaş — yeniden deneniyor…",
    "login.waitingServer": "Sunucu bekleniyor…",
    "login.offline": "Bağlantı yok — sunucuya ulaşılamıyor",
    "login.success": "Giriş başarılı — yükleniyor…",
    "login.elapsed": "{seconds} sn",
    "login.timeout": "Sunucu zamanında yanıt vermedi.",
    "login.networkFailed": "Sunucuya ulaşılamadı.",
    "login.noToken":
      "Yanıt bizim sunucumuzdan gelmedi. Bağlantıyı kontrol edip tekrar deneyin.",
    "login.notBroker": "Bu hesap bir broker hesabı değil.",
    "login.brokerUnlinked":
      "Bu hesap henüz bir brokera bağlı değil. Ofisten bağlamasını isteyin.",

    "requests.title": "Talepler",
    "requests.new": "Yeni talep",
    "requests.searchPlaceholder": "Taleplerde ara…",
    "requests.searchClear": "Aramayı temizle",
    "requests.searchNoResults": "„{q}“ için sonuç yok.",
    "requests.empty": "Henüz talep göndermediniz.",
    "requests.pendingSection": "Onay bekleyen",
    "requests.decidedSection": "Yanıtlanan",
    "requests.status.pending": "Onay bekliyor",
    "requests.status.approved": "Onaylandı",
    "requests.status.rejected": "Reddedildi",
    "requests.status.cancelled": "Geri çekildi",
    "requests.messageFromOffice": "Ofisten mesaj",
    "requests.unreadOfficeMessage": "Ofisten yeni mesaj",
    "requests.you": "Siz",
    "requests.office": "Ofis",
    "requests.cancelRequest": "Talebi geri çek",
    "requests.cancelConfirm":
      "Talep geri çekilsin mi? Ofis artık göremeyecek.",
    "requests.cancelFailed": "Talep geri çekilemedi.",
    "requests.replyPlaceholder": "Mesaj yazın…",
    "requests.sendMessage": "Gönder",
    "requests.messageSent": "Mesaj gönderildi.",
    "requests.messageFailed": "Mesaj gönderilemedi.",

    "requests.fields.title": "Poliçe bilgileri",
    "requests.fields.hint": "Bildiklerinizi girin — gerisini ofis tamamlar.",
    "requests.fields.infoTitle": "Müşteri ve araç",
    "requests.fields.clientName": "Müşteri adı",
    "requests.fields.address": "Adres",
    "requests.fields.chassisNumber": "Şasi numarası",
    "requests.fields.carBrand": "Araç markası",
    "requests.fields.color": "Renk",
    "requests.fields.carNumber": "Araç numarası",
    "requests.fields.policyNumber": "Poliçe numarası",
    "requests.fields.blancNumber": "Blank numarası",
    "requests.fields.duration": "Süre",
    "requests.fields.vehicleType": "Araç tipi",
    "requests.fields.startDate": "Başlangıç tarihi",
    "requests.fields.currency": "Para birimi",
    "requests.fields.notProvided": "verilmedi",
    "requests.subjectTemplate":
      "Süre: {duration}, Başlangıç tarihi: {startDate}, Blank numarası: {blancNumber}",

    "requests.form.subjectPreview": "Konu: {subject}",
    "requests.form.required": "„{field}“ alanını doldurun.",
    "requests.form.requiredHint": "* işaretli alanlar zorunludur.",
    "requests.form.blancInvalid": "Blank numarası pozitif bir tam sayı olmalıdır.",
    "requests.form.filesRequired": "En az bir dosya ekleyin.",
    "requests.form.files": "Dosyalar",
    "requests.form.dropTitle": "Dosyaları buraya bırakın",
    "requests.form.dropHint":
      "veya seçmek için tıklayın — en az {n}, en fazla {max}, her biri {size} MB",
    "requests.form.filesNote":
      "Ofisin poliçeyi düzenleyebilmesi için belgeye ihtiyacı var.",
    "requests.form.message": "Mesaj",
    "requests.form.messageOptional": "isteğe bağlı",
    "requests.form.messagePlaceholder": "Ofisin bilmesi gereken başka bir şey…",
    "requests.form.removeFile": "Kaldır",
    "requests.form.fileTooBig": "„{name}“ {size} MB'dan büyük.",
    "requests.form.tooManyFiles": "En fazla {n} dosya ekleyebilirsiniz.",
    "requests.form.send": "Talebi gönder",
    "requests.form.sending": "Gönderiliyor…",
    "requests.form.sent": "Talep gönderildi.",
    "requests.form.queued":
      "Bağlantı yok — talep burada kaydedildi ve otomatik olarak gönderilecek.",
    "requests.form.queueFailed":
      "Bağlantı yok ve bu talep bu bilgisayarda saklanamayacak kadar büyük. Yeniden bağlanıp tekrar gönderin.",
    "requests.form.failed": "Talep gönderilemedi: {reason}",

    "requests.documents": "Belgeler",
    "requests.noDocuments": "Henüz belge yok.",
    "requests.print": "Yazdır",
    "requests.printing": "Yazdırılıyor…",
    "requests.printed": "Yazıcıya gönderildi",
    "requests.printFailed": "Yazdırma başarısız: {reason}",
    "requests.noPrinter":
      "Bu bilgisayarda yazıcı yok. Varsayılan bir yazıcı seçip tekrar deneyin.",
    "requests.autoPrint": "Onaylanan dosyaları otomatik yazdır",
    "requests.autoPrintHint":
      "Talep onaylanır onaylanmaz yeni belgeler yazdırılır.",
  },
};


// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

const LANGS = ["bg", "en", "tr"];

let currentLang = localStorage.getItem("lang") || "bg";
if (!I18N[currentLang]) currentLang = "bg";

function getLang() {
  return currentLang;
}

function setLang(lang) {
  currentLang = I18N[lang] ? lang : "bg";
  localStorage.setItem("lang", currentLang);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = currentLang;
  }
  translatePage();
  if (typeof refreshShiftReminder === "function") refreshShiftReminder();
  return currentLang;
}

function toggleLang() {
  const index = LANGS.indexOf(currentLang);
  return setLang(LANGS[(index + 1) % LANGS.length]);
}

function t(key, fallback) {
  const dict = I18N[currentLang];
  if (dict && dict[key] !== undefined) return dict[key];
  if (I18N.en && I18N.en[key] !== undefined) return I18N.en[key];
  return fallback !== undefined ? fallback : key;
}

// Translate the static markup as soon as the page exists, so a stored language
// (BG/EN/TR) is applied to the labels that carry data-i18n.
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => translatePage());
  } else {
    translatePage();
  }
}

// {name} placeholders, so a string never has to be concatenated in code.
function fmt(template, values) {
  if (!template) return "";
  return String(template).replace(/\{(\w+)\}/g, (match, key) =>
    values && values[key] !== undefined ? String(values[key]) : match
  );
}

// Translate any static DOM marked with data-i18n / data-i18n-placeholder /
// data-i18n-title attributes.
function translatePage() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = t(node.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
    node.placeholder = t(node.getAttribute("data-i18n-placeholder"));
  });
  document.querySelectorAll("[data-i18n-title]").forEach((node) => {
    node.title = t(node.getAttribute("data-i18n-title"));
  });
}

// ---------------------------------------------------------------------------
// Session (the token comes from POST /logme and is sent as a Bearer token)
// ---------------------------------------------------------------------------

function getToken() {
  return localStorage.getItem("token") || "";
}

function getUsername() {
  return localStorage.getItem("username") || "";
}

function getRole() {
  return localStorage.getItem("role") || "";
}

function getBrokerId() {
  const id = Number(localStorage.getItem("brokerId"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

function isLoggedIn() {
  return Boolean(getToken());
}

function clearSession() {
  ["token", "username", "role", "brokerId"].forEach((key) =>
    localStorage.removeItem(key)
  );
}

// Anything that ends the session drops the broker on the login form with a
// one-shot notice explaining why, instead of leaving them on a dead page.
function redirectToLogin(reasonKey) {
  clearSession();
  if (reasonKey) {
    try {
      localStorage.setItem("loginNotice", reasonKey);
    } catch {
      // storage full/blocked: the notice is cosmetic
    }
  }
  if (typeof window !== "undefined" && window.bridge && window.bridge.LoadNewPage) {
    window.bridge.LoadNewPage("renderer/LoginPage/index.html");
    return;
  }
  window.location.href = "renderer/LoginPage/index.html";
}

function requireLogin() {
  if (isLoggedIn()) return true;
  redirectToLogin("sessionExpired");
  return false;
}

function logout() {
  const token = getToken();
  if (token) {
    // Best effort: the server drops the token; the local session is cleared
    // either way so a shared computer never keeps a working login.
    fetch(`${API_BASE}/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
  redirectToLogin("");
}


// The server answers errors as `{ error: "..." }`. The ones a broker can meet
// are translated; anything else keeps the server's own wording.
const SERVER_ERROR_TRANSLATIONS = {
  "Invalid username or password": "err.invalidCredentials",
  "Username and Password are required": "err.credentialsRequired",
  "Account suspended": "err.accountSuspended",
  "Access Denied: unknown role": "err.notBrokerRole",
  "Unauthorized: invalid or expired token": "sessionExpired",
  "Unauthorized: missing token": "sessionExpired",
  Unauthorized: "sessionExpired",
  "Forbidden: insufficient permissions": "accessDenied",
  Forbidden: "accessDenied",
  "Forbidden: this account is not linked to a broker": "login.brokerUnlinked",
};

function translateError(message) {
  const text = String(message || "").trim();
  if (!text) return "";
  const key = SERVER_ERROR_TRANSLATIONS[text];
  if (!key) return text;
  const translated = t(key);
  return translated === key ? text : translated;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

const API_TIMEOUT_MS = 30000;
const API_RETRY_BASE_MS = 800;

// Fetch helper that attaches the Bearer token and handles 401 globally. GETs
// are retried (a momentary blip must not empty the request list); writes are
// never retried blindly - the broker requests carry a ClientMessageId so a
// deliberate retry cannot create the same request twice.
async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const retryable = method === "GET" || method === "HEAD";
  const attempts = retryable ? 3 : 1;
  const headers = Object.assign(
    { Authorization: `Bearer ${getToken()}` },
    options.headers || {}
  );
  let lastError = null;

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      await new Promise((r) =>
        setTimeout(r, API_RETRY_BASE_MS * Math.pow(2, attempt - 1))
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, { ...options, headers, signal: controller.signal });
    } catch (err) {
      clearTimeout(timer);
      if (retryable && (err.name === "AbortError" || err instanceof TypeError)) {
        lastError = err;
        continue;
      }
      throw err;
    }

    let raw = "";
    try {
      raw = await res.text();
    } catch {
      raw = "";
    }
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    clearTimeout(timer);

    if (res.status === 401) {
      redirectToLogin("sessionExpired");
      throw new Error(t("sessionExpired"));
    }
    if (!res.ok) {
      if (retryable && (res.status === 429 || res.status >= 500)) {
        lastError = new Error(
          data.error ? translateError(data.error) : `Request failed (${res.status})`
        );
        continue;
      }
      const message =
        (data.error && translateError(data.error)) ||
        (raw && raw.charAt(0) !== "{" ? t("blockedBeforeServer") : "") ||
        `Request failed (${res.status})`;
      const error = new Error(message);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  if (lastError) throw lastError;
  throw new Error("Request failed");
}

// ---------------------------------------------------------------------------
// DOM + small UI helpers
// ---------------------------------------------------------------------------

// DOM factory. `el("button", "Text", { class: "secondary" })`
function el(tag, text, attrs) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (attrs) {
    for (const key in attrs) {
      if (key === "class") node.className = attrs[key];
      else if (key === "type") node.type = attrs[key];
      else node.setAttribute(key, attrs[key]);
    }
  }
  return node;
}

// One eye icon for every password field, exactly as in the office client: a
// plain eye means "masked", an eye with a slash means "readable now". The
// state lives on aria-pressed, which .pw-toggle in app.css keys off.
const PASSWORD_EYE_ICON_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
  '<path d="M2.5 12Q6.25 5.6 12 5.6T21.5 12Q17.75 18.4 12 18.4T2.5 12Z"/>' +
  '<circle cx="12" cy="12" r="2.8"/>' +
  '<path class="pw-eye-slash" d="M3.8 3.8 20.2 20.2"/>' +
  "</svg>";

function setupPasswordToggle(button, input) {
  if (!button || !input) return null;

  function sync() {
    const visible = input.type === "text";
    const label = t(visible ? "hidePassword" : "showPassword");
    button.setAttribute("aria-pressed", visible ? "true" : "false");
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  button.addEventListener("click", () => {
    const visible = input.type === "text";
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.type = visible ? "password" : "text";
    try {
      if (typeof start === "number") input.setSelectionRange(start, end);
    } catch {
      // not offered by every input type
    }
    if (typeof input.focus === "function") input.focus();
    sync();
  });

  sync();
  return { sync };
}


// ---------------------------------------------------------------------------
// Feedback and formatting
// ---------------------------------------------------------------------------

// One line in userData/logs/network.log (the trail support can read).
function logEvent(channel, message) {
  if (
    typeof window !== "undefined" &&
    window.bridge &&
    typeof window.bridge.LogEvent === "function"
  ) {
    window.bridge.LogEvent(channel, message);
  }
}

// Small transient message in the corner. `kind` is "success" | "error" | "".
// Printing is silent, so this is often the only sign a document was printed.
function toast(message, kind) {
  if (typeof document === "undefined" || !message) return;
  let host = document.getElementById("ToastHost");
  if (!host) {
    host = el("div", null, { id: "ToastHost", class: "toast-host", role: "status", "aria-live": "polite" });
    document.body.appendChild(host);
  }
  const item = el("div", message, { class: "toast" + (kind ? ` ${kind}` : "") });
  host.appendChild(item);
  setTimeout(() => item.classList.add("visible"), 10);
  setTimeout(() => {
    item.classList.remove("visible");
    setTimeout(() => item.remove(), 300);
  }, 4200);
}

// "12.03 14:22" in the broker's own locale.
function formatDateTime(value) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return "";
  try {
    return date.toLocaleString(getLang() === "en" ? "en-GB" : getLang() === "tr" ? "tr-TR" : "bg-BG", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

// "840 KB" / "2,4 MB".
function formatBytes(size) {
  const bytes = Number(size) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1).replace(".", ",")} MB`;
}

// BG / EN / TR switch. `onChange` runs after the language changed, so a page
// can re-render the parts it builds itself.
function buildLangSwitch(onChange) {
  const group = el("div", null, {
    class: "lang-switch",
    role: "group",
    "aria-label": "Language",
  });
  LANGS.forEach((code) => {
    const button = el("button", code.toUpperCase(), {
      type: "button",
      class: "lang-choice",
    });
    button.dataset.lang = code;
    button.addEventListener("click", () => {
      setLang(code);
      sync();
      if (typeof onChange === "function") onChange(code);
    });
    group.appendChild(button);
  });
  function sync() {
    group.querySelectorAll(".lang-choice").forEach((button) => {
      button.classList.toggle("active", button.dataset.lang === currentLang);
    });
  }
  sync();
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLang;
  }
  return { node: group, sync };
}

