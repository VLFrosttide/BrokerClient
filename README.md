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

## Layout

| Path | What it is |
|---|---|
| `src/main.js` | the window, the page allow‑list, the IPC bridge, server diagnostics |
| `src/print.js` | silent printing (temp file → off‑screen window → default printer) |
| `src/loginStore.js` | "Remember login details": the encrypted credentials record |
| `renderer/LoginPage/` | the login form (from the office client, minus the branch) |
| `renderer/RequestsPage/` | the Requests tab: cards, search, new request, details |
| `renderer/common.js` | i18n (BG/EN/TR), `api()`, session, password toggle, toasts |
| `renderer/dateField.js` | the employee client's dd/mm/yyyy date field + calendar (same file) |
| `renderer/requestFields.js` | the request form model: fields, validation, subject, body |
| `renderer/requestsSearch.js` | the search rules (pure, tested) |
| `renderer/requestsStatus.js` | which block a card goes in, how it is badged (pure) |
| `renderer/documents.js` | file icons, sizes, and which documents a print still owes |
| `renderer/realtime.js` | the WebSocket that says "this request changed" |

## Login

A broker signs in with their role‑3 account; the form is the office client's,
minus the branch. **Remember login details** (under the password field) keeps the
username and password for the next launch: the window hands them to the main
process, which encrypts them with Electron's `safeStorage` (DPAPI on Windows,
tied to the Windows account) in `userData/login.json` and nothing else. The
password is therefore never in `localStorage` and never in clear text on the
disk, and another Windows user of the same computer cannot decrypt the record.
The record is only written after a successful login, and clearing the box forgets
it immediately (`src/loginStore.js`, tested in
`test/client/loginStore.test.cjs`).

## The new-request form

* **Required:** car number, Blanc number, duration, vehicle type, start date and
  **at least one file**. Everything else is optional.
* **Client and vehicle** (optional): client name, address, chassis number, car
  brand, color. They are written into the request's `body` as a labelled block
  under a fixed `[Broker info]` marker (fixed English keys, never translated),
  because the request table has no columns for them. The office client parses
  that block for its own panels, and the raw payload also carries the same keys
  as top-level fields, so a server that stores them later needs no change here.
* **Files** are a drop area (drag & drop, or click to choose): up to 5, 10 MB
  each. With no connection a request is kept locally and retried; if it is too
  large to keep, the broker is told instead of being promised a delivery.
* **The subject is composed**, never typed:
  `Срок: 1 месец, Начална дата: 01/12/2026, Бланка номер: 174505`
  (`requests.subjectTemplate` per language), and previewed live on the form.
* **Start date** is the employee client's own dd/mm/yyyy field with its calendar
  (`dateField.js`), not a native date input.
* The message is the last field and is optional; there is no policy number or
  currency - the office fills those in when it creates the insurance.

## The Requests tab

* The search bar behaves like the office client's email‑card search: every word
  must occur somewhere in the card, in any order; blank shows everything.
* **Awaiting approval** cards are low priority: dimmed, dashed and parked under
  their own heading.
* **Approved** cards show the documents with an icon, their name and size.
* A card with a newer message from the office is badged as such and shows the
  text.
* Clicking a document prints it **silently** on the default printer; the row
  reports *printing / printed / failed*, because nothing else would.
* **Print approved files automatically** (header switch) prints new documents as
  soon as a request is approved — once per document and per computer, and only
  after the printer actually accepted the job, so a failed print is retried.
* A request that cannot be sent (no connection) is kept locally with its
  `clientMessageId` and retried; the server treats a repeat as the same request,
  so nothing is duplicated and nothing is lost.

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

