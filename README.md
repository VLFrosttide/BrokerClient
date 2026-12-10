# BrokerClient

The broker's own desktop client. A broker signs in with their existing
role‑3 account and works with **requests**: they send one to the office, watch
it move from *awaiting approval* to *approved*, and print the documents the
office attaches to it.

It is a separate application on purpose. Brokers must not have the office
client (payroll, expenses, employees, other brokers' data), and the office client
must not have to grow a second permission model. The two exchange data through
the server only:

```
Broker (BrokerClient)  ──POST /client/requests──▶  InsuranceServer  ──▶  MySQL
                                                     │  ▲
                          WebSocket "request_updated"│  │ GET /requests, POST /requests/:id/reply
                                                     ▼  │
                                        Office (Insurance client, dashboard)
```

A request is written to the database **before** anybody is notified, so an
employee who is offline, or whose client crashes, cannot lose it. Approving a
request means creating its policy on the office side: the server marks the
request approved in the same transaction and stores the files the employee
dropped on the form as the request's documents.

**A request is leased while somebody is changing it.** Opening a pending card
takes a short lease on it (three minutes, renewed while the page is open, given
back when it closes), so the office's dashboard shows "the broker is editing
this" instead of handing the same request to an employee whose work would then be
rewritten. The office takes the same lease when it opens the add-insurance form,
and a pending card then opens read-only, with the reason. A lease always runs out
on its own, so a crashed client cannot block a request for ever.

That lease is also the answer to two awkward moments:

* **A pending request can still be corrected** — as long as no employee has
  started on it. Opening the card shows the form prefilled with what was sent
  (`PUT /client/requests/:id`); saving puts the corrected details back in the
  office queue as the SAME request, and adds no message to the conversation.
* **A request the office is working on cannot be deleted.** The server refuses
  and the card says why: an employee may be halfway through the policy that
  answers it. Once their lease is given back (or runs out) the delete works. A
  deletion only FLAGS the row either way, so the office's history keeps the
  policy and the conversation.


Brokers who do **not** use this client keep emailing the office; that path is
untouched (unread‑email cards).

## Running

```bash
npm install
npm start          # the app (Electron)
npm test           # the Node suite (renderer helpers, CSP)
```

The API host is defined in exactly one place: `src/config.js` (`API_DOMAIN`).
`src/main.js` derives the window's navigation allow‑list and passes the host to
the renderer through `renderer/preload.js`. The Content‑Security‑Policy is a
`<meta>` tag in each page (a `file://` window gets no headers); `npm test` fails
if it disagrees with `config.js`.

The window's title is **`Broker Client v<version>`**, built in `src/main.js` from
`package.json`'s `version`, and it never changes: the pages set their own
`document.title`, but the main process refuses to let one rename the window
(`page-title-updated`), so the title bar and the taskbar always say which build is
running - which is what a broker needs when they call the office about an update
(`test/client/windowTitle.test.cjs` keeps it that way).

## Layout

| Path | What it is |
|---|---|
| `src/main.js` | the window (titled `Broker Client v<version>`, always), the page allow‑list, the IPC bridge, server diagnostics |
| `src/print.js` | silent printing (temp file → off‑screen window → default printer) |
| `src/xlsx.js` | the Excel export: a `.xlsx` written without a dependency (ZIP + workbook parts, tested) |
| `src/loginStore.js` | "Remember login details": the encrypted credentials record |
| `renderer/LoginPage/` | the login form (from the office client, minus the branch) |
| `renderer/RegisterPage/` | broker self-registration (username, password, email, typed broker name, price visibility, sub-broker) |
| `renderer/registration.js` | the registration rules and the `POST /userreg` payload (pure, tested) |
| `renderer/appShell.js` | the tab pills every page draws (Requests / History / Bills / Notifications) |
| `renderer/RequestsPage/` | the Requests board: cards, search, delete, printing |
| `renderer/HistoryPage/` | the policies this broker sold: filters, table, totals, no currency |
| `renderer/BillsPage/` | the bills of the closed periods and the balance they are settled against (no prices, no tab) |
| `renderer/historyFilters.js` | the History filters, sorting and the query it sends - filters only, never a broker (pure, tested) |
| `renderer/money.js` | money is euros: the one formatter every page uses (pure, tested) |
| `renderer/RequestPage/` | one request on its own page: the conversation, the files, the reply and the form (new request, or a rejection being corrected) |
| `renderer/common.js` | i18n (BG/EN/TR), `api()`, session, password toggle, toasts, the confirm dialog |
| `renderer/dateField.js` | the employee client's dd/mm/yyyy date field + calendar (same file) |
| `renderer/requestFields.js` | the request form model: fields, validation, subject, body |
| `renderer/requestsSearch.js` | the search rules (pure, tested) |
| `renderer/requestsStatus.js` | which block a card goes in, how it is badged, and the two hours a rejection stays correctable (pure) |
| `renderer/requestView.js` | how a request is shown on both pages: badges, facts, printable document rows |
| `renderer/requestPrint.js` | printing a document, and what this computer already printed |
| `renderer/requestQueue.js` | requests kept while the connection is down (pure, tested) |
| `renderer/pageHandoff.js` | what travels between the two pages: the request id and a toast (pure, tested) |
| `renderer/documents.js` | file icons, sizes, and which documents a print still owes |
| `renderer/realtime.js` | the WebSocket that says "this request changed" |

## Login

A broker signs in with their role‑3 account; the form is the office client's,
minus the branch. **Remember login details** (under the password field) keeps the
username and password for the next launch: the window hands them to the main
process, which encrypts them with Electron's `safeStorage` (DPAPI on Windows,
tied to the Windows account) in `userData/login.json` and nothing else. Only the
asynchronous API is used, so the main process never blocks on the OS key store
and a rotated key re-encrypts the record instead of orphaning it. The password is
therefore never in `localStorage` and never in clear text on the disk, and
another Windows user of the same computer cannot decrypt the record. The record
is only written after a successful login, and clearing the box forgets it
immediately (`src/loginStore.js`, tested in `test/client/loginStore.test.cjs`).

