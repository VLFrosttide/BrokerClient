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
    "login.register": "No account yet? Register",
    "err.pendingApproval":
      "This account is waiting for approval. You can sign in once the office has approved it.",
    "err.usernameTaken":
      "This username is already taken. If you registered it a moment ago, wait for the approval and sign in.",
    "err.registrationRateLimit":
      "Too many registrations from this computer. Try again later.",
    "err.deletedAccount": "This account has been deleted.",
    "err.usernameShape": "The username must be one word of at most 45 characters.",
    "err.brokerNameTooLong": "The broker name is too long.",

    "register.title": "Broker registration",
    "register.confirm": "Password again",
    "register.email": "Email",
    "register.emailHint": "The office uses this address to reach you about the account.",
    "register.broker": "Broker you work for",
    "register.brokerHint":
      "Type the name exactly as the office has it. The office confirms it when approving the account — a name that does not match delays the approval.",
    "register.showPrices": "Show prices",
    "register.showPricesHint":
      "Ticked, you see the tariff prices — in history, in the price list and in the bills. Unticked, you see no prices at all, and no bills or balance either.",
    "register.subBroker": "I work as a sub-broker",
    "register.subBrokerHint":
      "Tick only if you work under another broker. The office links the account to your main broker and sets the price list you work with.",
    "register.submit": "Send for approval",
    "register.sending": "Sending…",
    "register.waiting": "Waiting for the server… {seconds} s",
    "register.successTitle": "Registration submitted",
    "register.success":
      "The account becomes usable once the office approves it. You sign in with the same username and password.",
    "register.backToLogin": "Back to login",
    "register.failed": "The registration could not be sent.",
    "register.networkFailed":
      "The server could not be reached. Check the connection and send it again.",
    "register.usernameRequired": "Enter a username.",
    "register.usernameInvalid":
      "The username must be one word of at most {max} characters.",
    "register.passwordRequired": "Enter a password.",
    "register.passwordTooShort": "The password must be at least {n} characters.",
    "register.passwordMismatch": "The two passwords are not the same.",
    "register.emailRequired": "Enter an email address.",
    "register.emailInvalid": "Enter a valid email address.",
    "register.brokerRequired": "Enter the broker you work for.",
    "register.brokerTooLong": "The broker name must be {max} characters or fewer.",

    // The tabs (renderer/appShell.js).
    "nav.requests": "Requests",
    "nav.history": "History",
    "nav.bills": "Bills",
    "nav.prices": "Set Prices",
    "nav.notifications": "Notifications",
    "notifications.title": "Office notifications",
    "notifications.unread": "{n} unread",
    "notifications.unreadHint": "{n} unread notifications",
    "notifications.unreadOnly": "Unread only",
    "notifications.markRead": "Mark as read",
    "notifications.markAllRead": "Mark all as read",
    "notifications.read": "Read",
    "notifications.important": "Important",
    "notifications.from": "from {name}",
    "notifications.expires": "valid until {date}",
    "notifications.emptyTitle": "No notifications",
    "notifications.emptyHint":
      "Messages the office sends to your account appear here.",
    "notifications.allRead": "You have read everything.",
    "notifications.newOne": "New notification from the office",
    "notifications.noTitle": "(no title)",
    "notifications.delete": "Delete",
    "notifications.deleteTitle": "Delete the notification",
    "notifications.deleteConfirm":
      "Delete “{name}”? It leaves your list and cannot be brought back.",
    "notifications.deleted": "Notification deleted.",
    "notifications.deleteFailed": "The notification could not be deleted.",

    // The History tab (renderer/HistoryPage).
    "history.title": "History",
    "history.singleDay": "Day",
    "history.dateFrom": "From",
    "history.dateTo": "To",
    "history.policyNumber": "Policy number",
    "history.blancNumber": "Blanc number",
    "history.carNumber": "Car number",
    "history.payment": "Payment",
    "history.any": "Any",
    "history.annulledOnly": "Annulled only",
    "history.search": "Search",
    "history.clear": "Clear",
    "history.export": "Excel export",
    "history.exporting": "Exporting…",
    "history.exportHint": "Save the table as an Excel workbook.",
    "history.exportSheetName": "History",
    "history.exportSaved": "Saved “{name}”.",
    "history.exportEmpty": "There is nothing to export.",
    "history.exportFailed": "The file could not be saved.",
    "history.exportUnavailable": "Excel export is not available in this build.",
    "history.invalidDate": "Enter a date as YYYY-MM-DD.",
    "history.rangeReversed": "“From” must not be later than “To”.",
    "history.columns.date": "Date",
    "history.columns.policy": "Policy",
    "history.columns.blanc": "Blanc",
    "history.columns.car": "Car",
    "history.columns.source": "Request",
    "history.columns.price": "Price",
    "history.columns.payment": "Payment",
    "history.columns.status": "Status",
    "history.source.client": "Client",
    "history.source.email": "Email",
    "history.payment.Cash": "Cash",
    "history.payment.Card": "Card",
    "history.payment.Broker": "Broker",
    "history.payment.other": "Other",
    "history.statusAnnulled": "Annulled",
    "history.statusLive": "Active",
    "history.columns.annul": "Annul",
    "history.statusAnnulPending": "Annulment pending",
    "history.annulButton": "Request annulment",
    "history.annulTitle": "Request annulment",
    "history.annulPolicy": "Policy {policy} · blanc {blanc} · car {car}",
    "history.annulReason": "Reason for the annulment",
    "history.annulPhotos": "Photos (optional)",
    "history.annulAddPhotos": "Add photos",
    "history.annulRemovePhoto": "Remove the photo",
    "history.annulReasonPlaceholder":
      "Tell the office why this policy is being annulled…",
    "history.annulSend": "Send request",
    "history.annulSent": "Annulment request sent to the office.",
    "history.annulAlready":
      "An annulment request is already waiting for this policy.",
    "history.annulFailed": "The annulment request could not be sent.",
    "history.annulPendingHint":
      "The office is deciding this annulment. Nothing has been refunded yet.",
    // Card payments on a policy row (HistoryPage -> promptCardPayment).
    "history.columns.actions": "Actions",
    "history.payButton": "Take payment",
    "history.payTitle": "Card payment",
    "history.payHint": "How will the customer pay?",
    "history.payWalkIn": "Pay on this computer",
    "history.payWalkInHint":
      "Stripe Checkout opens in the browser on this PC. The customer enters their card details there.",
    "history.payRemote": "Send a payment link",
    "history.payRemoteHint":
      "You send the link to the customer and they pay from their own phone or computer.",
    "history.payOpening": "Opening Stripe Checkout…",
    "history.payCreating": "Creating the payment link…",
    "history.payLinkTitle": "Payment link",
    "history.payLinkHint":
      "Send this link to your customer. They pay on Stripe's secure page.",
    "history.payLinkExpires": "Valid until {time}",
    "history.payLinkExpired": "This link has expired. Create a new one.",
    "history.payLinkPaid": "Paid — the money is on your account.",
    "history.payLinkCancelled": "This link was cancelled.",
    "history.payLinkFailed": "The payment failed. Create a new link.",
    "history.payLinkWaiting": "Waiting for payment…",
    "history.payLinkCopy": "Copy link",
    "history.payLinkClickHint": "Click to copy",
    "history.payLinkCopied": "Link copied.",
    "history.payLinkCopyFailed": "The link could not be copied.",
    "history.payLinkOpen": "Open",
    "history.payLinkNew": "New link",
    "history.payLinkCancel": "Cancel link",
    "history.payLinkCancelledToast": "The payment link was cancelled.",
    "history.payAmount": "Customer pays {amount}",
    "history.payFailed": "The card payment could not be started.",
    "history.payOpened":
      "Stripe Checkout is open in your browser. The customer can enter the card details there.",
    "history.payClose": "Close",
    // Card pre-payment on an insurance request (RequestPage -> requestPayment.js).
    "requests.payment.help":
      "The customer can pay by card before the office creates the policy. The money is credited to your account; the policy price is charged from your balance when the policy is saved.",
    "requests.payment.paidHint":
      "The money is on your account. The office can issue the policy now; its price is charged from your balance as usual.",
    "requests.payment.createdHint":
      "The customer paid by card and the policy has been created.",
    "requests.payment.abandoned":
      "Payment cancelled — the request was not sent.",
    "requests.payment.abandonFailed":
      "The request could not be removed. Close the window and try again.",
    "requests.payment.openHint":
      "The payment is not confirmed yet. The link stays open until it is paid or expires.",
    "requests.payment.forRequest": "Request: {subject}",
    "requests.payment.dialogHint":
      "The payment is for this request, before any policy exists.",
    "requests.payment.badgePaid": "Paid by card",
    "requests.payment.badgeOpen": "Card payment pending",
    "requests.payment.badgeFailed": "Card payment failed",
    "requests.payment.badgeExpired": "Card payment expired",
    "requests.payment.badgeCancelled": "Card payment cancelled",
    "requests.payment.badgeRefunded": "Refunded",
    "requests.refund.button": "Request refund",
    "requests.refund.title": "Request a full refund",
    "requests.refund.hint":
      "The customer paid {amount} by card. The office decides the fault and the refund. The unreturned Stripe fee is the only fee before a policy exists; an issued policy also follows the annulment fee rules.",
    "requests.refund.reason": "Reason for the refund",
    "requests.refund.placeholder": "Tell the office why this payment should be refunded...",
    "requests.refund.send": "Send refund request",
    "requests.refund.cancel": "Cancel",
    "requests.refund.required": "Please write a reason for the refund.",
    "requests.refund.sent": "Refund request sent to the office.",
    "requests.refund.failed": "The refund request could not be sent.",
    "requests.refund.statusPending": "Refund request pending office approval",
    "requests.refund.statusProcessing": "Refund approved - Stripe is processing it",
    "requests.refund.statusRejected": "The office declined the last refund request",
    "requests.refund.statusFailed": "The Stripe refund failed",
    "requests.refund.statusRefunded": "Payment refunded in full",
    "requests.refund.retryHint": "You can send a new refund request with a reason.",
    "requests.refund.fault": "Who is at fault? (the office decides)",
    "requests.refund.fault.broker": "Broker fault - broker pays all fees",
    "requests.refund.fault.worker": "Employee fault - employee salary pays all fees",
    "requests.refund.fault.client": "Client fault - client gets a partial refund and pays all fees",
    "requests.refund.fault.none": "No fault - no fee",
    "requests.refund.fault.brokerHint":
      "The client gets the full amount back. The unreturned Stripe fee and, if a policy was issued, the annulment fee are charged to the broker.",
    "requests.refund.fault.workerHint":
      "Only for an issued policy: the client gets the full amount back. The unreturned Stripe fee and the annulment fee are docked from the employee's salary.",
    "requests.refund.fault.clientHint":
      "The client gets a partial refund, reduced by the unreturned Stripe fee and, if a policy was issued, the annulment fee.",
    "requests.refund.fault.noneHint":
      "The client gets the full amount back, no annulment fee is charged, and the office absorbs the unreturned Stripe fee.",
    "history.totalsCount": "Policies:",
    "history.totalsSum": "Total:",
    "history.totalsOtherCurrency":
      "{n} in another currency are not included in the total.",
    "history.limitReached":
      "Showing the newest {n} — narrow the dates to see the rest.",
    "history.empty": "No policies match this search.",
    "history.openRequestHint": "Open the stored request",
    "history.openEmailHint": "Open this policy's files",
    "history.archivedHint": "The request is in permanent storage",
    "history.archivedTitle": "Request in permanent storage",
    "history.archivedBody":
      "The request for policy {policy} (blanc {blanc}) has been moved to permanent storage. Its files can no longer be reviewed or printed here. Contact the office if you need a copy.",
    "history.archivedDismiss": "Dismiss",
    "history.noStoredRequest": "This policy has no stored client request.",
    "history.pageUnavailable":
      "This computer cannot open the request's page. Close and open the program again.",
    "history.emptyHint": "Widen the dates or clear a filter.",
    "history.author": "Requested by",
    "history.authorPlaceholder": "Account that sent the request…",
    "history.authorNoResults": "No policies were requested by “{name}”.",
    "history.authorUnavailable":
      "This server cannot filter by the account that requested a policy yet.",

    // The Bills tab (renderer/BillsPage): the periods the office closed and what
    // they were settled with.
    "bills.title": "Bills",
    "bills.outstanding": "Outstanding:",
    "bills.outstandingCount": "{n} unpaid",
    "bills.balance": "Balance:",
    "bills.period": "Period ends:",
    "bills.periodHint": "bills cover two weeks each",
    "bills.columns.period": "Period",
    "bills.columns.policies": "Policies",
    "bills.columns.charges": "Charges",
    "bills.columns.refund": "Refund",
    "bills.columns.amount": "To pay",
    "bills.columns.status": "Status",
    "bills.status.open": "Unpaid",
    "bills.status.paid": "Paid",
    "bills.paidAt": "paid {date}",
    "bills.annulled": "{n} annulled",
    "bills.carriedOver": "carried over {amount}",
    "bills.adjusted": "adjusted, was {amount}",
    "bills.empty": "No bills yet.",
    "bills.emptyHint":
      "The bill of a period appears here once the office closes it.",
    "bills.loading": "Loading the bills…",
    "bills.error": "The bills could not be loaded.",
    "bills.hidden":
      "Prices are hidden for this account, so there are no bills to show.",
    "bills.notEnabled": "Billing is not switched on yet.",

    // The Set Prices tab (renderer/PricesPage): the broker's own card price per
    // vehicle type x duration, and the credit it leaves him.
    "prices.title": "Set Prices",
    "prices.subtitle":
      "Set what your customer pays by card for each type of insurance. The price must be more than the insurance price + the Stripe fee - the rest stays on your account as credit.",
    "prices.columns.type": "Vehicle type",
    "prices.insurancePrice": "Insurance price: {amount}",
    "prices.leftover": "Credit: {amount}",
    "prices.minimum": "At least {amount}",
    "prices.days": "{n} days",
    "prices.noInsurancePrice": "No insurance price set",
    "prices.save": "Save",
    "prices.saving": "Saving…",
    "prices.saved": "Prices saved.",
    "prices.saveFailed": "The prices could not be saved.",
    "prices.invalidPrice": "Invalid price",
    "prices.fixErrors": "Fix the marked prices first.",
    "prices.loading": "Loading the prices…",
    "prices.error": "The prices could not be loaded.",
    "prices.hidden":
      "Prices are hidden for this account, so there are no prices to set.",

    "requests.title": "Requests",
    "requests.new": "New request",
    "requests.scan": "Scan",
    "requests.scanning": "Scanning…",
    "requests.scanReading": "Reading the document…",
    "requests.scanFailed": "The scan failed: {reason}",
    "requests.tabs.ongoing": "Ongoing requests",
    "requests.tabs.finished": "Finished requests",
    "requests.searchPlaceholder": "Search requests…",
    "requests.searchClear": "Clear the search",
    "requests.searchNoResults": "Nothing matches “{q}”.",
    "requests.byAuthor": "by {name}",
    "requests.empty": "You have not sent any requests yet.",
    "requests.pendingSection": "Awaiting approval",
    "requests.decidedSection": "Answered",
    "requests.conversation": "Conversation",
    "requests.gone": "This request no longer exists.",
    "requests.pageUnavailable":
      "This computer cannot open the request's page. Close and open the program again.",
    "requests.withdrawn": "Request withdrawn.",
    "requests.copyPaymentLink": "Copy payment link",
    "requests.copyPaymentLinkHint": "Copies the open card payment link again",
    "requests.status.pending": "Awaiting approval",
    "requests.status.approved": "Approved",
    "requests.status.rejected": "Rejected",
    "requests.status.cancelled": "Cancelled",
    // The broker's real stage: payment first, then the office creates the policy.
    "requests.progress.awaitingPayment": "Awaiting payment",
    "requests.progress.paidPendingCreation": "Paid — pending creation",
    "requests.progress.pendingCreation": "Pending creation",
    "requests.progress.refunded": "Refunded",
    "requests.progress.created": "Created",
    "requests.progress.expired": "Expired",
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
    "requests.deleteOfficeBusy":
      "The office is working on this request. It can be deleted as soon as they finish.",
    "requests.deleteFailed": "The request could not be deleted.",
    "requests.finished": "Finished",
    "requests.finishedEmpty": "No finished requests right now.",
    "requests.finishedHint":
      "Finished requests stay here for 24 hours. After that they can still be opened from History.",
    "requests.finishedAt": "Finished {time}",
    "requests.finish": "Move to finished",
    "requests.finishTitle": "Move this request to finished?",
    "requests.finishConfirm":
      "Move “{name}” to finished? It leaves the ongoing list and can be opened again from History.",
    "requests.finishedToast": "Request moved to finished.",
    "requests.finishFailed": "The request could not be moved to finished.",
    "requests.archivedTitle": "Request no longer available",
    "requests.archivedBody":
      "The files of this request were moved to permanent storage and can no longer be opened or printed here. Contact the office if you need a copy.",
    "requests.archivedBack": "Back to History",
    "requests.officeWorking": "The office is working on it",
    "requests.officeWorkingHint":
      "An employee is filling in this request right now. It can be changed once they finish.",
    "requests.editPending":
      "The office has not started on this request, so it can still be changed. Saving sends the new details back to them.",
    "requests.editSaved": "Request saved.",
    "requests.editingElsewhere":
      "This request is being changed on another computer right now.",
    "requests.editLost":
      "The office started working on this request, so it can no longer be changed.",
    "requests.editExpired": "This request has already been handled.",

    "requests.fields.title": "Policy details",
    "requests.fields.hint": "Fill in what you know — the office completes the rest.",
    "requests.fields.infoTitle": "Client and vehicle",
    "requests.groups.client": "Client info",
    "requests.groups.car": "Car info",
    "requests.groups.insurance": "Insurance info",
    "requests.fields.country": "Country",
    "requests.fields.clientName": "Client name",
    "requests.fields.address": "Address",
    "requests.fields.chassisNumber": "VIN (chassis number)",
    "requests.fields.carBrand": "Car brand",
    "requests.fields.carModel": "Car model",
    "requests.fields.color": "Color",
    "requests.fields.message": "Message",
    "requests.fields.carNumber": "Car number",
    "requests.fields.policyNumber": "Policy number",
    "requests.fields.blancNumber": "Blanc number",
    "requests.fields.duration": "Duration",
    "requests.fields.vehicleType": "Vehicle type",
    "requests.fields.startDate": "Start date",
    "requests.fields.currency": "Currency",
    "requests.fields.notProvided": "not provided",
    // The vehicle facts the Bulins form asks for. The labels mirror the portal's
    // own so an employee reads the same words on both screens.
    "requests.fields.engineNumber": "Engine number",
    "requests.fields.carBrandOther": "Other car brand",
    "requests.fields.carModelOther": "Other car model",
    "requests.fields.vehicleTypeVolume": "Vehicle type by volume / weight / seats",
    "requests.fields.engineCapacity": "Engine capacity",
    "requests.fields.coupe": "Body type (coupe)",
    "requests.fields.vehicleKind": "Vehicle kind",
    "requests.fields.seats": "Number of seats",
    "requests.fields.doors": "Number of doors",
    "requests.fields.alarm": "Alarm",
    // The labels of the fixed dropdown options. The values stay the office's
    // own wording; only what the broker reads changes with the language.
    "requests.options.duration.days15": "15 days",
    "requests.options.duration.month1": "1 month",
    "requests.options.duration.months3": "3 months",
    "requests.options.vehicleType.automobile": "Car",
    "requests.options.vehicleType.motor": "Motorcycle",
    "requests.options.vehicleType.bus": "Bus",
    "requests.options.vehicleType.trailer": "Trailer",
    "requests.options.alarm.yes": "Yes",
    "requests.options.alarm.no": "No",
    "requests.options.otherMake": "Other ...",
    "requests.options.otherModel": "Other ...",
    "requests.options.volumeType.carsUpTo1200": "Cars up to 1200 cc",
    "requests.options.volumeType.cars1201to1300": "Cars 1201–1300 cc",
    "requests.options.volumeType.cars1301to1400": "Cars 1301–1400 cc",
    "requests.options.volumeType.cars1401to1500": "Cars 1401–1500 cc",
    "requests.options.volumeType.cars1501to1600": "Cars 1501–1600 cc",
    "requests.options.volumeType.cars1601to1800": "Cars 1601–1800 cc",
    "requests.options.volumeType.cars1801to2000": "Cars 1801–2000 cc",
    "requests.options.volumeType.cars2001to2500": "Cars 2001–2500 cc",
    "requests.options.volumeType.carsOver2501": "Cars over 2501 cc",
    "requests.options.volumeType.motorcyclesUpTo350": "Motorcycles, mopeds up to 350 cc",
    "requests.options.volumeType.motorcyclesOver350": "Motorcycles over 350 cc",
    "requests.options.volumeType.trucksUpTo1_5": "Trucks with payload up to 1.5 t",
    "requests.options.volumeType.trucks1_5To2_5": "Trucks with payload 1.5–2.5 t",
    "requests.options.volumeType.trucks2_5To3_5": "Trucks with payload 2.5–3.5 t",
    "requests.options.volumeType.trucks3_5To5": "Trucks with payload 3.5–5 t",
    "requests.options.volumeType.trucks5To10": "Trucks with payload 5–10 t",
    "requests.options.volumeType.trucks10To20": "Trucks with payload 10–20 t",
    "requests.options.volumeType.trucksOver20": "Trucks with payload over 20 t",
    "requests.options.volumeType.tractorUnits": "Tractor units without coupling devices",
    "requests.options.volumeType.trailers": "Trailers",
    "requests.options.volumeType.carsOver7BusesUpTo20":
      "Cars over 7 seats and buses up to 20 seats",
    "requests.options.volumeType.buses20To40": "Buses over 20 up to 40 seats",
    "requests.options.volumeType.busesOver40": "Buses over 40 seats",
    "requests.options.volumeType.trolleybusesTrams": "Trolleybuses, trams",
    "requests.options.volumeType.constructionMachinery": "Construction machinery",
    "requests.options.coupe.none": "- none -",
    "requests.options.coupe.van": "Van",
    "requests.options.coupe.convertible": "Convertible",
    "requests.options.coupe.hearse": "Hearse",
    "requests.options.coupe.estate": "Estate",
    "requests.options.coupe.coupe": "Coupé",
    "requests.options.coupe.limousine": "Limousine",
    "requests.options.coupe.ambulance": "Ambulance",
    "requests.options.coupe.minivan": "Minivan",
    "requests.options.coupe.pickup": "Pickup",
    "requests.options.coupe.sedan": "Sedan",
    "requests.options.coupe.hatchback": "Hatchback",
    "requests.options.vehicleKind.carUpTo120": "Car up to 120 kW",
    "requests.options.vehicleKind.carOver120": "Car over 120 kW",
    "requests.options.vehicleKind.minibusesUpTo3_5":
      "Minibuses and light trucks up to 3.5 t",
    "requests.options.vehicleKind.mopedsMotorcyclesAtv":
      "Mopeds, motorcycles, ATVs",
    "requests.options.vehicleKind.luggageCampingTrailers":
      "Luggage and camping trailers",
    "requests.options.vehicleKind.trucks3_5To20": "Trucks 3.5–20 t",
    "requests.options.vehicleKind.trucksOver20": "Trucks over 20 t",
    "requests.options.vehicleKind.tractorUnit":
      "Tractor unit without coupling devices",
    "requests.options.vehicleKind.truckTrailersUpTo10": "Truck trailers up to 10 t",
    "requests.options.vehicleKind.truckTrailersOver10": "Truck trailers over 10 t",
    "requests.options.vehicleKind.busesUpTo20": "Buses up to 20 seats",
    "requests.options.vehicleKind.buses20To40": "Buses 20–40 seats",
    "requests.options.vehicleKind.busesOver40": "Buses over 40 seats",
    "requests.options.vehicleKind.trolleybuses": "Trolleybuses",
    "requests.options.vehicleKind.internalTransport": "Internal factory transport",
    "requests.options.vehicleKind.constructionAgriculture":
      "Construction and agricultural machinery",
    // The two request modes.
    "requests.mode.title": "Request mode",
    "requests.mode.express": "Express request",
    "requests.mode.expressHint": "faster processing",
    "requests.mode.expressShort": "Express",
    "requests.mode.standard": "Standard request",
    "requests.mode.standardHint": "slower processing",
    "requests.mode.standardShort": "Standard",
    "requests.mode.hint":
      "Express asks for the vehicle details the office needs, so the request is processed first. Standard asks only for the policy details and the files, and takes longer.",
    "requests.mode.switchedExpress": "New requests will be sent as Express.",
    "requests.mode.switchedStandard": "New requests will be sent as Standard.",
    "requests.subjectTemplate":
      "Duration: {duration}, Starting Date: {startDate}, Blanc Number: {blancNumber}",

    "requests.form.subjectPreview": "Subject: {subject}",
    "requests.form.messagePlaceholder": "Write a message for the office…",
    "requests.form.required": "Fill in “{field}”.",
    "requests.form.requiredHint":
      "Fields marked * are required. The rest are optional — the more you fill in, the faster the office handles the request.",
    "requests.form.optionalMark": "optional",
    "requests.form.countryPlaceholder": "Choose or type a country…",
    "requests.form.countryNoMatch": "No country matches.",
    "requests.form.countryToggle": "Show countries",
    "requests.form.chooseMakeFirst": "Choose a make first.",
    "requests.form.carBrandPlaceholder": "Choose or type a make…",
    "requests.form.carBrandNoMatch": "No make matches.",
    "requests.form.carBrandToggle": "Show makes",
    "requests.form.carModelPlaceholder": "Choose a make first…",
    "requests.form.carModelNoMatch": "No model matches.",
    "requests.form.carModelToggle": "Show models",
    "requests.form.colourPlaceholder": "Choose or type a colour…",
    "requests.form.colourNoMatch": "No colour matches.",
    "requests.form.colourToggle": "Show colours",
    "requests.form.otherPlaceholder": "Type the exact name…",
    "requests.form.positiveNumber":
      "“{field}” must be a positive whole number.",
    "requests.form.blancInvalid":
      "The Blanc number must be a positive whole number.",
    "requests.form.filesRequired": "Attach at least one file.",
    "requests.form.files": "Files",
    "requests.form.dropTitle": "Drop files here",
    "requests.form.dropHint":
      "or click to choose — PDF or pictures, at least {n}, up to {max}, {size} MB each",
    "requests.form.filesNote": "The office requires a car registration certificate.",
    "requests.form.fileUnsupported":
      "Only PDF files and pictures can be attached: {files}",
    "requests.form.save": "Save changes",
    "requests.form.saving": "Saving…",
    "requests.form.removeFile": "Remove",
    "requests.form.fileTooBig": "“{name}” is larger than {size} MB.",
    "requests.form.tooManyFiles": "You can attach at most {n} files.",
    "requests.form.send": "Send request",
    "requests.form.sending": "Sending…",
    "requests.form.sendPay": "Send & take payment",
    "requests.form.payHint":
      "To take the customer's card payment now, choose “Send & take payment”.",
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
    // A scan read from Desktop\Scans (src/scans.js): its form is ready to fill.
    "requests.form.scanTitle": "A scan is ready",
    "requests.form.scanConfirm":
      "A scan was read and its request form is ready. What is on screen now has not been sent; filling a new request from the scan throws it away.",
    "requests.form.scanYes": "Fill a new request from the scan",
    "requests.form.scanFilled": "From the scan “{name}”.",
    "requests.form.scanCheck": "Check these: {fields}",

    "requests.documents": "Documents",
    "requests.noDocuments": "No documents yet.",
    "requests.emailPolicyNote":
      "This policy was ordered by email. Its details and files are shown below.",
    "requests.emailPolicyGone": "This policy no longer exists.",
    "requests.print": "Print",
    "requests.printing": "Printing…",
    "requests.printed": "Sent to the printer",
    "requests.printFailed": "Print failed: {reason}",
    "requests.zoomRequired":
      "Set the print zoom in the window that opened — the document prints when you save",
    "requests.zoomRequiredShort": "Set the zoom",
    "requests.zoomCancelled": "Not printed — the print zoom was not set",
    "requests.noPrinter":
      "No printer is available on this computer. Choose a printer in Settings and try again.",
    "requests.printNoAnswer":
      "The printer did not answer. Check that it is switched on and connected, then try again.",
    "requests.printUnreadable": "This file cannot be printed: {reason}",
    "requests.save": "Save",
    "requests.saving": "Saving…",
    "requests.saved": "Saved",
    "requests.savedTo": "Saved to {path}",
    "requests.saveFailed": "Save failed: {reason}",
    "requests.saveUnavailable": "Saving is not available in this build",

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

    // The Settings tab (renderer/SettingsPage): the print zoom of this machine,
    // and the diagnostics file (src/printZoom.js, src/diagnostics.js).
    "nav.settings": "Settings",
    "settings.title": "Settings",
    "settings.notAvailable": "The settings are not available in this build.",
    "settings.loadFailed": "The settings could not be read: {reason}",
    "settings.requestsTitle": "Requests",
    "settings.requestsHint":
      "How this computer handles the files of the requests the office approves.",
    "settings.autoPrint": "Print approved files automatically",
    // Account password (SettingsPage): change it here, or ask the office to.
    "settings.accountTitle": "Account password",
    "settings.accountHint":
      "Change your own password, or ask the office to change it for you when you do not have the current one.",
    "settings.changePasswordTitle": "Change password",
    "settings.currentPassword": "Current password",
    "settings.newPassword": "New password",
    "settings.confirmPassword": "Confirm password",
    "settings.changePasswordSubmit": "Change password",
    "settings.passwordRequired": "Enter a password.",
    "settings.passwordTooShort": "The password must be at least {n} characters.",
    "settings.passwordMismatch": "The two passwords are not the same.",
    "settings.passwordChanged": "Password changed.",
    "settings.passwordRequestTitle": "Ask the office to change it",
    "settings.passwordRequestHint":
      "Send a request to the office with the new password. It becomes active once the office approves it.",
    "settings.passwordRequestSubmit": "Send request",
    "settings.passwordRequested":
      "Password change requested. The office must approve it.",
    "settings.passwordRequestStatus": "Password request",
    "settings.passwordRequestPending": "Waiting for the office to approve it",
    "settings.passwordRequestRejected": "Rejected by the office",
    "settings.accountLoadFailed": "Could not read the account: {reason}",
    "settings.autoPrintHint":
      "New documents are printed as soon as a request is approved.",
    "settings.autoPrintOn": "Approved files will be printed automatically.",
    "settings.autoPrintOff": "Approved files will not be printed automatically.",
    "settings.printTitle": "Printing",
    "settings.printHint":
      "Which printer this computer uses, and the zoom it uses for the documents whose series you have calibrated.",
    "settings.printer": "Printer",
    "settings.printerUnknown": "No printer found",
    "settings.printerDefault": "System default",
    "settings.printerDefaultNamed": "System default ({printer})",
    "settings.printerChosenHint": "Documents print on {printer}.",
    "settings.printerDefaultHint":
      "Documents print on the Windows default printer ({printer}).",
    "settings.printerMissing":
      "The saved printer \"{printer}\" is not installed; the default printer is used instead.",
    "settings.printerSetDone": "Documents will print on {printer}.",
    "settings.printerSetDefaultDone":
      "Documents will print on the Windows default printer.",
    "settings.printerSetFailed": "The printer could not be changed: {reason}",
    "settings.printerStoreProblem": "The saved printer could not be read: {reason}",
    "settings.paper": "{width} × {height} mm paper",
    "settings.paperLabel": "Paper",
    "settings.scanTitle": "Scanner",
    "settings.scanHint":
      "The Scan button on the Requests board takes its page from this scanner. Automatic uses the first flatbed scanner Windows reports.",
    "settings.scanner": "Scanner",
    "settings.scannerDefault": "Automatic (the first flatbed scanner)",
    "settings.scannerNone": "No scanner was found on this computer",
    "settings.scannerChosenHint": "The Scan button scans on {scanner}.",
    "settings.scannerMissing":
      "The chosen scanner {scanner} is not connected; the first flatbed scanner is used instead.",
    "settings.scannerSetDone": "The Scan button will scan on {scanner}.",
    "settings.scannerSetDefaultDone": "The Scan button will use the first flatbed scanner.",
    "settings.scannerSetFailed": "The scanner could not be changed: {reason}",
    "settings.scannerStoreProblem": "The saved scanner could not be read: {reason}",
    "settings.scannerListProblem": "The scanners could not be listed: {reason}",
    "settings.zoomNotSet": "Not set",
    "settings.zoomNotSetHint":
      "It is asked the first time a {label} document is printed on this computer.",
    "settings.zoomSetHint": "Used for every print of {label} on this computer.",
    "settings.zoomSetHintMoved":
      "Used for every print of {label} on this computer, moved {x} %, {y} % from the centre.",
    "settings.zoomReset": "Reset zoom",
    "settings.zoomResetConfirm":
      "Reset the zoom of {label}? The next {label} print will ask for it again.",
    "settings.zoomResetDone":
      "The zoom of {label} was reset. The next print will ask for it again.",
    "settings.zoomResetFailed": "The zoom could not be reset: {reason}",
    "settings.zoomStoreProblem": "The saved zoom could not be read: {reason}",
    "settings.diagTitle": "Diagnostics",
    "settings.diagHint":
      "One file with this computer's log, printer settings and zoom — never your password or your documents. It is written by itself when something fails; send the newest one to the office when printing goes wrong.",
    "settings.diagCollect": "Collect diagnostics now",
    "settings.diagCollected": "Diagnostics written: {file}",
    "settings.diagFailed": "The diagnostics could not be collected: {reason}",
    "settings.diagOpenFolder": "Show the folder",
    "settings.diagEmpty": "No diagnostics have been collected yet.",

    // The print zoom setup window (renderer/ZoomPage, src/zoomWindow.js).
    "zoom.title": "Print zoom",
    "zoom.subtitle": "{label} · {file}",
    "zoom.level": "Zoom",
    "zoom.hint":
      "Set the zoom (50-150 %) and drag the page until it sits right on the sheet, then press Save. Both are used for every later print of {label} on this computer.",
    "zoom.save": "Save",
    "zoom.center": "Re-center",
    "zoom.centred": "Centred",
    "zoom.offset": "Offset {x} %, {y} %",
    "zoom.previewFailed": "The preview could not be refreshed: {reason}",
    "zoom.saveFailed": "The zoom could not be saved: {reason}",
    "zoom.setupFailed": "The zoom window could not be prepared: {reason}",
    "zoom.notAvailable": "Setting the print zoom is not available in this build.",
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
    "login.register": "Нямате профил? Регистрирайте се",
    "err.pendingApproval":
      "Профилът чака одобрение. Ще можете да влезете, след като офисът го одобри.",
    "err.usernameTaken":
      "Това потребителско име е заето. Ако току-що се регистрирахте с него, изчакайте одобрението и влезте.",
    "err.registrationRateLimit":
      "Твърде много регистрации от този компютър. Опитайте отново по-късно.",
    "err.deletedAccount": "Този профил е изтрит.",
    "err.usernameShape": "Потребителското име трябва да е една дума с до 45 знака.",
    "err.brokerNameTooLong": "Името на брокера е твърде дълго.",

    "register.title": "Регистрация на брокер",
    "register.confirm": "Паролата отново",
    "register.email": "Имейл",
    "register.emailHint":
      "Офисът използва този имейл, за да се свърже с вас за профила.",
    "register.broker": "Брокер, за когото работите",
    "register.brokerHint":
      "Напишете името така, както е записано в офиса. Офисът го потвърждава при одобрението — ако името не съвпада, одобрението се забавя.",
    "register.showPrices": "Показвай цените",
    "register.showPricesHint":
      "Отметнато: виждате цените по тарифа — в историята, в списъка с цени и в сметките. Без отметка не виждате никакви цени, нито сметки и налично салдо.",
    "register.subBroker": "Работя като подизпълнител",
    "register.subBrokerHint":
      "Отметнете само ако работите под друг брокер. Офисът ще свърже профила с основния брокер и ще зададе ценовата листа, по която работите.",
    "register.submit": "Изпрати за одобрение",
    "register.sending": "Изпращане…",
    "register.waiting": "Изчакване на сървъра… {seconds} сек",
    "register.successTitle": "Регистрацията е изпратена",
    "register.success":
      "Профилът ще заработи, след като офисът го одобри. Влизате със същите потребителско име и парола.",
    "register.backToLogin": "Назад към входа",
    "register.failed": "Регистрацията не може да бъде изпратена.",
    "register.networkFailed":
      "Сървърът не може да бъде достигнат. Проверете връзката и я изпратете отново.",
    "register.usernameRequired": "Въведете потребителско име.",
    "register.usernameInvalid":
      "Потребителското име трябва да е една дума с до {max} знака.",
    "register.passwordRequired": "Въведете парола.",
    "register.passwordTooShort": "Паролата трябва да е поне {n} знака.",
    "register.passwordMismatch": "Двете пароли не съвпадат.",
    "register.emailRequired": "Въведете имейл адрес.",
    "register.emailInvalid": "Въведете валиден имейл адрес.",
    "register.brokerRequired": "Въведете брокера, за когото работите.",
    "register.brokerTooLong": "Името на брокера трябва да е до {max} знака.",

    // Разделите (renderer/appShell.js).
    "nav.requests": "Заявки",
    "nav.history": "История",
    "nav.bills": "Сметки",
    "nav.prices": "Цени",
    "nav.notifications": "Известия",
    "notifications.title": "Известия от офиса",
    "notifications.unread": "{n} непрочетени",
    "notifications.unreadHint": "{n} непрочетени известия",
    "notifications.unreadOnly": "Само непрочетени",
    "notifications.markRead": "Маркирай като прочетено",
    "notifications.markAllRead": "Маркирай всички като прочетени",
    "notifications.read": "Прочетено",
    "notifications.important": "Важно",
    "notifications.from": "от {name}",
    "notifications.expires": "важи до {date}",
    "notifications.emptyTitle": "Няма известия",
    "notifications.emptyHint":
      "Тук се показват съобщенията, които офисът изпраща до вашия акаунт.",
    "notifications.allRead": "Всичко е прочетено.",
    "notifications.newOne": "Ново известие от офиса",
    "notifications.noTitle": "(без заглавие)",
    "notifications.delete": "Изтрий",
    "notifications.deleteTitle": "Изтриване на известие",
    "notifications.deleteConfirm":
      "Да се изтрие ли „{name}“? Известието изчезва от списъка ви и не може да бъде върнато.",
    "notifications.deleted": "Известието е изтрито.",
    "notifications.deleteFailed": "Известието не можа да бъде изтрито.",

    // Раздел „История“ (renderer/HistoryPage).
    "history.title": "История",
    "history.singleDay": "Ден",
    "history.dateFrom": "От",
    "history.dateTo": "До",
    "history.policyNumber": "Полица номер",
    "history.blancNumber": "Бланка номер",
    "history.carNumber": "Номер автомобил",
    "history.payment": "Плащане",
    "history.any": "Всички",
    "history.annulledOnly": "Само анулирани",
    "history.search": "Търси",
    "history.clear": "Изчисти",
    "history.export": "Експорт в Excel",
    "history.exporting": "Експортиране…",
    "history.exportHint": "Запазва таблицата като файл на Excel.",
    "history.exportSheetName": "История",
    "history.exportSaved": "Файлът „{name}“ е запазен.",
    "history.exportEmpty": "Няма какво да се експортира.",
    "history.exportFailed": "Файлът не можа да бъде запазен.",
    "history.exportUnavailable": "Експортът в Excel не е наличен в тази версия.",
    "history.invalidDate": "Въведете дата във формат ГГГГ-ММ-ДД.",
    "history.rangeReversed": "„От“ не може да е по-късно от „До“.",
    "history.columns.date": "Дата",
    "history.columns.policy": "Полица",
    "history.columns.blanc": "Бланка",
    "history.columns.car": "Автомобил",
    "history.columns.source": "Заявка",
    "history.columns.price": "Цена",
    "history.columns.payment": "Плащане",
    "history.columns.status": "Състояние",
    "history.source.client": "Клиентска",
    "history.source.email": "Имейл",
    "history.payment.Cash": "В брой",
    "history.payment.Card": "С карта",
    "history.payment.Broker": "Брокер",
    "history.payment.other": "Друго",
    "history.statusAnnulled": "Анулирана",
    "history.statusLive": "Активна",
    "history.columns.annul": "Анулиране",
    "history.statusAnnulPending": "Чака анулиране",
    "history.annulButton": "Заяви анулиране",
    "history.annulTitle": "Заявка за анулиране",
    "history.annulPolicy": "Полица {policy} · бланка {blanc} · автомобил {car}",
    "history.annulReason": "Причина за анулирането",
    "history.annulPhotos": "Снимки (по избор)",
    "history.annulAddPhotos": "Добави снимки",
    "history.annulRemovePhoto": "Премахни снимката",
    "history.annulReasonPlaceholder":
      "Напишете на офиса защо полицата се анулира…",
    "history.annulSend": "Изпрати заявката",
    "history.annulSent": "Заявката за анулиране е изпратена към офиса.",
    "history.annulAlready":
      "За тази полица вече чака заявка за анулиране.",
    "history.annulFailed":
      "Заявката за анулиране не може да бъде изпратена.",
    "history.annulPendingHint":
      "Офисът решава тази анулация. До решението нищо не е върнато.",
    // Card payments on a policy row (HistoryPage -> promptCardPayment).
    "history.columns.actions": "Действия",
    "history.payButton": "Приеми плащане",
    "history.payTitle": "Плащане с карта",
    "history.payHint": "Как ще плати клиентът?",
    "history.payWalkIn": "Плащане на този компютър",
    "history.payWalkInHint":
      "Stripe Checkout се отваря в браузъра на този компютър. Клиентът въвежда данните на картата там.",
    "history.payRemote": "Изпрати линк за плащане",
    "history.payRemoteHint":
      "Изпращате линка на клиента и той плаща от своя телефон или компютър.",
    "history.payOpening": "Отваряне на Stripe Checkout…",
    "history.payCreating": "Създаване на линка за плащане…",
    "history.payLinkTitle": "Линк за плащане",
    "history.payLinkHint":
      "Изпратете този линк на клиента. Той плаща на сигурната страница на Stripe.",
    "history.payLinkExpires": "Валиден до {time}",
    "history.payLinkExpired": "Този линк е изтекъл. Създайте нов.",
    "history.payLinkPaid": "Платено — сумата е по вашата сметка.",
    "history.payLinkCancelled": "Този линк е отменен.",
    "history.payLinkFailed": "Плащането не успя. Създайте нов линк.",
    "history.payLinkWaiting": "Изчакване на плащане…",
    "history.payLinkCopy": "Копирай линка",
    "history.payLinkClickHint": "Щракнете за копиране",
    "history.payLinkCopied": "Линкът е копиран.",
    "history.payLinkCopyFailed": "Линкът не можа да бъде копиран.",
    "history.payLinkOpen": "Отвори",
    "history.payLinkNew": "Нов линк",
    "history.payLinkCancel": "Отмени линка",
    "history.payLinkCancelledToast": "Линкът за плащане е отменен.",
    "history.payAmount": "Клиентът плаща {amount}",
    "history.payFailed": "Плащането с карта не можа да бъде започнато.",
    "history.payOpened":
      "Stripe Checkout е отворен в браузъра. Клиентът може да въведе данните на картата там.",
    "history.payClose": "Затвори",
    // Card pre-payment on an insurance request (RequestPage -> requestPayment.js).
    "requests.payment.help":
      "Клиентът може да плати с карта, преди офисът да издаде полицата. Сумата се кредитира по вашата сметка, а цената на полицата се удържа от баланса ви при записването ѝ.",
    "requests.payment.paidHint":
      "Сумата е по вашата сметка. Офисът вече може да издаде полицата; цената ѝ се удържа от баланса ви както обикновено.",
    "requests.payment.createdHint":
      "Клиентът плати с карта и полицата е създадена.",
    "requests.payment.abandoned":
      "Плащането е отменено — заявката не е изпратена.",
    "requests.payment.abandonFailed":
      "Заявката не можа да бъде премахната. Затворете прозореца и опитайте отново.",
    "requests.payment.openHint":
      "Плащането още не е потвърдено. Линкът остава активен, докато бъде платен или изтече.",
    "requests.payment.forRequest": "Заявка: {subject}",
    "requests.payment.dialogHint":
      "Плащането е за тази заявка, преди да има полица.",
    "requests.payment.badgePaid": "Платено с карта",
    "requests.payment.badgeOpen": "Чака се плащане с карта",
    "requests.payment.badgeFailed": "Плащането с карта не успя",
    "requests.payment.badgeExpired": "Плащането с карта изтече",
    "requests.payment.badgeCancelled": "Плащането с карта е отменено",
    "requests.payment.badgeRefunded": "Върнато",
    "requests.refund.button": "Поискай връщане",
    "requests.refund.title": "Поискай пълно връщане",
    "requests.refund.hint":
      "Клиентът плати {amount} с карта. Офисът решава вината и връщането. Невърнатата такса на Stripe е единствената такса преди да има полица; при издадена полица важат и правилата за такса анулиране.",
    "requests.refund.reason": "Причина за връщането",
    "requests.refund.placeholder": "Кажете на офиса защо плащането трябва да бъде върнато...",
    "requests.refund.send": "Изпрати заявката",
    "requests.refund.cancel": "Отказ",
    "requests.refund.required": "Моля, напишете причина за връщането.",
    "requests.refund.sent": "Заявката за връщане е изпратена към офиса.",
    "requests.refund.failed": "Заявката за връщане не можа да бъде изпратена.",
    "requests.refund.statusPending": "Заявката за връщане чака одобрение от офиса",
    "requests.refund.statusProcessing": "Връщането е одобрено - Stripe го обработва",
    "requests.refund.statusRejected": "Офисът отхвърли последната заявка за връщане",
    "requests.refund.statusFailed": "Връщането през Stripe не успя",
    "requests.refund.statusRefunded": "Плащането е върнато изцяло",
    "requests.refund.retryHint": "Можете да изпратите нова заявка с причина.",
    "requests.refund.fault": "Кой е виновен? (офисът решава)",
    "requests.refund.fault.broker": "Виновен брокер - брокерът плаща всички такси",
    "requests.refund.fault.worker": "Виновен служител - всички такси се удържат от заплатата",
    "requests.refund.fault.client": "Виновен клиент - клиентът получава частично връщане и понася всички такси",
    "requests.refund.fault.none": "Без вина - без такса",
    "requests.refund.fault.brokerHint":
      "Клиентът получава цялата сума. Невърнатата такса на Stripe и, ако има издадена полица, таксата за анулиране се зареждат на брокера.",
    "requests.refund.fault.workerHint":
      "Само при издадена полица: клиентът получава цялата сума. Невърнатата такса на Stripe и таксата за анулиране се удържат от заплатата на служителя.",
    "requests.refund.fault.clientHint":
      "Клиентът получава частично връщане, намалено с невърнатата такса на Stripe и, ако има издадена полица, с таксата за анулиране.",
    "requests.refund.fault.noneHint":
      "Клиентът получава цялата сума, не се начислява такса за анулиране, а невърнатата такса на Stripe остава за офиса.",
    "history.totalsCount": "Полици:",
    "history.totalsSum": "Общо:",
    "history.totalsOtherCurrency":
      "{n} в друга валута не влизат в общата сума.",
    "history.limitReached":
      "Показани са най-новите {n} — стеснете датите, за да видите останалите.",
    "history.empty": "Няма полици по това търсене.",
    "history.openRequestHint": "Отвори запазената заявка",
    "history.openEmailHint": "Отвори файловете на полицата",
    "history.archivedHint": "Заявката е в постоянно хранилище",
    "history.archivedTitle": "Заявка в постоянно хранилище",
    "history.archivedBody":
      "Заявката за полица {policy} (бланка {blanc}) е преместена в постоянно хранилище. Файловете ѝ вече не могат да се преглеждат или печатат тук. Свържете се с офиса, ако ви трябва копие.",
    "history.archivedDismiss": "Затвори",
    "history.noStoredRequest": "Тази полица няма запазена заявка от клиента.",
    "history.pageUnavailable":
      "Този компютър не може да отвори страницата на заявката. Затворете и отворете програмата отново.",
    "history.emptyHint": "Разширете датите или изчистете филтър.",
    "history.author": "Заявена от",
    "history.authorPlaceholder": "Акаунтът, който я е заявил…",
    "history.authorNoResults": "Няма полици, заявени от „{name}“.",
    "history.authorUnavailable":
      "Този сървър още не може да филтрира по акаунта, заявил полицата.",

    // Раздел „Сметки“ (renderer/BillsPage).
    "bills.title": "Сметки",
    "bills.outstanding": "Дължимо:",
    "bills.outstandingCount": "{n} неплатени",
    "bills.balance": "Баланс:",
    "bills.period": "Периодът приключва:",
    "bills.periodHint": "всяка сметка покрива две седмици",
    "bills.columns.period": "Период",
    "bills.columns.policies": "Полици",
    "bills.columns.charges": "Начислено",
    "bills.columns.refund": "Върнато",
    "bills.columns.amount": "За плащане",
    "bills.columns.status": "Състояние",
    "bills.status.open": "Неплатена",
    "bills.status.paid": "Платена",
    "bills.paidAt": "платена {date}",
    "bills.annulled": "{n} анулирани",
    "bills.carriedOver": "пренесено {amount}",
    "bills.adjusted": "коригирана, беше {amount}",
    "bills.empty": "Още няма сметки.",
    "bills.emptyHint":
      "Сметката за един период се появява тук, след като офисът го затвори.",
    "bills.loading": "Зареждане на сметките…",
    "bills.error": "Сметките не можаха да бъдат заредени.",
    "bills.hidden":
      "За този профил цените са скрити, затова няма сметки за показване.",
    "bills.notEnabled": "Таксуването още не е включено.",

    // The Set Prices tab (renderer/PricesPage).
    "prices.title": "Моите цени",
    "prices.subtitle":
      "Задайте колко плаща клиентът с карта за всеки вид застраховка. Цената трябва да е повече от цената на застраховката + таксата на Stripe – остатъкът остава по сметката ви като кредит.",
    "prices.columns.type": "Вид МПС",
    "prices.insurancePrice": "Наша цена: {amount}",
    "prices.leftover": "Кредит: {amount}",
    "prices.minimum": "Поне {amount}",
    "prices.days": "{n} дни",
    "prices.noInsurancePrice": "Няма зададена цена на застраховката",
    "prices.save": "Запази",
    "prices.saving": "Запазване…",
    "prices.saved": "Цените са запазени.",
    "prices.saveFailed": "Цените не можаха да бъдат запазени.",
    "prices.invalidPrice": "Невалидна цена",
    "prices.fixErrors": "Поправете отбелязаните цени.",
    "prices.loading": "Зареждане на цените…",
    "prices.error": "Цените не можаха да бъдат заредени.",
    "prices.hidden":
      "Цените са скрити за този акаунт, така че няма какво да се задава.",

    "requests.title": "Заявки",
    "requests.new": "Нова заявка",
    "requests.scan": "Сканирай",
    "requests.scanning": "Сканиране…",
    "requests.scanReading": "Разчитане на документа…",
    "requests.scanFailed": "Сканирането не успя: {reason}",
    "requests.tabs.ongoing": "Текущи заявки",
    "requests.tabs.finished": "Приключени заявки",
    "requests.searchPlaceholder": "Търсене в заявките…",
    "requests.searchClear": "Изчисти търсенето",
    "requests.searchNoResults": "Няма съвпадения за „{q}“.",
    "requests.byAuthor": "от {name}",
    "requests.empty": "Все още не сте изпратили заявки.",
    "requests.pendingSection": "Чакащи одобрение",
    "requests.decidedSection": "Отговорени",
    "requests.conversation": "Разговор",
    "requests.gone": "Тази заявка вече не съществува.",
    "requests.pageUnavailable":
      "Този компютър не може да отвори страницата на заявката. Затворете и отворете програмата отново.",
    "requests.withdrawn": "Заявката е оттеглена.",
    "requests.copyPaymentLink": "Копирай линка за плащане",
    "requests.copyPaymentLinkHint": "Копира отново активния линк за плащане с карта",
    "requests.status.pending": "Чака одобрение",
    "requests.status.approved": "Одобрена",
    "requests.status.rejected": "Отказана",
    "requests.status.cancelled": "Оттеглена",
    // The broker's real stage: payment first, then the office creates the policy.
    "requests.progress.awaitingPayment": "Чака плащане",
    "requests.progress.paidPendingCreation": "Платено — чака създаване",
    "requests.progress.pendingCreation": "Чака създаване",
    "requests.progress.refunded": "Върнато",
    "requests.progress.created": "Създадена",
    "requests.progress.expired": "Изтекла",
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
    "requests.deleteOfficeBusy":
      "Офисът работи по тази заявка. Може да я изтриете, щом приключат.",
    "requests.deleteFailed": "Заявката не може да бъде изтрита.",
    "requests.finished": "Приключена",
    "requests.finishedEmpty": "В момента няма приключени заявки.",
    "requests.finishedHint":
      "Приключените заявки остават тук 24 часа. След това все още могат да се отворят от История.",
    "requests.finishedAt": "Приключена {time}",
    "requests.finish": "Премести в приключени",
    "requests.finishTitle": "Да се премести ли заявката в приключени?",
    "requests.finishConfirm":
      "Да се премести ли „{name}“ в приключени? Тя напуска текущия списък и може да бъде отворена отново от История.",
    "requests.finishedToast": "Заявката е преместена в приключени.",
    "requests.finishFailed": "Заявката не може да бъде преместена в приключени.",
    "requests.archivedTitle": "Заявката вече не е достъпна",
    "requests.archivedBody":
      "Файловете на тази заявка бяха преместени в постоянно хранилище и вече не могат да се отварят или печатат тук. Свържете се с офиса, ако ви трябва копие.",
    "requests.archivedBack": "Обратно към История",
    "requests.officeWorking": "Офисът работи по нея",
    "requests.officeWorkingHint":
      "Служител попълва тази заявка в момента. Може да я промените, щом приключат.",
    "requests.editPending":
      "Офисът още не е започнал тази заявка, така че може да я промените. Със запазването новите данни се изпращат обратно.",
    "requests.editSaved": "Заявката е запазена.",
    "requests.editingElsewhere":
      "Тази заявка се променя на друг компютър в момента.",
    "requests.editLost":
      "Офисът започна работа по тази заявка, така че тя вече не може да се променя.",
    "requests.editExpired": "Тази заявка вече е обработена.",

    "requests.fields.title": "Данни за полицата",
    "requests.fields.hint": "Попълнете каквото знаете — останалото го допълва офисът.",
    "requests.fields.infoTitle": "Клиент и автомобил",
    "requests.groups.client": "Данни за клиента",
    "requests.groups.car": "Данни за автомобила",
    "requests.groups.insurance": "Данни за полицата",
    "requests.fields.country": "Държава",
    "requests.fields.clientName": "Име на клиент",
    "requests.fields.address": "Адрес",
    "requests.fields.chassisNumber": "VIN (номер на рама)",
    "requests.fields.carBrand": "Марка автомобил",
    "requests.fields.carModel": "Модел",
    "requests.fields.color": "Цвят",
    "requests.fields.message": "Съобщение",
    "requests.fields.carNumber": "Номер автомобил",
    "requests.fields.policyNumber": "Полица номер",
    "requests.fields.blancNumber": "Бланка номер",
    "requests.fields.duration": "Срок",
    "requests.fields.vehicleType": "Вид превозно средство",
    "requests.fields.startDate": "Начална дата",
    "requests.fields.currency": "Валута",
    "requests.fields.notProvided": "не е подадено",
    // Данните за автомобила, които формулярът на Bulins иска. Етикетите
    // повтарят тези на портала, за да чете служителят едни и същи думи.
    "requests.fields.engineNumber": "Номер на двигател",
    "requests.fields.carBrandOther": "Друга марка (извън списъка)",
    "requests.fields.carModelOther": "Друг модел (извън списъка)",
    "requests.fields.vehicleTypeVolume": "Вид МПС по обем/тонаж/места",
    "requests.fields.engineCapacity": "Обем на двигателя",
    "requests.fields.coupe": "Купе",
    "requests.fields.vehicleKind": "Вид МПС",
    "requests.fields.seats": "Брой места",
    "requests.fields.doors": "Брой врати",
    "requests.fields.alarm": "Аларма",
    // Надписите на опциите във фиксираните падащи менюта. Стойностите си остават
    // думите на офиса/портала; превежда се само каквото вижда брокерът.
    "requests.options.duration.days15": "15 дена",
    "requests.options.duration.month1": "1 месец",
    "requests.options.duration.months3": "3 месеца",
    "requests.options.vehicleType.automobile": "Автомобил",
    "requests.options.vehicleType.motor": "Мотоциклет",
    "requests.options.vehicleType.bus": "Автобус",
    "requests.options.vehicleType.trailer": "Ремарке",
    "requests.options.alarm.yes": "Да",
    "requests.options.alarm.no": "Не",
    "requests.options.otherMake": "Друга ...",
    "requests.options.otherModel": "Друг ...",
    "requests.options.volumeType.carsUpTo1200": "Леки автомобили до 1200 см3",
    "requests.options.volumeType.cars1201to1300": "Леки автомобили от 1201 см3 до 1300 см3",
    "requests.options.volumeType.cars1301to1400": "Леки автомобили от 1301 см3 до 1400 см3",
    "requests.options.volumeType.cars1401to1500": "Леки автомобили от 1401 см3 до 1500 см3",
    "requests.options.volumeType.cars1501to1600": "Леки автомобили от 1501 см3 до 1600 см3",
    "requests.options.volumeType.cars1601to1800": "Леки автомобили от 1601 см3 до 1800 см3",
    "requests.options.volumeType.cars1801to2000": "Леки автомобили от 1801 см3 до 2000 см3",
    "requests.options.volumeType.cars2001to2500": "Леки автомобили от 2001 см3 до 2500 см3",
    "requests.options.volumeType.carsOver2501": "Леки автомобили над 2501 см3",
    "requests.options.volumeType.motorcyclesUpTo350":
      "Мотоциклети, мотопеди до 350 куб.см",
    "requests.options.volumeType.motorcyclesOver350":
      "МОТОЦИКЛЕТИ над 350 куб.см",
    "requests.options.volumeType.trucksUpTo1_5":
      "Товарни автомобили с товароносимост до 1.5 т.",
    "requests.options.volumeType.trucks1_5To2_5":
      "Товарни автомобили с товароносимост от 1.5 т. до 2.5 т.",
    "requests.options.volumeType.trucks2_5To3_5":
      "Товарни автомобили с товароносимост от 2.5 т. до 3.5 т.",
    "requests.options.volumeType.trucks3_5To5":
      "Товарни автомобили с товароносимост от 3.5 т. до 5 т.",
    "requests.options.volumeType.trucks5To10":
      "Товарни автомобили с товароносимост от 5 т. до 10 т.",
    "requests.options.volumeType.trucks10To20":
      "Товарни автомобили с товароносимост от 10 т. до 20 т.",
    "requests.options.volumeType.trucksOver20":
      "Товарни автомобили с товароносимост над 20 т.",
    "requests.options.volumeType.tractorUnits":
      "СЕДЛОВИ ВЛЕКАЧИ БЕЗ ПРИКАЧНИ УСТРОЙСТВА",
    "requests.options.volumeType.trailers": "Ремаркета",
    "requests.options.volumeType.carsOver7BusesUpTo20":
      "Леки автомобили над 7 места и автобуси до 20 места",
    "requests.options.volumeType.buses20To40": "Автобуси над 20 места до 40 места",
    "requests.options.volumeType.busesOver40": "Автобуси над 40 места",
    "requests.options.volumeType.trolleybusesTrams": "Тролейбуси, трамвай",
    "requests.options.volumeType.constructionMachinery": "Строителна техника",
    "requests.options.coupe.none": "- няма -",
    "requests.options.coupe.van": "Ван",
    "requests.options.coupe.convertible": "Кабрио",
    "requests.options.coupe.hearse": "Катафалка",
    "requests.options.coupe.estate": "Комби",
    "requests.options.coupe.coupe": "Купе",
    "requests.options.coupe.limousine": "Лимузина",
    "requests.options.coupe.ambulance": "Линейка",
    "requests.options.coupe.minivan": "Миниван",
    "requests.options.coupe.pickup": "Пикап",
    "requests.options.coupe.sedan": "Седан",
    "requests.options.coupe.hatchback": "Хечбек",
    "requests.options.vehicleKind.carUpTo120": "Лек автомобил до 120 Kw",
    "requests.options.vehicleKind.carOver120": "Лек автомобил над 120 Kw",
    "requests.options.vehicleKind.minibusesUpTo3_5":
      "Микробуси и ЛТ автомобили до 3.5 тона",
    "requests.options.vehicleKind.mopedsMotorcyclesAtv":
      "Мотопеди, мотоциклети, АТВ",
    "requests.options.vehicleKind.luggageCampingTrailers":
      "Багажни и къмпинг ремаркета",
    "requests.options.vehicleKind.trucks3_5To20":
      "Товарни автомобили до 3.5 - 20 тона",
    "requests.options.vehicleKind.trucksOver20":
      "Товарни автомобили над 20 тона",
    "requests.options.vehicleKind.tractorUnit":
      "Седлови влекач без прикач. у-ства",
    "requests.options.vehicleKind.truckTrailersUpTo10":
      "Товарни ремаркета до 10 тона",
    "requests.options.vehicleKind.truckTrailersOver10":
      "Товарни ремаркета над 10 тона",
    "requests.options.vehicleKind.busesUpTo20": "Автобуси до 10 - 20 места",
    "requests.options.vehicleKind.buses20To40": "Автобуси над 20 - 40 места",
    "requests.options.vehicleKind.busesOver40": "Автобуси над 40 места",
    "requests.options.vehicleKind.trolleybuses": "Тролейбуси",
    "requests.options.vehicleKind.internalTransport": "Вътрешно заводски транспорт",
    "requests.options.vehicleKind.constructionAgriculture":
      "Строителна и земеделска техн.",
    // Двата режима на заявката.
    "requests.mode.title": "Режим на заявката",
    "requests.mode.express": "Експресна заявка",
    "requests.mode.expressHint": "по-бърза обработка",
    "requests.mode.expressShort": "Експресна",
    "requests.mode.standard": "Обикновена заявка",
    "requests.mode.standardHint": "по-бавна обработка",
    "requests.mode.standardShort": "Обикновена",
    "requests.mode.hint":
      "Експресната заявка изисква данните за автомобила, от които офисът се нуждае, затова се обработва първа. Обикновената иска само данните за полицата и файловете и отнема повече време.",
    "requests.mode.switchedExpress": "Новите заявки ще се изпращат като експресни.",
    "requests.mode.switchedStandard": "Новите заявки ще се изпращат като обикновени.",
    "requests.subjectTemplate":
      "Срок: {duration}, Начална дата: {startDate}, Бланка номер: {blancNumber}",

    "requests.form.subjectPreview": "Тема: {subject}",
    "requests.form.messagePlaceholder": "Напишете съобщение до офиса…",
    "requests.form.required": "Попълнете „{field}“.",
    "requests.form.requiredHint":
      "Полетата с * са задължителни. Останалите са по избор — колкото повече попълните, толкова по-бързо офисът обработва заявката.",
    "requests.form.optionalMark": "по избор",
    "requests.form.countryPlaceholder": "Изберете или напишете държава…",
    "requests.form.countryNoMatch": "Няма съвпадаща държава.",
    "requests.form.countryToggle": "Покажи държавите",
    "requests.form.chooseMakeFirst": "Първо изберете марка.",
    "requests.form.carBrandPlaceholder": "Изберете или напишете марка…",
    "requests.form.carBrandNoMatch": "Няма съвпадаща марка.",
    "requests.form.carBrandToggle": "Покажи марките",
    "requests.form.carModelPlaceholder": "Първо изберете марка…",
    "requests.form.carModelNoMatch": "Няма съвпадащ модел.",
    "requests.form.carModelToggle": "Покажи моделите",
    "requests.form.colourPlaceholder": "Изберете или напишете цвят…",
    "requests.form.colourNoMatch": "Няма съвпадащ цвят.",
    "requests.form.colourToggle": "Покажи цветовете",
    "requests.form.otherPlaceholder": "Напишете точното име…",
    "requests.form.positiveNumber":
      "„{field}“ трябва да е положително цяло число.",
    "requests.form.blancInvalid":
      "Бланка номер трябва да е положително цяло число.",
    "requests.form.filesRequired": "Прикачете поне един файл.",
    "requests.form.files": "Файлове",
    "requests.form.dropTitle": "Пуснете файлове тук",
    "requests.form.dropHint":
      "или щракнете, за да изберете — PDF или снимки, поне {n}, до {max}, по {size} MB",
    "requests.form.filesNote":
      "Офисът изисква свидетелство за регистрация на автомобила.",
    "requests.form.fileUnsupported":
      "Могат да се прикачват само PDF файлове и снимки: {files}",
    "requests.form.save": "Запази промените",
    "requests.form.saving": "Запазване…",
    "requests.form.removeFile": "Премахни",
    "requests.form.fileTooBig": "„{name}“ е по-голям от {size} MB.",
    "requests.form.tooManyFiles": "Може да прикачите най-много {n} файла.",
    "requests.form.send": "Изпрати заявката",
    "requests.form.sending": "Изпращане…",
    "requests.form.sendPay": "Изпрати и приеми плащане",
    "requests.form.payHint":
      "За да вземете плащането с карта на клиента сега, изберете „Изпрати и приеми плащане“.",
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
    // Скан от Desktop\Scans (src/scans.js): формулярът е готов за попълване.
    "requests.form.scanTitle": "Готов е скан",
    "requests.form.scanConfirm":
      "Сканът е разчетен и формулярът му е готов. Написаното на екрана не е изпратено и ще бъде изгубено, ако попълните нова заявка от скана.",
    "requests.form.scanYes": "Попълни нова заявка от скана",
    "requests.form.scanFilled": "От скана „{name}“.",
    "requests.form.scanCheck": "Проверете: {fields}",

    "requests.documents": "Документи",
    "requests.noDocuments": "Все още няма документи.",
    "requests.emailPolicyNote":
      "Тази полица е заявена по имейл. Данните и файловете ѝ са показани по-долу.",
    "requests.emailPolicyGone": "Тази полица вече не съществува.",
    "requests.print": "Печат",
    "requests.printing": "Печат…",
    "requests.printed": "Изпратено към принтера",
    "requests.printFailed": "Печатът не успя: {reason}",
    "requests.zoomRequired":
      "Задайте мащаба в отворилия се прозорец — документът се печата, когато го запазите",
    "requests.zoomRequiredShort": "Задайте мащаба",
    "requests.zoomCancelled": "Не е отпечатано — мащабът не беше зададен",
    "requests.noPrinter":
      "На този компютър няма принтер. Изберете принтер в „Настройки“ и опитайте отново.",
    "requests.printNoAnswer":
      "Принтерът не отговори. Проверете дали е включен и свързан, и опитайте отново.",
    "requests.printUnreadable": "Този файл не може да бъде отпечатан: {reason}",
    "requests.save": "Запази",
    "requests.saving": "Запазване…",
    "requests.saved": "Запазено",
    "requests.savedTo": "Запазено в {path}",
    "requests.saveFailed": "Запазването не успя: {reason}",
    "requests.saveUnavailable": "Запазването не е налично в тази версия",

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

    // Разделът „Настройки“ (renderer/SettingsPage): мащабът за печат на този
    // компютър и файлът с диагностика (src/printZoom.js, src/diagnostics.js).
    "nav.settings": "Настройки",
    "settings.title": "Настройки",
    "settings.notAvailable": "Настройките не са налични в тази версия.",
    "settings.loadFailed": "Настройките не можаха да бъдат прочетени: {reason}",
    "settings.requestsTitle": "Заявки",
    "settings.requestsHint":
      "Как този компютър се справя с файловете на заявките, които офисът одобрява.",
    "settings.autoPrint": "Автоматичен печат на одобрените файлове",
    // Парола на профила (SettingsPage): сменя се тук или се иска от офиса.
    "settings.accountTitle": "Парола на профила",
    "settings.accountHint":
      "Сменете собствената си парола или помолете офиса да я смени, ако не помните текущата.",
    "settings.changePasswordTitle": "Смяна на парола",
    "settings.currentPassword": "Текуща парола",
    "settings.newPassword": "Нова парола",
    "settings.confirmPassword": "Потвърди паролата",
    "settings.changePasswordSubmit": "Смени паролата",
    "settings.passwordRequired": "Въведете парола.",
    "settings.passwordTooShort": "Паролата трябва да е поне {n} знака.",
    "settings.passwordMismatch": "Двете пароли не съвпадат.",
    "settings.passwordChanged": "Паролата е сменена.",
    "settings.passwordRequestTitle": "Заявка до офиса за смяна",
    "settings.passwordRequestHint":
      "Изпратете заявка до офиса с новата парола. Тя влиза в сила, след като офисът я одобри.",
    "settings.passwordRequestSubmit": "Изпрати заявка",
    "settings.passwordRequested":
      "Заявката за смяна на паролата е изпратена. Офисът трябва да я одобри.",
    "settings.passwordRequestStatus": "Заявка за парола",
    "settings.passwordRequestPending": "Чака одобрение от офиса",
    "settings.passwordRequestRejected": "Отхвърлена от офиса",
    "settings.accountLoadFailed": "Профилът не можа да бъде прочетен: {reason}",
    "settings.autoPrintHint":
      "Новите документи се печатат веднага щом заявката бъде одобрена.",
    "settings.autoPrintOn": "Одобрените файлове ще се печатат автоматично.",
    "settings.autoPrintOff": "Одобрените файлове няма да се печатат автоматично.",
    "settings.printTitle": "Печат",
    "settings.printHint":
      "Кой принтер използва този компютър и с какъв мащаб печата документите, чийто мащаб е зададен.",
    "settings.printer": "Принтер",
    "settings.printerUnknown": "Не е намерен принтер",
    "settings.printerDefault": "Системен по подразбиране",
    "settings.printerDefaultNamed": "Системен по подразбиране ({printer})",
    "settings.printerChosenHint": "Документите се печатат на {printer}.",
    "settings.printerDefaultHint":
      "Документите се печатат на принтера по подразбиране в Windows ({printer}).",
    "settings.printerMissing":
      "Записаният принтер „{printer}“ не е инсталиран; вместо него се използва принтерът по подразбиране.",
    "settings.printerSetDone": "Документите ще се печатат на {printer}.",
    "settings.printerSetDefaultDone":
      "Документите ще се печатат на принтера по подразбиране в Windows.",
    "settings.printerSetFailed": "Принтерът не можа да бъде сменен: {reason}",
    "settings.printerStoreProblem": "Записаният принтер не можа да бъде прочетен: {reason}",
    "settings.paper": "Хартия {width} × {height} мм",
    "settings.paperLabel": "Хартия",
    "settings.scanTitle": "Скенер",
    "settings.scanHint":
      "Бутонът „Сканирай“ на таблото взима страницата от този скенер. Автоматично означава първият плосък скенер, който Windows познава.",
    "settings.scanner": "Скенер",
    "settings.scannerDefault": "Автоматично (първият плосък скенер)",
    "settings.scannerNone": "На този компютър не е намерен скенер",
    "settings.scannerChosenHint": "Бутонът „Сканирай“ сканира на {scanner}.",
    "settings.scannerMissing":
      "Избраният скенер {scanner} не е свързан; използва се първият плосък скенер.",
    "settings.scannerSetDone": "Бутонът „Сканирай“ ще сканира на {scanner}.",
    "settings.scannerSetDefaultDone": "Бутонът „Сканирай“ ще използва първия плосък скенер.",
    "settings.scannerSetFailed": "Скенерът не можа да бъде сменен: {reason}",
    "settings.scannerStoreProblem": "Записаният скенер не можа да бъде прочетен: {reason}",
    "settings.scannerListProblem": "Скенерите не можаха да бъдат изброени: {reason}",
    "settings.zoomNotSet": "Не е зададен",
    "settings.zoomNotSetHint":
      "Ще бъде поискан при първия печат на документ {label} на този компютър.",
    "settings.zoomSetHint": "Използва се за всеки печат на {label} на този компютър.",
    "settings.zoomSetHintMoved":
      "Използва се за всеки печат на {label} на този компютър, отместено с {x} %, {y} % от центъра.",
    "settings.zoomReset": "Нулирай мащаба",
    "settings.zoomResetConfirm":
      "Да се нулира ли мащабът на {label}? Следващият печат на {label} отново ще го поиска.",
    "settings.zoomResetDone":
      "Мащабът на {label} е нулиран. Следващият печат отново ще го поиска.",
    "settings.zoomResetFailed": "Мащабът не можа да бъде нулиран: {reason}",
    "settings.zoomStoreProblem": "Записаният мащаб не можа да бъде прочетен: {reason}",
    "settings.diagTitle": "Диагностика",
    "settings.diagHint":
      "Един файл с дневника на този компютър, настройките на принтера и мащаба — никога паролата или документите ви. Записва се сам, когато нещо се обърка; изпратете най-новия на офиса, когато печатът не е наред.",
    "settings.diagCollect": "Събери диагностика сега",
    "settings.diagCollected": "Диагностиката е записана: {file}",
    "settings.diagFailed": "Диагностиката не можа да бъде събрана: {reason}",
    "settings.diagOpenFolder": "Покажи папката",
    "settings.diagEmpty": "Още няма събрана диагностика.",

    // Прозорецът за задаване на мащаба (renderer/ZoomPage, src/zoomWindow.js).
    "zoom.title": "Мащаб на печата",
    "zoom.subtitle": "{label} · {file}",
    "zoom.level": "Мащаб",
    "zoom.hint":
      "Задайте мащаба (50–150 %) и плъзнете страницата, докато застане правилно върху листа, после натиснете „Запази“. И двете се използват за всеки следващ печат на {label} на този компютър.",
    "zoom.save": "Запази",
    "zoom.center": "Центрирай",
    "zoom.centred": "Центрирано",
    "zoom.offset": "Отместване {x} %, {y} %",
    "zoom.previewFailed": "Прегледът не можа да се обнови: {reason}",
    "zoom.saveFailed": "Мащабът не можа да бъде запазен: {reason}",
    "zoom.setupFailed": "Прозорецът за мащаба не можа да бъде подготвен: {reason}",
    "zoom.notAvailable": "Задаването на мащаб за печат не е налично в тази версия.",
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
    "login.register": "Hesabınız yok mu? Kayıt olun",
    "err.pendingApproval":
      "Bu hesap onay bekliyor. Ofis onayladıktan sonra giriş yapabilirsiniz.",
    "err.usernameTaken":
      "Bu kullanıcı adı zaten alınmış. Az önce kaydettiyseniz onayı bekleyip giriş yapın.",
    "err.registrationRateLimit":
      "Bu bilgisayardan çok fazla kayıt yapıldı. Daha sonra tekrar deneyin.",
    "err.deletedAccount": "Bu hesap silinmiş.",
    "err.usernameShape":
      "Kullanıcı adı en fazla 45 karakterlik tek bir kelime olmalıdır.",
    "err.brokerNameTooLong": "Broker adı çok uzun.",

    "register.title": "Broker kaydı",
    "register.confirm": "Şifre (tekrar)",
    "register.email": "E-posta",
    "register.emailHint": "Ofis, hesapla ilgili size bu adresten ulaşır.",
    "register.broker": "Çalıştığınız broker",
    "register.brokerHint":
      "Adı ofisteki kayıtla aynı şekilde yazın. Ofis hesabı onaylarken bu adı doğrular — eşleşmeyen bir ad onayı geciktirir.",
    "register.showPrices": "Fiyatları göster",
    "register.showPricesHint":
      "İşaretli: tarife fiyatlarını görürsünüz — geçmişte, fiyat listesinde ve faturalarda. İşaretsiz: hiçbir fiyat, ayrıca fatura ve bakiye de görmezsiniz.",
    "register.subBroker": "Alt broker olarak çalışıyorum",
    "register.subBrokerHint":
      "Yalnızca başka bir broker altında çalışıyorsanız işaretleyin. Ofis hesabı ana brokerinize bağlar ve çalışacağınız fiyat listesini tanımlar.",
    "register.submit": "Onaya gönder",
    "register.sending": "Gönderiliyor…",
    "register.waiting": "Sunucu bekleniyor… {seconds} sn",
    "register.successTitle": "Kayıt gönderildi",
    "register.success":
      "Hesap, ofis onayladıktan sonra kullanılabilir olur. Aynı kullanıcı adı ve şifreyle giriş yaparsınız.",
    "register.backToLogin": "Girişe dön",
    "register.failed": "Kayıt gönderilemedi.",
    "register.networkFailed":
      "Sunucuya ulaşılamadı. Bağlantıyı kontrol edip tekrar gönderin.",
    "register.usernameRequired": "Bir kullanıcı adı girin.",
    "register.usernameInvalid":
      "Kullanıcı adı en fazla {max} karakterlik tek bir kelime olmalıdır.",
    "register.passwordRequired": "Bir şifre girin.",
    "register.passwordTooShort": "Şifre en az {n} karakter olmalıdır.",
    "register.passwordMismatch": "İki şifre aynı değil.",
    "register.emailRequired": "Bir e-posta adresi girin.",
    "register.emailInvalid": "Geçerli bir e-posta adresi girin.",
    "register.brokerRequired": "Çalıştığınız brokeri girin.",
    "register.brokerTooLong": "Broker adı en fazla {max} karakter olabilir.",

    // Sekmeler (renderer/appShell.js).
    "nav.requests": "Talepler",
    "nav.history": "Geçmiş",
    "nav.bills": "Faturalar",
    "nav.prices": "Fiyatlar",
    "nav.notifications": "Bildirimler",
    "notifications.title": "Ofis bildirimleri",
    "notifications.unread": "{n} okunmamış",
    "notifications.unreadHint": "{n} okunmamış bildirim",
    "notifications.unreadOnly": "Yalnızca okunmamış",
    "notifications.markRead": "Okundu olarak işaretle",
    "notifications.markAllRead": "Tümünü okundu işaretle",
    "notifications.read": "Okundu",
    "notifications.important": "Önemli",
    "notifications.from": "{name} tarafından",
    "notifications.expires": "{date} tarihine kadar geçerli",
    "notifications.emptyTitle": "Bildirim yok",
    "notifications.emptyHint":
      "Ofisin hesabınıza gönderdiği mesajlar burada görünür.",
    "notifications.allRead": "Tümünü okudunuz.",
    "notifications.newOne": "Ofisten yeni bildirim",
    "notifications.noTitle": "(başlıksız)",
    "notifications.delete": "Sil",
    "notifications.deleteTitle": "Bildirimi sil",
    "notifications.deleteConfirm":
      "“{name}” silinsin mi? Listenizden kalkar ve geri alınamaz.",
    "notifications.deleted": "Bildirim silindi.",
    "notifications.deleteFailed": "Bildirim silinemedi.",

    // Geçmiş sekmesi (renderer/HistoryPage).
    "history.title": "Geçmiş",
    "history.singleDay": "Gün",
    "history.dateFrom": "Başlangıç",
    "history.dateTo": "Bitiş",
    "history.policyNumber": "Poliçe numarası",
    "history.blancNumber": "Blank numarası",
    "history.carNumber": "Araç numarası",
    "history.payment": "Ödeme",
    "history.any": "Tümü",
    "history.annulledOnly": "Yalnızca iptal edilenler",
    "history.search": "Ara",
    "history.clear": "Temizle",
    "history.export": "Excel'e aktar",
    "history.exporting": "Aktarılıyor…",
    "history.exportHint": "Tabloyu bir Excel çalışma kitabı olarak kaydeder.",
    "history.exportSheetName": "Geçmiş",
    "history.exportSaved": "„{name}“ kaydedildi.",
    "history.exportEmpty": "Aktarılacak bir şey yok.",
    "history.exportFailed": "Dosya kaydedilemedi.",
    "history.exportUnavailable":
      "Bu sürümde Excel'e aktarma kullanılamıyor.",
    "history.invalidDate": "Tarihi YYYY-AA-GG biçiminde girin.",
    "history.rangeReversed": "“Başlangıç”, “Bitiş”ten sonra olamaz.",
    "history.columns.date": "Tarih",
    "history.columns.policy": "Poliçe",
    "history.columns.blanc": "Blank",
    "history.columns.car": "Araç",
    "history.columns.source": "Talep",
    "history.columns.price": "Fiyat",
    "history.columns.payment": "Ödeme",
    "history.columns.status": "Durum",
    "history.source.client": "İstemci",
    "history.source.email": "E-posta",
    "history.payment.Cash": "Nakit",
    "history.payment.Card": "Kart",
    "history.payment.Broker": "Broker",
    "history.payment.other": "Diğer",
    "history.statusAnnulled": "İptal edildi",
    "history.statusLive": "Geçerli",
    "history.columns.annul": "İptal",
    "history.statusAnnulPending": "İptal bekliyor",
    "history.annulButton": "İptal talebi",
    "history.annulTitle": "İptal talebi",
    "history.annulPolicy": "Poliçe {policy} · blank {blanc} · araç {car}",
    "history.annulReason": "İptal nedeni",
    "history.annulPhotos": "Fotoğraflar (isteğe bağlı)",
    "history.annulAddPhotos": "Fotoğraf ekle",
    "history.annulRemovePhoto": "Fotoğrafı kaldır",
    "history.annulReasonPlaceholder":
      "Bu poliçenin neden iptal edildiğini ofise yazın…",
    "history.annulSend": "Talebi gönder",
    "history.annulSent": "İptal talebi ofise gönderildi.",
    "history.annulAlready":
      "Bu poliçe için zaten bekleyen bir iptal talebi var.",
    "history.annulFailed": "İptal talebi gönderilemedi.",
    "history.annulPendingHint":
      "Ofis bu iptali karara bağlıyor. Henüz bir iade yapılmadı.",
    // Card payments on a policy row (HistoryPage -> promptCardPayment).
    "history.columns.actions": "İşlemler",
    "history.payButton": "Ödeme al",
    "history.payTitle": "Kart ile ödeme",
    "history.payHint": "Müşteri nasıl ödeyecek?",
    "history.payWalkIn": "Bu bilgisayarda öde",
    "history.payWalkInHint":
      "Stripe Checkout bu bilgisayarın tarayıcısında açılır. Müşteri kart bilgilerini oraya girer.",
    "history.payRemote": "Ödeme bağlantısı gönder",
    "history.payRemoteHint":
      "Bağlantıyı müşteriye gönderirsiniz; kendi telefonundan veya bilgisayarından öder.",
    "history.payOpening": "Stripe Checkout açılıyor…",
    "history.payCreating": "Ödeme bağlantısı oluşturuluyor…",
    "history.payLinkTitle": "Ödeme bağlantısı",
    "history.payLinkHint":
      "Bu bağlantıyı müşterinize gönderin. Stripe'ın güvenli sayfasında öder.",
    "history.payLinkExpires": "{time} tarihine kadar geçerli",
    "history.payLinkExpired": "Bu bağlantının süresi doldu. Yeni bir tane oluşturun.",
    "history.payLinkPaid": "Ödendi — tutar hesabınızda.",
    "history.payLinkCancelled": "Bu bağlantı iptal edildi.",
    "history.payLinkFailed": "Ödeme başarısız oldu. Yeni bir bağlantı oluşturun.",
    "history.payLinkWaiting": "Ödeme bekleniyor…",
    "history.payLinkCopy": "Bağlantıyı kopyala",
    "history.payLinkClickHint": "Kopyalamak için tıklayın",
    "history.payLinkCopied": "Bağlantı kopyalandı.",
    "history.payLinkCopyFailed": "Bağlantı kopyalanamadı.",
    "history.payLinkOpen": "Aç",
    "history.payLinkNew": "Yeni bağlantı",
    "history.payLinkCancel": "Bağlantıyı iptal et",
    "history.payLinkCancelledToast": "Ödeme bağlantısı iptal edildi.",
    "history.payAmount": "Müşteri öder: {amount}",
    "history.payFailed": "Kart ödemesi başlatılamadı.",
    "history.payOpened":
      "Stripe Checkout tarayıcınızda açık. Müşteri kart bilgilerini oraya girebilir.",
    "history.payClose": "Kapat",
    // Card pre-payment on an insurance request (RequestPage -> requestPayment.js).
    "requests.payment.help":
      "Müşteri, ofis poliçeyi düzenlemeden önce kart ile ödeme yapabilir. Para hesabınıza alacak yazılır; poliçe kaydedilirken poliçe fiyatı bakiyenizden düşülür.",
    "requests.payment.paidHint":
      "Para hesabınızda. Ofis poliçeyi artık düzenleyebilir; poliçe fiyatı her zamanki gibi bakiyenizden düşülür.",
    "requests.payment.createdHint":
      "Müşteri kart ile ödedi ve poliçe oluşturuldu.",
    "requests.payment.abandoned":
      "Ödeme iptal edildi — talep gönderilmedi.",
    "requests.payment.abandonFailed":
      "Talep kaldırılamadı. Pencereyi kapatıp yeniden deneyin.",
    "requests.payment.openHint":
      "Ödeme henüz onaylanmadı. Bağlantı, ödenene veya süresi dolana kadar açık kalır.",
    "requests.payment.forRequest": "Talep: {subject}",
    "requests.payment.dialogHint":
      "Ödeme, henüz poliçe yokken bu talep içindir.",
    "requests.payment.badgePaid": "Kart ile ödendi",
    "requests.payment.badgeOpen": "Kart ödemesi bekleniyor",
    "requests.payment.badgeFailed": "Kart ödemesi başarısız",
    "requests.payment.badgeExpired": "Kart ödemesinin süresi doldu",
    "requests.payment.badgeCancelled": "Kart ödemesi iptal edildi",
    "requests.payment.badgeRefunded": "İade edildi",
    "requests.refund.button": "İade talep et",
    "requests.refund.title": "Tam iade talep et",
    "requests.refund.hint":
      "Müşteri kart ile {amount} ödedi. Hatayı ve iadeyi ofis belirler. Poliçe yokken tek ücret geri ödenmeyen Stripe ücretidir; poliçe varsa iptal ücreti kuralları da uygulanır.",
    "requests.refund.reason": "İade nedeni",
    "requests.refund.placeholder": "Bu ödemenin neden iade edilmesi gerektiğini ofise yazın...",
    "requests.refund.send": "İade talebini gönder",
    "requests.refund.cancel": "Vazgeç",
    "requests.refund.required": "Lütfen iade için bir neden yazın.",
    "requests.refund.sent": "İade talebi ofise gönderildi.",
    "requests.refund.failed": "İade talebi gönderilemedi.",
    "requests.refund.statusPending": "İade talebi ofis onayını bekliyor",
    "requests.refund.statusProcessing": "İade onaylandı - Stripe işliyor",
    "requests.refund.statusRejected": "Ofis son iade talebini reddetti",
    "requests.refund.statusFailed": "Stripe iadesi başarısız oldu",
    "requests.refund.statusRefunded": "Ödeme tamamen iade edildi",
    "requests.refund.retryHint": "Nedenini yazarak yeni bir iade talebi gönderebilirsiniz.",
    "requests.refund.fault": "Kimin hatası? (ofis karar verir)",
    "requests.refund.fault.broker": "Broker hatası - tüm ücretleri broker öder",
    "requests.refund.fault.worker": "Personel hatası - tüm ücretler maaştan kesilir",
    "requests.refund.fault.client": "Müşteri hatası - kısmi iade alır ve tüm ücretleri öder",
    "requests.refund.fault.none": "Hata yok - ücret yok",
    "requests.refund.fault.brokerHint":
      "Müşteri tüm tutarı geri alır. Geri ödenmeyen Stripe ücreti ve poliçe varsa iptal ücreti brokera yazılır.",
    "requests.refund.fault.workerHint":
      "Yalnızca poliçe varsa: müşteri tüm tutarı geri alır. Geri ödenmeyen Stripe ücreti ve iptal ücreti çalışanın maaşından kesilir.",
    "requests.refund.fault.clientHint":
      "Müşteri kısmi iade alır; iadesi geri ödenmeyen Stripe ücreti ve poliçe varsa iptal ücreti kadar azaltılır.",
    "requests.refund.fault.noneHint":
      "Müşteri tüm tutarı geri alır, iptal ücreti alınmaz ve geri ödenmeyen Stripe ücreti ofiste kalır.",
    "history.totalsCount": "Poliçe:",
    "history.totalsSum": "Toplam:",
    "history.totalsOtherCurrency":
      "Başka para birimindeki {n} kayıt toplama dahil değil.",
    "history.limitReached":
      "En yeni {n} kayıt gösteriliyor — kalanını görmek için tarihleri daraltın.",
    "history.empty": "Bu aramaya uyan poliçe yok.",
    "history.openRequestHint": "Kayıtlı talebi aç",
    "history.openEmailHint": "Bu poliçenin dosyalarını aç",
    "history.archivedHint": "Talep kalıcı depolamada",
    "history.archivedTitle": "Talep kalıcı depolamada",
    "history.archivedBody":
      "{policy} poliçesinin (blank {blanc}) talebi kalıcı depolamaya taşındı. Dosyaları burada artık görüntülenemez veya yazdırılamaz. Bir kopyaya ihtiyacınız varsa ofisle iletişime geçin.",
    "history.archivedDismiss": "Kapat",
    "history.noStoredRequest": "Bu poliçenin kayıtlı bir müşteri talebi yok.",
    "history.pageUnavailable":
      "Bu bilgisayar talebin sayfasını açamıyor. Programı kapatıp yeniden açın.",
    "history.emptyHint": "Tarihleri genişletin veya bir filtreyi temizleyin.",
    "history.author": "Talep eden",
    "history.authorPlaceholder": "Talebi gönderen hesap…",
    "history.authorNoResults": "“{name}” tarafından talep edilmiş poliçe yok.",
    "history.authorUnavailable":
      "Bu sunucu henüz poliçeyi talep eden hesaba göre filtrelemeyi desteklemiyor.",

    // Faturalar sekmesi (renderer/BillsPage).
    "bills.title": "Faturalar",
    "bills.outstanding": "Ödenecek:",
    "bills.outstandingCount": "{n} ödenmemiş",
    "bills.balance": "Bakiye:",
    "bills.period": "Dönem bitişi:",
    "bills.periodHint": "her fatura iki haftayı kapsar",
    "bills.columns.period": "Dönem",
    "bills.columns.policies": "Poliçeler",
    "bills.columns.charges": "Tahakkuk",
    "bills.columns.refund": "İade",
    "bills.columns.amount": "Ödenecek",
    "bills.columns.status": "Durum",
    "bills.status.open": "Ödenmedi",
    "bills.status.paid": "Ödendi",
    "bills.paidAt": "{date} tarihinde ödendi",
    "bills.annulled": "{n} iptal",
    "bills.carriedOver": "{amount} devreden",
    "bills.adjusted": "düzeltildi, önce {amount}",
    "bills.empty": "Henüz fatura yok.",
    "bills.emptyHint":
      "Bir dönemin faturası, ofis dönemi kapattığında burada görünür.",
    "bills.loading": "Faturalar yükleniyor…",
    "bills.error": "Faturalar yüklenemedi.",
    "bills.hidden":
      "Bu hesapta fiyatlar gizli, bu yüzden gösterilecek fatura yok.",
    "bills.notEnabled": "Faturalama henüz açık değil.",

    // The Set Prices tab (renderer/PricesPage).
    "prices.title": "Fiyatlarım",
    "prices.subtitle":
      "Her sigorta türü için müşterinin kartla ödeyeceği tutarı belirleyin. Fiyat, sigorta fiyatı + Stripe ücretinden fazla olmalıdır – kalan kısım hesabınızda kredi olarak kalır.",
    "prices.columns.type": "Araç türü",
    "prices.insurancePrice": "Sigorta fiyatı: {amount}",
    "prices.leftover": "Kredi: {amount}",
    "prices.minimum": "En az {amount}",
    "prices.days": "{n} gün",
    "prices.noInsurancePrice": "Sigorta fiyatı tanımlı değil",
    "prices.save": "Kaydet",
    "prices.saving": "Kaydediliyor…",
    "prices.saved": "Fiyatlar kaydedildi.",
    "prices.saveFailed": "Fiyatlar kaydedilemedi.",
    "prices.invalidPrice": "Geçersiz fiyat",
    "prices.fixErrors": "Önce işaretli fiyatları düzeltin.",
    "prices.loading": "Fiyatlar yükleniyor…",
    "prices.error": "Fiyatlar yüklenemedi.",
    "prices.hidden":
      "Fiyatlar bu hesap için gizli, ayarlanacak fiyat yok.",

    "requests.title": "Talepler",
    "requests.new": "Yeni talep",
    "requests.scan": "Tara",
    "requests.scanning": "Taranıyor…",
    "requests.scanReading": "Belge okunuyor…",
    "requests.scanFailed": "Tarama başarısız: {reason}",
    "requests.tabs.ongoing": "Devam eden talepler",
    "requests.tabs.finished": "Tamamlanan talepler",
    "requests.searchPlaceholder": "Taleplerde ara…",
    "requests.searchClear": "Aramayı temizle",
    "requests.searchNoResults": "„{q}“ için sonuç yok.",
    "requests.byAuthor": "{name} tarafından",
    "requests.empty": "Henüz talep göndermediniz.",
    "requests.pendingSection": "Onay bekleyen",
    "requests.decidedSection": "Yanıtlanan",
    "requests.conversation": "Konuşma",
    "requests.gone": "Bu talep artık yok.",
    "requests.pageUnavailable":
      "Bu bilgisayar talebin sayfasını açamıyor. Programı kapatıp yeniden açın.",
    "requests.withdrawn": "Talep geri çekildi.",
    "requests.copyPaymentLink": "Ödeme bağlantısını kopyala",
    "requests.copyPaymentLinkHint": "Açık kart ödeme bağlantısını yeniden kopyalar",
    "requests.status.pending": "Onay bekliyor",
    "requests.status.approved": "Onaylandı",
    "requests.status.rejected": "Reddedildi",
    "requests.status.cancelled": "Geri çekildi",
    // The broker's real stage: payment first, then the office creates the policy.
    "requests.progress.awaitingPayment": "Ödeme bekleniyor",
    "requests.progress.paidPendingCreation": "Ödendi — oluşturma bekliyor",
    "requests.progress.pendingCreation": "Oluşturma bekliyor",
    "requests.progress.refunded": "İade edildi",
    "requests.progress.created": "Oluşturuldu",
    "requests.progress.expired": "Süresi doldu",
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
    "requests.deleteOfficeBusy":
      "Ofis bu talep üzerinde çalışıyor. Bitirdiklerinde silinebilir.",
    "requests.deleteFailed": "Talep silinemedi.",
    "requests.finished": "Tamamlandı",
    "requests.finishedEmpty": "Şu anda tamamlanan talep yok.",
    "requests.finishedHint":
      "Tamamlanan talepler 24 saat burada kalır. Sonrasında Geçmiş'ten açılabilir.",
    "requests.finishedAt": "Tamamlandı {time}",
    "requests.finish": "Tamamlananlara taşı",
    "requests.finishTitle": "Talep tamamlananlara taşınsın mı?",
    "requests.finishConfirm":
      "„{name}“ tamamlananlara taşınsın mı? Devam eden listeden çıkar ve Geçmiş'ten yeniden açılabilir.",
    "requests.finishedToast": "Talep tamamlananlara taşındı.",
    "requests.finishFailed": "Talep tamamlananlara taşınamadı.",
    "requests.archivedTitle": "Talep artık kullanılamıyor",
    "requests.archivedBody":
      "Bu talebin dosyaları kalıcı depolamaya taşındı ve burada artık açılamaz veya yazdırılamaz. Bir kopyaya ihtiyacınız varsa ofisle iletişime geçin.",
    "requests.archivedBack": "Geçmiş'e dön",
    "requests.officeWorking": "Ofis üzerinde çalışıyor",
    "requests.officeWorkingHint":
      "Bir çalışan şu anda bu talebi dolduruyor. Bitirdiklerinde değiştirilebilir.",
    "requests.editPending":
      "Ofis bu talebe başlamadı, bu yüzden hâlâ değiştirilebilir. Kaydetmek yeni bilgileri onlara geri gönderir.",
    "requests.editSaved": "Talep kaydedildi.",
    "requests.editingElsewhere":
      "Bu talep şu anda başka bir bilgisayarda değiştiriliyor.",
    "requests.editLost":
      "Ofis bu talep üzerinde çalışmaya başladı, artık değiştirilemez.",
    "requests.editExpired": "Bu talep zaten işlendi.",

    "requests.fields.title": "Poliçe bilgileri",
    "requests.fields.hint": "Bildiklerinizi girin — gerisini ofis tamamlar.",
    "requests.fields.infoTitle": "Müşteri ve araç",
    "requests.groups.client": "Müşteri bilgileri",
    "requests.groups.car": "Araç bilgileri",
    "requests.groups.insurance": "Poliçe bilgileri",
    "requests.fields.country": "Ülke",
    "requests.fields.clientName": "Müşteri adı",
    "requests.fields.address": "Adres",
    "requests.fields.chassisNumber": "VIN (şasi numarası)",
    "requests.fields.carBrand": "Araç markası",
    "requests.fields.carModel": "Araç modeli",
    "requests.fields.color": "Renk",
    "requests.fields.message": "Mesaj",
    "requests.fields.carNumber": "Araç numarası",
    "requests.fields.policyNumber": "Poliçe numarası",
    "requests.fields.blancNumber": "Blank numarası",
    "requests.fields.duration": "Süre",
    "requests.fields.vehicleType": "Araç tipi",
    "requests.fields.startDate": "Başlangıç tarihi",
    "requests.fields.currency": "Para birimi",
    "requests.fields.notProvided": "verilmedi",
    "requests.fields.engineNumber": "Motor numarası",
    "requests.fields.carBrandOther": "Diğer marka (liste dışı)",
    "requests.fields.carModelOther": "Diğer model (liste dışı)",
    "requests.fields.vehicleTypeVolume":
      "Hacim/tonaj/koltuk sayısına göre araç türü",
    "requests.fields.engineCapacity": "Motor hacmi",
    "requests.fields.coupe": "Kasa tipi",
    "requests.fields.vehicleKind": "Araç türü",
    "requests.fields.seats": "Koltuk sayısı",
    "requests.fields.doors": "Kapı sayısı",
    "requests.fields.alarm": "Alarm",
    // Sabit açılır listelerin seçenek etiketleri. Değerler ofisin/portalın kendi
    // ifadeleri olarak kalır; yalnızca brokerin gördüğü etiket dile göre değişir.
    "requests.options.duration.days15": "15 gün",
    "requests.options.duration.month1": "1 ay",
    "requests.options.duration.months3": "3 ay",
    "requests.options.vehicleType.automobile": "Otomobil",
    "requests.options.vehicleType.motor": "Motosiklet",
    "requests.options.vehicleType.bus": "Otobüs",
    "requests.options.vehicleType.trailer": "Römork",
    "requests.options.alarm.yes": "Evet",
    "requests.options.alarm.no": "Hayır",
    "requests.options.otherMake": "Diğer ...",
    "requests.options.otherModel": "Diğer ...",
    "requests.options.volumeType.carsUpTo1200": "1200 cc'ye kadar otomobiller",
    "requests.options.volumeType.cars1201to1300": "1201–1300 cc otomobiller",
    "requests.options.volumeType.cars1301to1400": "1301–1400 cc otomobiller",
    "requests.options.volumeType.cars1401to1500": "1401–1500 cc otomobiller",
    "requests.options.volumeType.cars1501to1600": "1501–1600 cc otomobiller",
    "requests.options.volumeType.cars1601to1800": "1601–1800 cc otomobiller",
    "requests.options.volumeType.cars1801to2000": "1801–2000 cc otomobiller",
    "requests.options.volumeType.cars2001to2500": "2001–2500 cc otomobiller",
    "requests.options.volumeType.carsOver2501": "2501 cc üzeri otomobiller",
    "requests.options.volumeType.motorcyclesUpTo350":
      "350 cc'ye kadar motosiklet, moped",
    "requests.options.volumeType.motorcyclesOver350": "350 cc üzeri motosikletler",
    "requests.options.volumeType.trucksUpTo1_5":
      "1,5 tona kadar yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucks1_5To2_5":
      "1,5–2,5 ton yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucks2_5To3_5":
      "2,5–3,5 ton yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucks3_5To5": "3,5–5 ton yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucks5To10": "5–10 ton yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucks10To20": "10–20 ton yük kapasiteli kamyonlar",
    "requests.options.volumeType.trucksOver20":
      "20 ton üzeri yük kapasiteli kamyonlar",
    "requests.options.volumeType.tractorUnits": "Çeki düzeni olmayan çekiciler",
    "requests.options.volumeType.trailers": "Römorklar",
    "requests.options.volumeType.carsOver7BusesUpTo20":
      "7 koltuk üzeri otomobiller ve 20 koltuk'a kadar otobüsler",
    "requests.options.volumeType.buses20To40": "20–40 koltuklu otobüsler",
    "requests.options.volumeType.busesOver40": "40 koltuk üzeri otobüsler",
    "requests.options.volumeType.trolleybusesTrams": "Troleybüsler, tramvaylar",
    "requests.options.volumeType.constructionMachinery": "İnşaat makineleri",
    "requests.options.coupe.none": "- yok -",
    "requests.options.coupe.van": "Van",
    "requests.options.coupe.convertible": "Cabrio",
    "requests.options.coupe.hearse": "Cenaze aracı",
    "requests.options.coupe.estate": "Station wagon",
    "requests.options.coupe.coupe": "Coupe",
    "requests.options.coupe.limousine": "Limuzin",
    "requests.options.coupe.ambulance": "Ambulans",
    "requests.options.coupe.minivan": "Minivan",
    "requests.options.coupe.pickup": "Pickup",
    "requests.options.coupe.sedan": "Sedan",
    "requests.options.coupe.hatchback": "Hatchback",
    "requests.options.vehicleKind.carUpTo120": "120 kW'a kadar otomobil",
    "requests.options.vehicleKind.carOver120": "120 kW üzeri otomobil",
    "requests.options.vehicleKind.minibusesUpTo3_5":
      "3,5 tona kadar minibüs ve hafif kamyonlar",
    "requests.options.vehicleKind.mopedsMotorcyclesAtv":
      "Mopedler, motosikletler, ATV'ler",
    "requests.options.vehicleKind.luggageCampingTrailers":
      "Bagaj ve kamp römorkları",
    "requests.options.vehicleKind.trucks3_5To20": "3,5–20 ton kamyonlar",
    "requests.options.vehicleKind.trucksOver20": "20 ton üzeri kamyonlar",
    "requests.options.vehicleKind.tractorUnit": "Çeki düzeni olmayan çekici",
    "requests.options.vehicleKind.truckTrailersUpTo10":
      "10 tona kadar kamyon römorkları",
    "requests.options.vehicleKind.truckTrailersOver10":
      "10 ton üzeri kamyon römorkları",
    "requests.options.vehicleKind.busesUpTo20": "20 koltuk'a kadar otobüsler",
    "requests.options.vehicleKind.buses20To40": "20–40 koltuklu otobüsler",
    "requests.options.vehicleKind.busesOver40": "40 koltuk üzeri otobüsler",
    "requests.options.vehicleKind.trolleybuses": "Troleybüsler",
    "requests.options.vehicleKind.internalTransport": "Fabrika içi taşıma",
    "requests.options.vehicleKind.constructionAgriculture":
      "İnşaat ve tarım makineleri",
    "requests.mode.title": "Talep modu",
    "requests.mode.express": "Ekspres talep",
    "requests.mode.expressHint": "daha hızlı işlem",
    "requests.mode.expressShort": "Ekspres",
    "requests.mode.standard": "Standart talep",
    "requests.mode.standardHint": "daha yavaş işlem",
    "requests.mode.standardShort": "Standart",
    "requests.mode.hint":
      "Ekspres talep, ofisin ihtiyaç duyduğu araç bilgilerini ister ve önce işlenir. Standart talep yalnızca poliçe bilgilerini ve dosyaları ister; işlem daha uzun sürer.",
    "requests.mode.switchedExpress": "Yeni talepler Ekspres olarak gönderilecek.",
    "requests.mode.switchedStandard": "Yeni talepler Standart olarak gönderilecek.",
    "requests.subjectTemplate":
      "Süre: {duration}, Başlangıç tarihi: {startDate}, Blank numarası: {blancNumber}",

    "requests.form.subjectPreview": "Konu: {subject}",
    "requests.form.messagePlaceholder": "Ofise bir mesaj yazın…",
    "requests.form.required": "„{field}“ alanını doldurun.",
    "requests.form.requiredHint":
      "«*» işaretli alanlar zorunludur. Diğerleri isteğe bağlıdır — ne kadar çok doldurursanız ofis talebi o kadar hızlı işler.",
    "requests.form.optionalMark": "isteğe bağlı",
    "requests.form.countryPlaceholder": "Ülke seçin veya yazın…",
    "requests.form.countryNoMatch": "Eşleşen ülke yok.",
    "requests.form.countryToggle": "Ülkeleri göster",
    "requests.form.chooseMakeFirst": "Önce marka seçin.",
    "requests.form.carBrandPlaceholder": "Marka seçin veya yazın…",
    "requests.form.carBrandNoMatch": "Eşleşen marka yok.",
    "requests.form.carBrandToggle": "Markaları göster",
    "requests.form.carModelPlaceholder": "Önce marka seçin…",
    "requests.form.carModelNoMatch": "Eşleşen model yok.",
    "requests.form.carModelToggle": "Modelleri göster",
    "requests.form.colourPlaceholder": "Renk seçin veya yazın…",
    "requests.form.colourNoMatch": "Eşleşen renk yok.",
    "requests.form.colourToggle": "Renkleri göster",
    "requests.form.otherPlaceholder": "Tam adı yazın…",
    "requests.form.positiveNumber":
      "„{field}“ pozitif bir tam sayı olmalıdır.",
    "requests.form.blancInvalid": "Blank numarası pozitif bir tam sayı olmalıdır.",
    "requests.form.filesRequired": "En az bir dosya ekleyin.",
    "requests.form.files": "Dosyalar",
    "requests.form.dropTitle": "Dosyaları buraya bırakın",
    "requests.form.dropHint":
      "veya seçmek için tıklayın — PDF veya resim, en az {n}, en fazla {max}, her biri {size} MB",
    "requests.form.filesNote":
      "Ofis, araç tescil belgesi talep ediyor.",
    "requests.form.fileUnsupported":
      "Yalnızca PDF dosyaları ve resimler eklenebilir: {files}",
    "requests.form.save": "Değişiklikleri kaydet",
    "requests.form.saving": "Kaydediliyor…",
    "requests.form.removeFile": "Kaldır",
    "requests.form.fileTooBig": "„{name}“ {size} MB'dan büyük.",
    "requests.form.tooManyFiles": "En fazla {n} dosya ekleyebilirsiniz.",
    "requests.form.send": "Talebi gönder",
    "requests.form.sending": "Gönderiliyor…",
    "requests.form.sendPay": "Gönder ve ödeme al",
    "requests.form.payHint":
      "Müşterinin kart ödemesini şimdi almak için “Gönder ve ödeme al”ı seçin.",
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
    // Desktop\Scans klasöründen okunan tarama (src/scans.js): formu doldurulmaya hazır.
    "requests.form.scanTitle": "Bir tarama hazır",
    "requests.form.scanConfirm":
      "Tarama okundu ve talep formu hazır. Ekrandakiler gönderilmedi; taramadan yeni bir talep doldurulursa kaybolur.",
    "requests.form.scanYes": "Taramadan yeni talep doldur",
    "requests.form.scanFilled": "“{name}” taramasından.",
    "requests.form.scanCheck": "Şunları kontrol edin: {fields}",

    "requests.documents": "Belgeler",
    "requests.noDocuments": "Henüz belge yok.",
    "requests.emailPolicyNote":
      "Bu poliçe e-posta ile istendi. Bilgileri ve dosyaları aşağıda gösteriliyor.",
    "requests.emailPolicyGone": "Bu poliçe artık mevcut değil.",
    "requests.print": "Yazdır",
    "requests.printing": "Yazdırılıyor…",
    "requests.printed": "Yazıcıya gönderildi",
    "requests.printFailed": "Yazdırma başarısız: {reason}",
    "requests.zoomRequired":
      "Ölçeği açılan pencerede ayarlayın — kaydettiğinizde belge yazdırılır",
    "requests.zoomRequiredShort": "Ölçeği ayarlayın",
    "requests.zoomCancelled": "Yazdırılmadı — yazdırma ölçeği ayarlanmadı",
    "requests.noPrinter":
      "Bu bilgisayarda yazıcı yok. Ayarlar'dan bir yazıcı seçip tekrar deneyin.",
    "requests.printNoAnswer":
      "Yazıcı yanıt vermedi. Açık ve bağlı olduğundan emin olup tekrar deneyin.",
    "requests.printUnreadable": "Bu dosya yazdırılamıyor: {reason}",
    "requests.save": "Kaydet",
    "requests.saving": "Kaydediliyor…",
    "requests.saved": "Kaydedildi",
    "requests.savedTo": "{path} konumuna kaydedildi",
    "requests.saveFailed": "Kaydedilemedi: {reason}",
    "requests.saveUnavailable": "Bu sürümde kaydetme kullanılamıyor",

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

    // Ayarlar sekmesi (renderer/SettingsPage): bu bilgisayarın yazdırma ölçeği
    // ve tanılama dosyası (src/printZoom.js, src/diagnostics.js).
    "nav.settings": "Ayarlar",
    "settings.title": "Ayarlar",
    "settings.notAvailable": "Ayarlar bu sürümde kullanılamıyor.",
    "settings.loadFailed": "Ayarlar okunamadı: {reason}",
    "settings.requestsTitle": "Talepler",
    "settings.requestsHint":
      "Bu bilgisayarın ofisin onayladığı taleplerin dosyalarını nasıl işlediği.",
    "settings.autoPrint": "Onaylanan dosyaları otomatik yazdır",
    // Hesap şifresi (SettingsPage): buradan değiştirin veya ofisten isteyin.
    "settings.accountTitle": "Hesap şifresi",
    "settings.accountHint":
      "Kendi şifrenizi değiştirin veya mevcut şifreniz yoksa ofisten sizin için değiştirmesini isteyin.",
    "settings.changePasswordTitle": "Şifre değiştir",
    "settings.currentPassword": "Mevcut şifre",
    "settings.newPassword": "Yeni şifre",
    "settings.confirmPassword": "Şifreyi doğrula",
    "settings.changePasswordSubmit": "Şifreyi değiştir",
    "settings.passwordRequired": "Bir şifre girin.",
    "settings.passwordTooShort": "Şifre en az {n} karakter olmalıdır.",
    "settings.passwordMismatch": "İki şifre aynı değil.",
    "settings.passwordChanged": "Şifre değiştirildi.",
    "settings.passwordRequestTitle": "Ofisten şifre değişikliği iste",
    "settings.passwordRequestHint":
      "Yeni şifreyle ofise bir istek gönderin. Ofis onayladıktan sonra etkin olur.",
    "settings.passwordRequestSubmit": "İstek gönder",
    "settings.passwordRequested":
      "Şifre değişikliği istendi. Ofisin onaylaması gerekiyor.",
    "settings.passwordRequestStatus": "Şifre isteği",
    "settings.passwordRequestPending": "Ofisin onayı bekleniyor",
    "settings.passwordRequestRejected": "Ofis tarafından reddedildi",
    "settings.accountLoadFailed": "Hesap okunamadı: {reason}",
    "settings.autoPrintHint":
      "Talep onaylanır onaylanmaz yeni belgeler yazdırılır.",
    "settings.autoPrintOn": "Onaylanan dosyalar otomatik yazdırılacak.",
    "settings.autoPrintOff": "Onaylanan dosyalar otomatik yazdırılmayacak.",
    "settings.printTitle": "Yazdırma",
    "settings.printHint":
      "Bu bilgisayarın hangi yazıcıyı kullandığı ve ölçeği ayarlanmış belgeleri hangi oranda yazdırdığı.",
    "settings.printer": "Yazıcı",
    "settings.printerUnknown": "Yazıcı bulunamadı",
    "settings.printerDefault": "Sistem varsayılanı",
    "settings.printerDefaultNamed": "Sistem varsayılanı ({printer})",
    "settings.printerChosenHint": "Belgeler {printer} üzerine yazdırılır.",
    "settings.printerDefaultHint":
      "Belgeler Windows varsayılan yazıcısına ({printer}) yazdırılır.",
    "settings.printerMissing":
      "Kayıtlı yazıcı \"{printer}\" yüklü değil; bunun yerine varsayılan yazıcı kullanılıyor.",
    "settings.printerSetDone": "Belgeler {printer} üzerine yazdırılacak.",
    "settings.printerSetDefaultDone":
      "Belgeler Windows varsayılan yazıcısına yazdırılacak.",
    "settings.printerSetFailed": "Yazıcı değiştirilemedi: {reason}",
    "settings.printerStoreProblem": "Kayıtlı yazıcı okunamadı: {reason}",
    "settings.paper": "{width} × {height} mm kâğıt",
    "settings.paperLabel": "Kağıt",
    "settings.scanTitle": "Tarayıcı",
    "settings.scanHint":
      "Panodaki Tara düğmesi sayfayı bu tarayıcıdan alır. Otomatik, Windows'un bildirdiği ilk düz yataklı tarayıcıyı kullanır.",
    "settings.scanner": "Tarayıcı",
    "settings.scannerDefault": "Otomatik (ilk düz yataklı tarayıcı)",
    "settings.scannerNone": "Bu bilgisayarda tarayıcı bulunamadı",
    "settings.scannerChosenHint": "Tara düğmesi {scanner} üzerinden tarar.",
    "settings.scannerMissing":
      "Seçilen tarayıcı {scanner} bağlı değil; ilk düz yataklı tarayıcı kullanılır.",
    "settings.scannerSetDone": "Tara düğmesi {scanner} üzerinden tarayacak.",
    "settings.scannerSetDefaultDone": "Tara düğmesi ilk düz yataklı tarayıcıyı kullanacak.",
    "settings.scannerSetFailed": "Tarayıcı değiştirilemedi: {reason}",
    "settings.scannerStoreProblem": "Kayıtlı tarayıcı okunamadı: {reason}",
    "settings.scannerListProblem": "Tarayıcılar listelenemedi: {reason}",
    "settings.zoomNotSet": "Ayarlanmadı",
    "settings.zoomNotSetHint":
      "Bu bilgisayarda bir {label} belgesi ilk kez yazdırılırken sorulur.",
    "settings.zoomSetHint": "Bu bilgisayarda {label} için her yazdırmada kullanılır.",
    "settings.zoomSetHintMoved":
      "Bu bilgisayarda {label} için her yazdırmada kullanılır; merkezden {x} %, {y} % kaydırılmış.",
    "settings.zoomReset": "Ölçeği sıfırla",
    "settings.zoomResetConfirm":
      "{label} ölçeği sıfırlansın mı? Bir sonraki {label} yazdırması yeniden soracak.",
    "settings.zoomResetDone":
      "{label} ölçeği sıfırlandı. Bir sonraki yazdırma yeniden soracak.",
    "settings.zoomResetFailed": "Ölçek sıfırlanamadı: {reason}",
    "settings.zoomStoreProblem": "Kayıtlı ölçek okunamadı: {reason}",
    "settings.diagTitle": "Tanılama",
    "settings.diagHint":
      "Bu bilgisayarın günlüğü, yazıcı ayarları ve ölçek tek dosyada — parolanız veya belgeleriniz asla. Bir sorun olduğunda kendiliğinden yazılır; yazdırma ters gittiğinde en yenisini ofise gönderin.",
    "settings.diagCollect": "Şimdi tanılama topla",
    "settings.diagCollected": "Tanılama yazıldı: {file}",
    "settings.diagFailed": "Tanılama toplanamadı: {reason}",
    "settings.diagOpenFolder": "Klasörü göster",
    "settings.diagEmpty": "Henüz tanılama toplanmadı.",

    // Yazdırma ölçeği penceresi (renderer/ZoomPage, src/zoomWindow.js).
    "zoom.title": "Yazdırma ölçeği",
    "zoom.subtitle": "{label} · {file}",
    "zoom.level": "Ölçek",
    "zoom.hint":
      "Ölçeği ayarlayın (%50–150) ve sayfa kâğıda doğru oturana kadar sürükleyin, sonra Kaydet'e basın. İkisi de bu bilgisayarda {label} için her yazdırmada kullanılır.",
    "zoom.save": "Kaydet",
    "zoom.center": "Ortala",
    "zoom.centred": "Ortalanmış",
    "zoom.offset": "Kaydırma {x} %, {y} %",
    "zoom.previewFailed": "Önizleme yenilenemedi: {reason}",
    "zoom.saveFailed": "Ölçek kaydedilemedi: {reason}",
    "zoom.setupFailed": "Ölçek penceresi hazırlanamadı: {reason}",
    "zoom.notAvailable": "Yazdırma ölçeğini ayarlamak bu sürümde kullanılamıyor.",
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

