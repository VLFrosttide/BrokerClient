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
    "requests.conversation": "Conversation",
    "requests.gone": "This request no longer exists.",
    "requests.pageUnavailable":
      "This computer cannot open the request's page. Close and open the program again.",
    "requests.withdrawn": "Request withdrawn.",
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

    "requests.resubmit": "Fix and send again",
    "requests.resubmitReason": "The office rejected this request: “{text}”",
    "requests.resubmitDeadline": "You can change it and send it again until {time}.",
    "requests.resubmitExpired":
      "This request can no longer be changed — the two hours are over.",
    "requests.resubmitOffline":
      "No connection — nothing was sent. The request is unchanged; try again when the connection is back.",
    "requests.resubmitFailed": "The request could not be sent again.",
    "requests.stale": "Expired",
    "requests.staleSection": "Expired",
    "requests.staleHint":
      "Nobody has written for two hours, so these can no longer be changed. Write a message to bring one back — the office clears them out once a day.",
    "requests.delete": "Delete request",
    "requests.deleteTitle": "Delete this request?",
    "requests.deleteConfirm":
      "Delete “{name}”? It disappears from your list and from the office dashboard.",
    "requests.deleted": "Request deleted.",
    "requests.deleteFailed": "The request could not be deleted.",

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
    "requests.form.removeFile": "Remove",
    "requests.form.fileTooBig": "“{name}” is larger than {size} MB.",
    "requests.form.tooManyFiles": "You can attach at most {n} files.",
    "requests.form.send": "Send request",
    "requests.form.sending": "Sending…",
    "requests.form.sent": "Request sent.",
    "requests.form.resend": "Send again",
    "requests.form.resending": "Sending again…",
    "requests.form.sentAgain": "Request sent to the office again.",
    "requests.form.keepFiles": "Already attached",
    "requests.form.removeAttachment": "Remove the file",
    "requests.form.leaveTitle": "Leave the form?",
    "requests.form.leaveConfirm":
      "What you typed has not been sent, and leaving throws it away.",
    "requests.form.leave": "Leave without sending",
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

    // Auto-update banner (renderUpdateBanner below).
    "update.downloading": "Downloading update {version}… {percent}%",
    "update.downloadingUnknown": "Downloading update {version}…",
    "update.unknownVersion": "a new version",
    "update.ready": "Update {version} is ready to install",
    "update.readyHint":
      "Restart to apply it now, or it will be installed when the app is closed.",
    "update.restartNow": "Restart now",
    "update.later": "Later",
    "update.restarting": "Restarting…",
    "update.restartFailed":
      "Could not restart — close and open the app manually to apply the update.",

    // Confirmation dialog (appConfirm below) and its restart question.
    confirmTitle: "Please confirm",
    confirmOk: "Confirm",
    confirmCancel: "Cancel",
    "update.restartTitle": "Restart to install the update",
    "update.restartConfirm":
      "The app closes and opens again with version {version}. Anything not saved is lost.",
    "update.restartConfirmDraft":
      "The request you are writing has not been sent yet. Restarting now loses it — send the request first, or cancel and restart later.",
    "update.restartAnyway": "Restart and lose it",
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
    "requests.conversation": "Разговор",
    "requests.gone": "Тази заявка вече не съществува.",
    "requests.pageUnavailable":
      "Този компютър не може да отвори страницата на заявката. Затворете и отворете програмата отново.",
    "requests.withdrawn": "Заявката е оттеглена.",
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

    "requests.resubmit": "Поправи и изпрати отново",
    "requests.resubmitReason": "Офисът отказа тази заявка: „{text}“",
    "requests.resubmitDeadline":
      "Може да я промените и изпратите отново до {time}.",
    "requests.resubmitExpired":
      "Тази заявка вече не може да се променя — двата часа изтекоха.",
    "requests.resubmitOffline":
      "Няма връзка — нищо не е изпратено. Заявката е непроменена; опитайте отново, когато връзката се върне.",
    "requests.resubmitFailed": "Заявката не може да бъде изпратена отново.",
    "requests.stale": "Изтекла",
    "requests.staleSection": "Изтекли",
    "requests.staleHint":
      "Никой не е писал два часа, затова тези заявки вече не могат да се променят. Напишете съобщение, за да върнете някоя — офисът ги изчиства веднъж дневно.",
    "requests.delete": "Изтрий заявката",
    "requests.deleteTitle": "Да се изтрие ли заявката?",
    "requests.deleteConfirm":
      "Да се изтрие ли „{name}“? Тя изчезва от вашия списък и от таблото на офиса.",
    "requests.deleted": "Заявката е изтрита.",
    "requests.deleteFailed": "Заявката не може да бъде изтрита.",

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
    "requests.form.removeFile": "Премахни",
    "requests.form.fileTooBig": "„{name}“ е по-голям от {size} MB.",
    "requests.form.tooManyFiles": "Може да прикачите най-много {n} файла.",
    "requests.form.send": "Изпрати заявката",
    "requests.form.sending": "Изпращане…",
    "requests.form.sent": "Заявката е изпратена.",
    "requests.form.resend": "Изпрати отново",
    "requests.form.resending": "Изпращане отново…",
    "requests.form.sentAgain": "Заявката е изпратена отново към офиса.",
    "requests.form.keepFiles": "Вече прикачен",
    "requests.form.removeAttachment": "Премахни файла",
    "requests.form.leaveTitle": "Да се напусне ли формуляра?",
    "requests.form.leaveConfirm":
      "Написаното не е изпратено и ще бъде изгубено, ако излезете.",
    "requests.form.leave": "Излез без изпращане",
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

    // Банер за автоматична актуализация (виж renderUpdateBanner по-долу).
    "update.downloading": "Изтегля се актуализация {version}… {percent}%",
    "update.downloadingUnknown": "Изтегля се актуализация {version}…",
    "update.unknownVersion": "нова версия",
    "update.ready": "Актуализация {version} е готова за инсталиране",
    "update.readyHint":
      "Рестартирайте, за да я приложите сега, или тя ще се инсталира при затваряне на програмата.",
    "update.restartNow": "Рестартирай сега",
    "update.later": "По-късно",
    "update.restarting": "Рестартиране…",
    "update.restartFailed":
      "Рестартирането не успя — затворете и отворете програмата ръчно, за да се приложи актуализацията.",

    // Диалог за потвърждение (appConfirm по-долу) и въпросът за рестартиране.
    confirmTitle: "Потвърждение",
    confirmOk: "Потвърди",
    confirmCancel: "Отмени",
    "update.restartTitle": "Рестартиране за инсталиране на актуализацията",
    "update.restartConfirm":
      "Програмата се затваря и се отваря отново с версия {version}. Всичко незапазено се губи.",
    "update.restartConfirmDraft":
      "Заявката, която пишете, още не е изпратена. Рестартирането сега ще я загуби — изпратете я първо или откажете и рестартирайте по-късно.",
    "update.restartAnyway": "Рестартирай и загуби",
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
    "requests.conversation": "Konuşma",
    "requests.gone": "Bu talep artık yok.",
    "requests.pageUnavailable":
      "Bu bilgisayar talebin sayfasını açamıyor. Programı kapatıp yeniden açın.",
    "requests.withdrawn": "Talep geri çekildi.",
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

    "requests.resubmit": "Düzelt ve tekrar gönder",
    "requests.resubmitReason": "Ofis bu talebi reddetti: „{text}“",
    "requests.resubmitDeadline":
      "Bu talebi {time} saatine kadar değiştirip tekrar gönderebilirsiniz.",
    "requests.resubmitExpired":
      "Bu talep artık değiştirilemez — iki saat doldu.",
    "requests.resubmitOffline":
      "Bağlantı yok — hiçbir şey gönderilmedi. Talep değişmedi; bağlantı geri geldiğinde tekrar deneyin.",
    "requests.resubmitFailed": "Talep tekrar gönderilemedi.",
    "requests.stale": "Süresi doldu",
    "requests.staleSection": "Süresi dolanlar",
    "requests.staleHint":
      "İki saattir kimse yazmadı, bu yüzden bunlar artık değiştirilemez. Birini geri getirmek için mesaj yazın — ofis bunları günde bir kez temizler.",
    "requests.delete": "Talebi sil",
    "requests.deleteTitle": "Talep silinsin mi?",
    "requests.deleteConfirm":
      "„{name}“ silinsin mi? Listenizden ve ofisin panosundan kaybolur.",
    "requests.deleted": "Talep silindi.",
    "requests.deleteFailed": "Talep silinemedi.",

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
    "requests.form.removeFile": "Kaldır",
    "requests.form.fileTooBig": "„{name}“ {size} MB'dan büyük.",
    "requests.form.tooManyFiles": "En fazla {n} dosya ekleyebilirsiniz.",
    "requests.form.send": "Talebi gönder",
    "requests.form.sending": "Gönderiliyor…",
    "requests.form.sent": "Talep gönderildi.",
    "requests.form.resend": "Tekrar gönder",
    "requests.form.resending": "Tekrar gönderiliyor…",
    "requests.form.sentAgain": "Talep ofise tekrar gönderildi.",
    "requests.form.keepFiles": "Zaten ekli",
    "requests.form.removeAttachment": "Dosyayı kaldır",
    "requests.form.leaveTitle": "Formdan çıkılsın mı?",
    "requests.form.leaveConfirm":
      "Yazdıklarınız gönderilmedi; çıkarsanız kaybolur.",
    "requests.form.leave": "Göndermeden çık",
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

    // Auto-update banner (renderUpdateBanner below).
    "update.downloading": "Güncelleme {version} indiriliyor… {percent}%",
    "update.downloadingUnknown": "Güncelleme {version} indiriliyor…",
    "update.unknownVersion": "yeni bir sürüm",
    "update.ready": "{version} güncellemesi kurulmaya hazır",
    "update.readyHint":
      "Şimdi uygulamak için yeniden başlatın; aksi halde program kapatılırken kurulacaktır.",
    "update.restartNow": "Şimdi yeniden başlat",
    "update.later": "Daha sonra",
    "update.restarting": "Yeniden başlatılıyor…",
    "update.restartFailed":
      "Yeniden başlatılamadı — güncellemeyi uygulamak için programı elle kapatıp açın.",

    // Confirmation dialog (appConfirm below) and its restart question.
    confirmTitle: "Onaylayın",
    confirmOk: "Onayla",
    confirmCancel: "İptal",
    "update.restartTitle": "Güncellemeyi kurmak için yeniden başlat",
    "update.restartConfirm":
      "Program kapanıp {version} sürümüyle yeniden açılacak. Kaydedilmemiş her şey kaybolur.",
    "update.restartConfirmDraft":
      "Yazdığınız talep henüz gönderilmedi. Şimdi yeniden başlatmak onu kaybeder — önce talebi gönderin ya da iptal edip daha sonra yeniden başlatın.",
    "update.restartAnyway": "Yeniden başlat ve kaybet",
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
  if (typeof refreshUpdateBanner === "function") refreshUpdateBanner();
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