## Registration

A broker account is not created by the office alone: the login form carries a
**Register** button that opens `renderer/RegisterPage/`, and anyone may submit an
account there. What the form sends is a **request** - `POST /userreg` stores the
account as `Status = 'pending'`, and only an admin's approval makes it usable
(`POST /admin/users/:username/approve`). Until then the login form refuses it with
"this account is waiting for approval".

* **The broker is typed by hand, never picked from a list.** The brokers we work
  with are a business secret, so the client downloads no broker list and the
  server never answers "does this broker exist?" - every typed name gets the same
  answer. `RequestedBrokerName` is stored on the account for the office.
* **Approval links, it never creates.** The admin's approval matches the typed
  name against the existing, non-deleted brokers (case and extra spaces
  ignored) and links the account to that broker. A name that matches nothing is
  refused (`422`, `broker_not_found`) and the account stays pending - the office
  adds the broker in the Brokers tab first. The admin can also pass a `brokerId`
  to link a broker whose name differs from what was typed. `GET /admin/users`
  returns the typed name plus `RequestedBrokerMatch`, so the office sees the
  match (or the mismatch) before approving.

Two options are chosen at registration, and the form spells out what each one
means:

| Option | Effect |
|---|---|
| **Show prices** (ticked by default) | Unticked, the broker works without prices: `brokers.HidePrices` is set, so the client shows no price columns, no price list, **and no bills/balance tab either**. Bills and balances are therefore invisible to that broker - on purpose. |
| **Sub-broker** | Marks the broker as working under another broker (`brokers.IsSubBroker`, and the office sets `ParentBrokerId`). The office then sets up the price list the sub-broker works with; until it is set up the sub-broker also works with hidden prices. |