// ---------------------------------------------------------------------------
// Preferences that belong to this computer, not to the login
// ---------------------------------------------------------------------------
// They are kept across logout (clearSession below does not remove them): the
// printer/auto-print belongs to the machine, and the request mode is the last
// choice the broker made here. Both are read without ever throwing - a storage
// that is full or blocked must not break a page.

const AUTO_PRINT_KEY = "autoPrintApproved";
const REQUEST_MODE_STORAGE_KEY = "requestMode";

/** Whether approved files are printed automatically on this computer. */
function autoPrintEnabled() {
  try {
    return localStorage.getItem(AUTO_PRINT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remember the auto-print choice (the Settings tab writes it). */
function setAutoPrintEnabled(enabled) {
  try {
    localStorage.setItem(AUTO_PRINT_KEY, enabled ? "1" : "0");
  } catch {
    // storage blocked: the switch still works for this session
  }
}

/** The mode a new request starts in: "express" (default) or "standard". */
function readRequestMode() {
  try {
    const value = String(localStorage.getItem(REQUEST_MODE_STORAGE_KEY) || "")
      .trim()
      .toLowerCase();
    return value === "standard" ? "standard" : "express";
  } catch {
    return "express";
  }
}

/** Remember the mode chosen on the board, or on a request's own form. */
function storeRequestMode(mode) {
  try {
    localStorage.setItem(
      REQUEST_MODE_STORAGE_KEY,
      mode === "standard" ? "standard" : "express"
    );
  } catch {
    // storage blocked: the form still switches for this session
  }
}

function clearSession() {
  // The price-visibility cache is per ACCOUNT (see renderer/appShell.js): another
  // login must not inherit whether the Bills tab existed for this one.
  let username = "";
  try {
    username = localStorage.getItem("username") || "";
  } catch {
    // storage blocked: there is no account to name the entry after
  }
  // Everything the login itself owns, plus what the account left behind on THIS
  // computer. None of it is a record (every row is read from the server with the
  // session's broker), but on a shared PC the next login would otherwise open the
  // History tab pre-filtered with the previous broker's account name and numbers,
  // and the Requests tab with their already-printed cards: HISTORY_STORAGE_KEY
  // (HistoryPage), PRINTED_KEY (requestPrint) and NOTIFICATION_BADGE_KEY
  // (appShell). Preferences that are not about a broker (lang,
  // autoPrintApproved, requestMode, the one-shot loginNotice) are kept.
  //
  // Each key is removed on its own: a storage that refuses (full, or blocked by
  // the OS) must never make logging out throw.
  const keys = [
    "token",
    "username",
    "role",
    "brokerId",
    `hidePrices:${username}`,
    "historySearch",
    "printedDocuments",
    "notificationsUnread",
    "requestsView",
  ];
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      // storage blocked: the entry stays, and the pages re-read the server
    }
  }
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
  if (isLoggedIn()) {
    identifyClient();
    return true;
  }
  redirectToLogin("sessionExpired");
  return false;
}

// Tell the main process who is using this window. It goes into a diagnostics
// bundle, so the office knows whose computer the file came from - a name, never
// the password or the token (the token never leaves this renderer).
function identifyClient() {
  try {
    if (window.bridge && typeof window.bridge.Identify === "function") {
      window.bridge.Identify(getUsername(), getRole());
    }
  } catch {
    // the bundle simply says less
  }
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
  "Account deleted": "err.deletedAccount",
  "Account is pending admin approval": "err.pendingApproval",
  "Username already exists": "err.usernameTaken",
  "Too many registrations from this computer. Try again later.":
    "err.registrationRateLimit",
  "Email is not valid": "register.emailInvalid",
  "Username must be at least 2 characters": "err.usernameShape",
  "Username must be one word of at most 45 characters": "err.usernameShape",
  "The broker name must be 100 characters or fewer": "err.brokerNameTooLong",
  "Access Denied: unknown role": "err.notBrokerRole",
  "Unauthorized: invalid or expired token": "sessionExpired",
  "Unauthorized: missing token": "sessionExpired",
  Unauthorized: "sessionExpired",
  "Forbidden: insufficient permissions": "accessDenied",
  Forbidden: "accessDenied",
  "Forbidden: this account is not linked to a broker": "login.brokerUnlinked",
  "This request has been moved to permanent storage": "requests.archivedTitle",
  "Only an approved request can be finished": "requests.finishFailed",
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
      // The server's machine-readable reason (e.g. "archived"), and the payload
      // that goes with it: the request page tells an archived request from a
      // missing one by these, not by the English text.
      error.code = data.code || null;
      error.data = data;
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