// ---------------------------------------------------------------------------
// Auto-update banner
//
// While electron-updater downloads a release (main process), a strip across the
// top of the window shows the live percentage with a progress line along its
// bottom edge. When the download has finished the strip turns green and carries
// the "Restart now" / "Later" buttons.
//
// The state is owned by the main process (SetupAutoUpdater in main.js) because a
// page change destroys this renderer: every page asks for the current state on
// load and then follows the broadcasts, so the banner is already on screen when
// the next page appears. The styles live in app.css (.update-banner).
// ---------------------------------------------------------------------------
let updateBannerNode = null;
let updateBannerState = null;
let updateBannerPhase = null;

function updateBannerAvailable() {
  return (
    typeof window !== "undefined" &&
    !!(window.bridge && typeof window.bridge.UpdateGetState === "function")
  );
}

// Whole percent downloaded so far, or null while the total size is unknown.
function updateBannerPercent(state) {
  const raw = state ? state.percent : null;
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

// The release name from the main process, with a readable stand-in so a missing
// version never leaves a literal "{version}" in the banner.
function updateBannerVersion(state) {
  const version = state && state.version ? String(state.version).trim() : "";
  return version || t("update.unknownVersion");
}

// Build the banner once. Later updates only rewrite its text and classes, so the
// entrance animation does not restart on every progress tick.
function ensureUpdateBanner() {
  if (updateBannerNode || !document.body) return;
  const box = el("div", null, {
    id: "UpdateBanner",
    class: "update-banner hidden",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });
  box.appendChild(
    el("span", "↓", { class: "update-banner-icon", "aria-hidden": "true" })
  );
  box.appendChild(el("span", "", { class: "update-banner-text" }));
  box.appendChild(el("div", null, { class: "update-banner-actions" }));
  const track = el("div", null, {
    class: "update-banner-track",
    "aria-hidden": "true",
  });
  track.appendChild(el("div", "", { class: "update-banner-fill" }));
  box.appendChild(track);
  document.body.appendChild(box);
  updateBannerNode = box;
}

// "Restart now" / "Later" - only in the finished state. Rebuilt when the phase
// changes (and on a language switch), not on every progress update.
function renderUpdateBannerActions(box, ready) {
  const actions = box.querySelector(".update-banner-actions");
  if (!actions) return;
  actions.replaceChildren();
  if (!ready) return;
  if (!window.bridge || typeof window.bridge.UpdateInstall !== "function") return;

  const restart = el("button", t("update.restartNow"), {
    type: "button",
    class: "update-btn-primary",
  });
  const later = el("button", t("update.later"), {
    type: "button",
    class: "update-btn-later",
  });

  restart.addEventListener("click", async () => {
    // A broker may be in the middle of writing a request: nothing restarts
    // until they have said so, and a draft makes the question explicit.
    const draft = hasUnsavedWork();
    const agreed = await appConfirm(
      fmt(draft ? t("update.restartConfirmDraft") : t("update.restartConfirm"), {
        version: updateBannerVersion(updateBannerState),
      }),
      {
        title: t("update.restartTitle"),
        confirmLabel: draft ? t("update.restartAnyway") : t("update.restartNow"),
        danger: draft,
      }
    );
    if (!agreed) return;

    restart.disabled = true;
    later.disabled = true;
    restart.textContent = t("update.restarting");
    try {
      const result = await window.bridge.UpdateInstall();
      if (result && result.ok === false) {
        throw new Error(result.error || "Restart refused");
      }
      // The main process quits and installs the update; nothing else to do here.
    } catch (err) {
      console.error("Could not restart for the update:", err);
      restart.disabled = false;
      later.disabled = false;
      restart.textContent = t("update.restartNow");
      toast(t("update.restartFailed"), "error");
    }
  });

  later.addEventListener("click", () => {
    // The banner goes away for this version and the update installs the next
    // time the app closes (autoInstallOnAppQuit in main.js). A newer release
    // asks again.
    Promise.resolve(window.bridge.UpdateDismiss()).catch((err) =>
      console.error("Could not dismiss the update banner:", err)
    );
  });

  actions.appendChild(restart);
  actions.appendChild(later);
}

function renderUpdateBanner() {
  const state = updateBannerState;
  const phase =
    state && state.phase === "ready"
      ? "ready"
      : state && state.phase === "downloading"
        ? "downloading"
        : "idle";
  const visible = phase !== "idle";

  ensureUpdateBanner();
  // The banner covers the top of the window, so the page header (and toasts) are
  // pushed below it while it is on screen - see app.css.
  if (document.documentElement && document.documentElement.classList) {
    document.documentElement.classList.toggle("update-banner-open", visible);
  }

  const box = updateBannerNode;
  if (!box) return;
  box.classList.toggle("hidden", !visible);
  if (!visible) {
    updateBannerPhase = null;
    return;
  }

  const phaseChanged = updateBannerPhase !== phase;
  updateBannerPhase = phase;
  const ready = phase === "ready";
  box.classList.toggle("ready", ready);
  box.classList.toggle("downloading", !ready);

  const percent = ready ? 100 : updateBannerPercent(state);
  const version = updateBannerVersion(state);

  const icon = box.querySelector(".update-banner-icon");
  if (icon) icon.textContent = ready ? "✔" : "↓";
  const text = box.querySelector(".update-banner-text");
  if (text) {
    text.textContent = ready
      ? fmt(t("update.ready"), { version })
      : percent === null
        ? fmt(t("update.downloadingUnknown"), { version })
        : fmt(t("update.downloading"), { version, percent });
  }
  box.title = ready ? t("update.readyHint") : "";

  // The progress line. A download whose total size is unknown sweeps instead of
  // standing at a percentage nobody measured.
  box.classList.toggle("indeterminate", !ready && percent === null);
  const fill = box.querySelector(".update-banner-fill");
  if (fill) fill.style.width = ready || percent === null ? "" : `${percent}%`;

  if (phaseChanged) renderUpdateBannerActions(box, ready);
}

function applyUpdateBannerState(state) {
  updateBannerState = state || null;
  renderUpdateBanner();
}

// Re-render after a language switch: the text and the button labels are
// translated (the progress itself does not change).
function refreshUpdateBanner() {
  if (!updateBannerNode) return;
  updateBannerPhase = null; // rebuild the buttons with the new labels
  renderUpdateBanner();
}

// The banner lives on every page, so this runs wherever common.js is loaded. A
// plain browser (no preload bridge) simply never shows it.
function initUpdateBanner() {
  if (!updateBannerAvailable()) return;
  window.bridge.OnUpdateState(applyUpdateBannerState);
  window.bridge
    .UpdateGetState()
    .then((state) => {
      // A broadcast may already have described a newer moment; it wins.
      if (!updateBannerState) applyUpdateBannerState(state);
    })
    .catch((err) => console.error("Failed to read the update state:", err));
}

// Auto-update banner (hidden unless a release is being downloaded / is ready).
initUpdateBanner();

// ---------------------------------------------------------------------------
// Themed confirmation dialog
//
// Replaces window.confirm() where the look matters - the update banner asks
// through it before it restarts the app. The buttons are real <button>s, so
// Enter/Space activate whichever has focus; Cancel is focused first, so a stray
// Enter can never install an update or throw work away.
// ---------------------------------------------------------------------------
let confirmDialogNode = null;
let confirmDialogResolve = null;
let confirmDialogKeydown = null;
let confirmDialogPreviousFocus = null;

function closeConfirmDialog(result) {
  if (!confirmDialogResolve) return;
  const resolve = confirmDialogResolve;
  const node = confirmDialogNode;
  const keydown = confirmDialogKeydown;
  const previousFocus = confirmDialogPreviousFocus;
  confirmDialogNode = null;
  confirmDialogResolve = null;
  confirmDialogKeydown = null;
  confirmDialogPreviousFocus = null;
  document.removeEventListener("keydown", keydown, true);
  if (node && node.parentNode) node.parentNode.removeChild(node);
  if (previousFocus && typeof previousFocus.focus === "function") {
    try {
      previousFocus.focus();
    } catch (err) {
      // The control may have been re-rendered away in the meantime.
    }
  }
  resolve(result);
}

function appConfirm(message, options) {
  const opts = options || {};
  // One question at a time: a newer one replaces the open one, and the older
  // promise resolves false, so the action it guarded never runs.
  if (confirmDialogResolve) closeConfirmDialog(false);
  // Without a DOM (unit tests, a plain-browser preview) there is nothing to
  // click, so the answer is "no" - never run a destructive action by default.
  if (typeof document === "undefined" || !document.body) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const backdrop = el("div", null, { class: "confirm-backdrop" });
    const dialog = el("div", null, {
      class: "confirm-dialog",
      role: "alertdialog",
      "aria-modal": "true",
      "aria-labelledby": "ConfirmDialogTitle",
      "aria-describedby": "ConfirmDialogMessage",
    });

    const header = el("div", null, { class: "confirm-header" });
    header.appendChild(
      el("span", opts.danger ? "⚠" : "?", {
        class: opts.danger ? "confirm-icon danger" : "confirm-icon",
        "aria-hidden": "true",
      })
    );
    header.appendChild(
      el("h2", opts.title || t("confirmTitle"), {
        class: "confirm-title",
        id: "ConfirmDialogTitle",
      })
    );
    dialog.appendChild(header);
    dialog.appendChild(
      el("p", message, {
        class: "confirm-message",
        id: "ConfirmDialogMessage",
      })
    );

    const actions = el("div", null, { class: "confirm-actions" });
    const cancelButton = el("button", opts.cancelLabel || t("confirmCancel"), {
      class: "secondary",
      type: "button",
    });
    const confirmButton = el("button", opts.confirmLabel || t("confirmOk"), {
      class: opts.danger ? "danger" : "",
      type: "button",
    });
    cancelButton.addEventListener("click", () => closeConfirmDialog(false));
    confirmButton.addEventListener("click", () => closeConfirmDialog(true));
    actions.appendChild(cancelButton);
    actions.appendChild(confirmButton);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);

    // Capture phase: an open dashboard modal closes on Escape in its own
    // document-level listener, which must not also fire behind the question.
    const keydown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeConfirmDialog(false);
    };
    document.addEventListener("keydown", keydown, true);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closeConfirmDialog(false);
    });

    confirmDialogNode = backdrop;
    confirmDialogResolve = resolve;
    confirmDialogKeydown = keydown;
    confirmDialogPreviousFocus = document.activeElement || null;
    document.body.appendChild(backdrop);
    cancelButton.focus();
  });
}

// ---------------------------------------------------------------------------
// Unsaved work
//
// A page that can hold work the broker has not saved yet (the request form)
// registers a check here. The update banner asks before it restarts the app, so
// a broker halfway through a request can never lose it to an update.
// ---------------------------------------------------------------------------
const unsavedWorkChecks = new Set();

// Registers one check and returns the function that removes it again.
function registerUnsavedWork(check) {
  unsavedWorkChecks.add(check);
  return () => unsavedWorkChecks.delete(check);
}

function hasUnsavedWork() {
  for (const check of unsavedWorkChecks) {
    try {
      if (check()) return true;
    } catch (err) {
      console.error("Could not check for unsaved work:", err);
    }
  }
  return false;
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