Both options are applied to the **broker** row only for its **first** account:
an employee registering later cannot flip the broker's price visibility or
sub-broker flag. An admin can change both at any time (`PATCH /brokers/:id`), and
the client learns the current state from `GET /account` (`hidePrices`,
`canSeePrices`, `isSubBroker`, `isBrokerOwner`, `brokerName`, `brokerCode`).

**Owner accounts** are a tag an admin puts on the account
(`users.IsBrokerOwner`, settable through `PATCH /admin/users/:username` or the
approval body). Any account of a broker can carry it - several may - and it can
be taken away again. Only an owner will manage the broker's other accounts (the
Team tab); the tag is never granted by registering. Approval grants it by default
to the first account of a broker that has no owner yet.

Registration is rate-limited per source IP (five submissions in ten minutes), and
a broker whose answer never arrived is never retried automatically: the account
may already exist, so the form tells the broker to try again and explains what a
duplicate username means.

## The new-request form

The form is laid out like the employee client's add-insurance form
(`Insurance/renderer/AddInsurance/`), so a broker and the employee answering the
request look at it the same way: **one grid of fields, the attachment drop area
under it, then the broker's own message at the bottom**, and the buttons last.
There are no section cards - the fields are simply read top to bottom, client and
vehicle first and then the policy details.

* **Required:** car number, Blanc number, duration, vehicle type, start date and
  **at least one file**. Everything else is optional.
* **Client and vehicle** (optional): client name, address, chassis number, car
  brand, color. They are written into the request's `body` as a labelled block
  under a fixed `[Broker info]` marker (fixed English keys, never translated),
  because the request table has no columns for them. The office client parses
  that block for its own panels, and the raw payload also carries the same keys
  as top-level fields, so a server that stores them later needs no change here.
* **Files** are a drop area (drag & drop, or click to choose): up to 5, 10 MB
  each, and only **PDFs and pictures** — the picker is filtered and a dropped
  file is checked against the same rule, because a filter is only a hint to the
  dialog. With no connection a request is kept locally and retried; if it is too
  large to keep, the broker is told instead of being promised a delivery.
* **The subject is composed**, never typed:
  `Срок: 1 месец, Начална дата: 01/12/2026, Бланка номер: 174505`
  (`requests.subjectTemplate` per language), and previewed live on the form.
* **Start date** is the employee client's own dd/mm/yyyy field with its calendar
  (`dateField.js`), not a native date input.
* **Message** (optional) is the last box on the form, under the files, where the
  employee client puts its own reply. It travels in the `body` under the
  `[Broker info]` block, so the office reads it as the request's opening message
  (`requestMessageText` takes it back out), and its line breaks are kept. A
  correction puts the words the request was sent with back in the box, so sending
  it again never drops the note. When the box and the optional client and vehicle
  facts are all empty, the composed subject is sent as the `body` so the office
  never receives an empty request. There is no policy number or currency either -
  the office fills those in when it creates the insurance.

## The Requests tab

The board only **lists**. A click on a card opens that request on **its own page**
(`renderer/RequestPage/`), the way the office client opens a card in its
add‑insurance form; "New request" opens the same page, empty.

* The search bar behaves like the office client's email‑card search: every word
  must occur somewhere in the card, in any order; blank shows everything.
* **The board lists every login's requests.** A broker's requests belong to the
  broker, not to one account, so a card created by a colleague says so next to its
  time ("by ivan.p") and the creator is part of what the search looks at. Narrowing
  a list by who wrote it is the History tab's filter (below), not a filter of this
  board: the board is where the work is, not where it is counted.
* A card carries the status, the title, the facts the broker sent and the
  office's newest words — deliberately nothing else: the *new message from the
  office* pill is on the request's own page, not on the card, and the card's
  spacing is kept tight so more requests fit on the screen.
* **Awaiting approval** cards are low priority: dimmed, dashed and parked under
  their own heading.
* **A pending request can still be corrected** while no employee has started on
  it: its page opens with the form filled in, the button says *Save changes*, and
  saving rewrites the same request in the office queue. A card the office is
  working on says so and opens read-only ("The office is working on this
  request") — the lease in the server decides, so nobody changes details that are
  being used right now.
* **Approved** cards show the documents with an icon, their name and size.
* **Rejected is not final.** For two hours after the office's answer the request
  page opens **with the form**: everything the broker sent is filled in, and
  sending it again puts the **same** request back in the office queue as
  *awaiting approval* — one card for the office, with the whole conversation.
  The page shows why it was rejected and how long is left.
* **Attachments can be replaced.** The files the request already carries are
  listed in the form with a small **✕ on hover** (and on keyboard focus): that
  takes the file off, and new ones can be dropped in the same place. The request
  is only changed when it is sent again — leaving the page throws nothing away —
  and the office's own attachments can never be removed by the broker.
* After those two hours the request is **expired**: its card moves to a dimmed
  *Expired* block at the bottom, and its page loses the form (read‑only, with the
  conversation and the reply box). A message from either side — the reply box, or
  the office writing — makes it live again and starts another two hours. The
  server deletes expired requests (and their files) in a daily clean‑up; an open
  page drops the request when the server says it is gone.
* The **✕ in the corner of every card** deletes the request after a confirmation
  dialog (the request page has the same action). It disappears from this list
  **and** from the employee dashboard, which is told by the server; the row itself
  is only flagged, so the office keeps the history of an approved request and its
  policy. A request an employee is filling in **cannot** be deleted: the server
  refuses and the broker is told to try again once they finish.
* A card with a newer message from the office is badged as such and shows the
  text.
* Clicking a document prints it **silently** on the default printer; the row
  reports *printing / printed / failed*, because nothing else would.
* **Print approved files automatically** (header switch) prints new documents as
  soon as a request is approved — once per document and per computer, and only
  after the printer actually accepted the job, so a failed print is retried.
* A request that cannot be sent (no connection) is kept locally with its
  `clientMessageId` and retried by the board; the server treats a repeat as the
  same request, so nothing is duplicated and nothing is lost. A *correction* is
  never queued (it targets an existing request and may run out of time in the
  queue): the broker is told nothing was sent and simply tries again.
* Leaving the form with anything typed or attached asks first, and the update
  banner refuses to restart the app over an unsent draft.

## The History tab

`renderer/HistoryPage/` lists the policies **this broker** sold - the same screen
the office has under "Insurances by date", with the broker already filled in. One
field is the client's own: **"Requested by"** filters by the login that asked for
the policy (the office's screen filters by who *wrote* it instead - see below).

* **Filters**: one day, or a period (From / To, this month by default), the
  account that requested the policy, policy number, blanc number, car number, kind,
  payment type and "annulled only". Text matches are partial, so a fragment of a
  number or a name is enough. The last search is remembered (`localStorage`), so
  coming back to the tab does not start over.
* **"Requested by"** filters the list by the account that ASKED for the policy:
  the login of this broker that sent the request the office answered
  (`broker_requests.CreatedBy`), tied to the policy by the blanc number the office
  stores on the request when it approves it with a policy. It is deliberately
  **not** the policy's `Author` column - that one is the OFFICE account that saved
  the policy, which is what the office's own "Insurances by date" screen asks. The
  server answers the filter (`GET /client/insurances?author=`), so the totals under
  the table describe exactly the rows above them; a policy nobody requested (a
  walk-in, an emailed one) cannot be attributed to an account, so it drops out
  while the filter is on. Enter, or picking a suggestion, runs the search, and a
  suggestion is only ever one of THIS broker's accounts: the list comes back with
  the rows (`authors`), read with the session's broker id, so another broker's
  logins can never appear in it. `historyAuthorSuggestions` in
  `renderer/historyFilters.js` (pure, tested) tidies that list; the join lives in
  `Requests/TierEndpoints.js` on the server, and a server that is too old to send
  the list leaves the field disabled with an explanation instead of silently
  ignoring what is typed.
* **The three date fields are the employee client's own** dd/mm/yyyy field with
  its calendar (`renderer/dateField.js`, the one the new-request form uses) -
  never a native date input, which Chromium paints in the operating system's
  order (MM/DD/YYYY on a machine set up that way, while a broker reads the day
  first on every other screen). Picking a day in the calendar starts the search
  by itself; typing a day and pressing Enter does the same, and a day that is not
  a real date puts the last good value back.
* **The table** is sorted by clicking a column header (date, policy, blanc, car,
  kind, price, payment, status); an annulled policy stays in the list, tinted, so
  it is never mistaken for a live one. Under it: how many policies the search
  found and their total. The page has no heading and no Refresh button: the
  filters are the top of the tab, the table takes the rest of the window and
  scrolls inside itself (with its header row pinned), so the total summary is
  always on screen and the page itself never scrolls.
* **Excel export** (beside Clear and Search) saves the table it is showing — the
  same columns, the same order, the same total underneath — as a real `.xlsx`:
  the broker picks the file with the Windows save dialog. Nothing is sent to the
  server; the rows already on screen are written by `src/xlsx.js`, which builds
  the workbook (a ZIP of the minimum XML parts, deflate + CRC‑32 by hand, no
  dependency) in the main process because a sandboxed window cannot save a file.
  A day goes in as a real date and a price as a real number, so the column adds
  up in Excel exactly as it adds up on screen; a hidden‑prices account gets the
  same table without the price column, as it does on screen.
* **Euros only.** Brokers work in EUR, so the table has no currency column and no
  currency filter: amounts are printed by `renderer/money.js` (`€1 234,50`). The
  server adds up the EUR rows and reports any row in another currency separately
  instead of folding it into a total that would be wrong.
* **The scope is the session, and nothing else.** `GET /client/insurances` reads
  the broker from `users.BrokerId`; a `brokerId` or `broker` in the query is
  ignored. The client never sends one: `renderer/historyFilters.js` builds the
  query from the filters alone, `test/client/historyScoping.test.cjs` fails if the
  page ever calls another route or mentions a broker id, and
  `Test/clientInsurancesScope.test.cjs` on the server proves over real HTTP that a
  hand-typed `?brokerId=` changes nothing. The "Requested by" filter is inside that
  scope too: the server matches the requests of THIS broker (`br.BrokerId = ?` from
  the session) and the suggestions it returns are read the same way, so no other
  broker's account can be filtered on or even offered.
* **Without prices** (the account registered with "show prices" off, or a
  sub-broker whose price list is not set up yet) the price column is not drawn at
  all - in the table and in the export alike - and the totals show only the
  count. Bills and balance are not offered to such an account at all.

The tabs themselves come from `renderer/appShell.js`: the same pills on every
page (the request page keeps its own Back button instead - a half-written request
must not be abandoned by a stray click on a tab). The **Bills** pill is the one tab
that is not drawn for everybody: it exists only for an account that sees prices
(`brokers.HidePrices`), so a broker who registered without prices - or a
sub-broker whose price list is not set up yet - never sees it, exactly as the
README says under Registration. The tabs are drawn before any page has asked the
server anything, so `renderer/appShell.js` remembers the answer per account
(`hidePrices:<username>` in `localStorage`): the History page refreshes it from
`GET /client/insurances`, the Bills page from `GET /account`, and a computer that
has never been told asks `/account` once and redraws the pills. The cache is
dropped on logout, so another login never inherits it.

## The Bills tab

`renderer/BillsPage/` is what the broker **owes**: the bills of the payment
periods the office closed (two weeks each, `Requests/BrokerBills.js` on the
server), and the balance those bills are settled against.

* **Two reads, both scoped by the server.** `GET /account` gives the account its
  own broker link (`users.BrokerId`) and its price visibility; `GET
  /brokers/:id/bills` gives that broker's bills newest first with the outstanding
  total, the balance and the period the office last closed. The id comes from the
  session - the page never lets the broker type one - and the endpoint refuses any
  other broker for a broker-linked login, so a colleague's bills are out of reach
  even by hand.
* **The figures** at the top: what is outstanding (with how many periods), the
  balance, and when the next period ends. Under them the list: the period, how
  many policies it covers (and how many were annulled), the charges, the refund
  from annulments in that period, the amount to pay and whether it is paid - a
  paid period is dimmed, so the unpaid ones are what the eye lands on. A bill the
  office adjusted keeps its new amount and says what it was, and one that carried
  a balance over says how much.
* **Euros only**, printed by `renderer/money.js` (`€1 234,50`); bills are never in
  another currency, so nothing asks for one.
* **Read-only, on purpose.** Paying a bill records money on the broker's balance,
  which is the office's job (`POST /brokers/:id/bills/pay` belongs to its own
  screens), so nothing here writes anything: a broker reads, and asks the office
  about a figure they doubt. While `BILLING_ENABLED` is off on the server the
  figures are still shown and the page says plainly that nothing new is billed
  yet.
* **Without prices** the page refuses politely (it says prices are hidden for the
  account) - the tab is not drawn for such an account in the first place, so this
  is only what a hand-typed URL meets.
* The page reads again when the window comes back from the background, so a period
  the office closed meanwhile is there without reopening the tab. Like History it
  is a fixed frame: the figures keep their height, the list fills the rest and
  scrolls inside itself.

## The Notifications tab

`renderer/NotificationsPage/` shows what the **office** sent to this account: a
title, the message, when it arrived and whether it is important. It is the
broker's side of the office's `Notifications` tab (`/office/notifications` on the
server): there is nothing to answer, but a card the broker does not want to keep
can be deleted.

* **The list is the server's.** `GET /client/notifications` returns the
  notifications delivered to the signed-in ACCOUNT (never to a colleague at the
  same broker) plus an `unreadCount`. The page reads it on load, on every
  reconnect of the socket, when the tab becomes visible and every minute, so a
  notification sent while the client was closed is there the moment it opens.
* **A push is only a shortcut.** `notification_new` arrives on the same socket
  the requests board uses and paints the card immediately; if it is missed
  nothing is lost, because the row is already in the database.
* **Reading a card** marks it seen (`POST /client/notifications/:id/seen`). The
  card is painted as read first and the request follows, so the click always
  feels immediate; a failure puts it back to unread. *Mark all as read* does the
  same for every unread card.
* **The ✕ on a card deletes it** (`DELETE /client/notifications/:id`), after a
  confirmation in the app's own colours. The delete is the ACCOUNT's: the server
  stamps only this account's delivery row (`broker_notification_deliveries
  .HiddenAt`), so a colleague at the same broker still sees the announcement and
  the office keeps its record of who received it and what was mailed. A card the
  broker deleted never comes back - not on the next refresh, not after a
  restart - and it stops counting towards the unread badge. Like the read state,
  the card leaves the list first and the list is read again afterwards: a server
  that refused puts the card back and the broker is told, instead of the page
  pretending it is gone.
* **The pill carries the count**: `renderBrokerNav(host, key, { notifications })`
  draws the unread badge, and `appShell.js` remembers the last count in
  `localStorage` so the badge is also there on the other tabs of the window (the
  window loads one page at a time, so the count cannot live in memory).

## Languages

Bulgarian (default), English and Turkish, in the header and on the login form.
`renderer/common.js` holds the three dictionaries; `setLang()` re‑translates the
static markup and the pages re‑render what they build themselves.

## Related repositories

* `../InsuranceServer` — the API (`/client/requests`, `/requests`, WebSocket).
* `../Insurance` — the office client (the request cards on its dashboard).

## Building and publishing

`npm run build` only builds; nothing is published locally unless a CI tag is
present, so it is the safe command for producing an installer
(`dist/Broker Setup <version>.exe`). 
`npm run dist` is `electron-builder --publish always`: it builds **and** creates the GitHub
release, which needs a token with write access to the repository.

`electron-builder` reads `GH_TOKEN` (or `GITHUB_TOKEN`) from the environment:

