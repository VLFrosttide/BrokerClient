# BrokerClient

Electron desktop client for brokers: sign in with a broker account, send policy
requests to the office, follow their status, and print the documents the office
attaches to them.

The UI is Bulgarian (default), English and Turkish.

## Requirements

- Node.js and npm.
- Windows: the installer is an NSIS package; documents are printed silently on
  the printer chosen in Settings (the Windows default printer unless the broker
  picks another; see [Printing](#printing)).

## Commands

```bash
npm install      # install dependencies
npm start        # run the app (Electron)
npm test         # run the test suite
npm run pack     # unpacked build into dist/ (no installer)
npm run build    # build the installer, publish nothing
npm run dist     # build and publish the GitHub release
```

## Releasing

1. Bump `version` in `package.json`.
2. Export a token that has `contents: write` on this repository as `GH_TOKEN`,
   then run `npm run dist`.

`npm run dist` runs `scripts/ensure-github-release.mjs` before electron-builder:
the script creates the published GitHub release (and its `v<version>` tag) for the
current version, then electron-builder uploads the installer, its blockmap and
`latest.yml` into that release.

Creating the release first is what keeps publishing reliable. electron-builder 26
creates one GitHub publisher per artifact and stores it in its cache *after* an
await, so the installer and the blockmap can end up with two publishers that both
try to create the same release. GitHub rejects the second request with
`422 Published releases must have a valid tag`, the run dies half way and the
release is left without `latest.yml` - which silently breaks auto-update. With the
release already in place, both publishers find it and only upload files.

`npm run build` builds the same installer without publishing anything.

## Tests

`npm test` runs `test/run-all.cjs`, which executes every `test/client/*.test.cjs`
in sequence and stops at the first failure. Plain Node, no framework: each file
prints `PASS`/`FAIL` lines and exits non-zero on failure. A filter narrows the
run to matching paths:

```bash
node test/run-all.cjs status
```

The tests load the real renderer files in a `vm`, so the code that ships is the
code that is tested.

## Request modes

The Requests board's header switch chooses how a **new** request is sent:

* **Експресна заявка / Express request** asks for everything the Bulins vehicle
  form needs - VIN, engine number, make, model, vehicle type by volume, engine
  capacity, coupe, vehicle kind, colour, seats, doors and the alarm - and
  requires the fields Bulins itself requires. The office can issue the policy
  immediately.
* **Обикновена заявка / Standard request** asks only for the policy details
  (car number, blanc, duration, vehicle type, start date) and the files. The
  office fills in the rest, which takes longer.

The switch is remembered on this computer (`requestMode` in `localStorage`) and
is kept across logout. A request keeps the mode it was sent with: it travels as
`Mode: express|standard` at the end of the request body, and the office sees a
chip on the card and in the details panel. The request's own page has the switch
only while the request is new and has not been sent yet; an already sent request
shows a read-only chip of the mode it was sent with. Switching a new request from
Express to Standard asks first, because the client/vehicle facts typed there
would not be sent.

The make/model/colour/vehicle-type lists are copied from the Bulins portal into
`renderer/requestVehicleData.js` (529 makes, each with its own models, 203
colours, 25 volume types, 12 coupes, 16 vehicle kinds). They are generated, never
edited by hand:

```powershell
node scripts/build-vehicle-data.mjs --capture <page.json>
```

The capture is a saved `VehicleStep.isc` page (`%APPDATA%/Insurance/bulins-captures`
on the office machine); the models are read from Bulins' own public
`CommonAjax/GetVehicleModels.isc` endpoint. The endpoint is rate limited, so the
script caches its progress in `scripts/.vehicle-models-cache.json` and can be run
in batches. Re-run it when the portal changes its lists.

## Scans folder

A scan becomes a request: the picture is read, its paper copy is printed on the
printer chosen in Settings, and the request form is filled in from it - with the
printed page attached. A scan arrives one of two ways: the **Scan** button on
the Requests board (next to **New request**) takes one page from the flatbed at
200 dpi (`src/scans.js` -> `scanFlatbedInto`, the Windows scanner API with a
direct-WIA fallback for scanners that only WIA sees), or the broker's own
scanner writes a picture into `Desktop\Scans`. Both land in that folder, and the
watcher reads them the same.

The reader is the office client's walk-in kiosk reader, ported whole because it
was tuned on these certificates: the page is turned the right way up (the QR
code it prints, or the certificate's own words when the code cannot be read),
cut to its outline and split into its two panels (`src/scanOrient.js`,
`src/scanSplit.js`), each panel is read by the OCR engine built into Windows
(`Windows.Media.Ocr`, Turkish pack, `src/scans.js`) and its words are placed into
the printed grid (`src/scanPanels.js`, `src/scanPrepare.js`).

**What the request carries is the page that was printed**: the scan turned
upright and trimmed to the certificate's outline (a JPEG under the scan's own
name, `scan-<time>.jpg`). Only a scan with nothing to straighten - a PDF, a
picture with no outline - travels as its own file.

What the certificate gives the form (`renderer/requestScanFill.js`):

| The certificate | The form |
| --- | --- |
| (E) ŞASE NO - the VIN | Шаси / VIN (`chassisNumber`) |
| (A) PLAKA - the plate | Регистрационен номер (`carNumber`) |
| (P.5) MOTOR NO | Номер на двигател (`engineNumber`) |
| (D.1) MARKASI, (D.2) TİPİ | Марка and Модел, by the portal's own lists - a make or model the list does not know goes to „Друга ...“ / „Друг ...“ with the scanned name beside it |
| (R) RENGİ | Цвят - the colour the reader translated to Bulgarian, chosen from the portal's colours; left empty when no option matches |
| (P.1) SİLİNDİR HACMİ | Обем на двигателя and the size band the portal asks for („Леки автомобили от 1601 см3 до 1800 см3“) |
| (P.2) MOTOR GÜCÜ | Вид МПС („Лек автомобил до 120 Kw“ / „над 120 Kw“) |
| (S.1) KOLTUK SAYISI | Места |
| (C.1.1) + (C.1.2), (C.1.3) | Клиент and Адрес |

The form is always the **express** one - it is the form that carries the car
facts - and nothing is sent: the broker reads the filled form over and presses
Send. A value the reader itself was unsure of is named in a second toast
(„Проверете: …“). A scan read before sign-in fills nothing; its paper copy is
still printed.

A scan that arrives while the window is on another signed-in page opens the
request page itself. On the request page a scan fills a new, untouched form as
it is; anything else on screen (another request, words already typed) is asked
about first, because filling a new request from the scan throws that work away.
The scanned file is attached the way a picked file is (the form's own rule: a
PDF or a picture, at most 5 files of 10 MB each).

The board's **Scan** button says what it is doing - Scanning… while the flatbed
runs, Reading the document… while the OCR works - and cannot be pressed again
until the request page opens. A scanner that is missing, busy or fails, and a
scan that could not be read, come back to the button as a message naming the
reason.

With more than one scanner on the computer, **Settings → Scanner** picks the one
the Scan button uses (`src/scannerChoice.js`, `userData/scanner.json`, read fresh
on every scan; the list is the Windows scanner API's, with the scanners only the
WIA path sees after it). **Automatic** is the first flatbed scanner Windows
reports; a chosen scanner that has since been unplugged is ignored and the first
one answers instead of failing the scan. Only a scanner listed right now can be
chosen.

Every step is logged under `scans` in `userData/logs/network.log`: the fields
read, what the straightener decided, the scanner and dpi the page came from, the
printer the paper copy went to. On a computer without the Turkish OCR language
pack the client asks Windows to install it (`ensureOcrLanguages`).

## Printing

Documents print silently on the printer chosen in the Settings tab, which
defaults to the broker's **Windows default** printer - the one Windows prints
from everywhere else - and never to "the first printer in the list": on a machine
with OneNote installed that is `OneNote (Desktop)`, whose port is `nul:`, so the
job is spooled into nothing and no paper comes out. Electron 45 no longer sets
`PrinterInfo.isDefault`, so the default is read from Windows itself
(`HKCU\Software\Microsoft\Windows NT\CurrentVersion\Windows` → `Device`) and
matched against the installed printers (`src/printerName.js`).

Settings → Printing lists the installed printers next to "System default" and
stores the broker's pick in `userData/printer.json` (`src/printerChoice.js`).
Every print reads that choice fresh, so a change applies to the next job; a
chosen printer that has since been uninstalled is ignored and the job falls back
to the default printer instead of failing. The paper and printable area the
client fits documents to are read from the printer that will actually print
them (`describePrinter` in `src/print.js`).

The client never asks a printer for its driver when Windows says the printer is
not connected: an offline printer (switched off, unplugged, off the network)
answers a driver request with Windows' own **"Please wait for printer connection
or cancel connection"** dialog, which is what appeared when the client started
with the printer off. The query in `src/paperSize.js` therefore reads the
spooler's view of the printer first (`Win32_Printer` → `WorkOffline`, or a status
of Offline) and only then loads the driver (`parsePaperProbe`); an offline
printer leaves the stored paper - or the fallback page - in place until it
answers again.

A request's document row carries two functions on the file name itself: its
**left half prints**, its **right half saves a copy**. Hovering either half
blurs that part of the name (`backdrop-filter`) and shows the word for what the
click will do (`renderer/app.css` → `.doc-half`). Saving fetches the same bytes
the print path uses and hands them to the main process
(`SaveDocument` in `src/main.js`), which opens the normal Windows save dialog
in Documents and writes the file - the window is sandboxed and cannot write to
disk itself. The name offered, its filter and the extension put back when a
bare name is typed are pure rules in `src/documentSave.js`. A saved copy is not
a printed one: it never marks the document printed and never finishes an
approved request.

A PDF is printed through Electron's built-in viewer in an off-screen window. The
viewer reports the document on its own schedule - measured on Electron 45.5.0 it
is empty for the first ~50 ms, the plugin is attached at ~100 ms, and from
~250 ms does it know the document - and printing before that is what produces
**blank/white sheets** (or a sheet with only the first page). The job therefore
waits for the viewer to report the document (`PDF_VIEWER_PROBE` in
`src/print.js`) instead of printing as soon as the file is loaded; the log records
how long that took and the page size the viewer reported, which is the number
that explains a sheet that came out cut.

Chromium prints PDFs at **100 % of the document's own page box**. Its scaling
option for a PDF frame is `kSourceSize`, where HTML gets "shrink and centre"
(`patches/chromium/printing.patch` → `PrintRenderFrameHelper::InitPrintSettings`),
and neither `margins` nor `scaleFactor` is applied to a PDF (measured on
Electron 45.5.0: a page came out 1:1, offsets and all). A page whose ink is closer
to the edge than the printer can print is therefore **cut** - the brokers'
invoices carry a header band 4.4 mm from the edge, and a laser printer stops at
about 5 mm. Acrobat asks the driver for its paper and printable area and fits the
page into it first, which is exactly why the same file prints whole from Acrobat
and cut from Chrome.

So the client does that itself before the job starts: `src/paperSize.js` asks
Windows for the printer's paper and printable area (the same DEVMODE Acrobat
reads - Canon MF410: A4, 5 mm border; Brother DCP-L2510D: Letter, 4.2 mm), and
`src/pdfFit.js` redraws every page onto that paper, shrunk and centred until it
clears the printable area (never stretched, never cropped) - measured on the real
document: 94 % of the page, 6 mm clear on every edge. The pages are embedded as
Form XObjects, so the document stays **vector**. A file the fitter cannot read
(damaged, encrypted) is printed as it is, exactly as before, and the log says so.

Chromium then prints a page that already fits, whatever it does with margins and
paper sizes.

Electron does not always report the result of a silently printed PDF
([electron/electron#47272](https://github.com/electron/electron/issues/47272));
a job that reports nothing within 10 s therefore counts as sent, and the printer
it went to is shown in the tooltip of the document's "Sent to the printer" state.
A print window whose renderer dies fails the job instead (nothing was printed, so
the document stays owed and is tried again).

The bytes are checked before they reach the printer (`src/documentBytes.js`): a
payload that is not what its file name says - an error page saved as `policy.pdf`,
a document wrapped in a `data:` URL, a binary blob named `.txt` - is refused with
a message on the document, because such a job does not fail: it comes out as a
white sheet while the client reports success.

A **picture** (a scan the office attached) is not handed to the printer as the
file itself. Chromium lays a bare image out as a web page: the browser's own body
margin shifts it down and right, and the picture is sized by the off-screen print
window instead of the paper - a 300 dpi A4 scan (2480x3508) measured on
Electron 45.5.0 came out ~9 x 13 inches on an 8.5 x 11 sheet, cut at the right and
bottom edges with the rest on a second sheet. That is the "the document is
offset and the page is cut" report. The image is printed from a page of its own
(`src/printSheet.js`) instead: no browser margin, the picture shrunk - never
stretched, never cropped - to fit the printable area, centred, and the job asks
for exactly that area (`margins.printableArea`). The same scan then prints as one
sheet, 520x736 pt inside the 556x736 pt the printer can reach. An image page asks
for the printable area on purpose: it lays itself out against the sheet, so
Electron's own scaling is not wanted there (see the PDF note above for why it is
wanted there).

Every step of every job is appended to `userData/logs/network.log` under the
`print` channel - the printer chosen, how long the document took to open and for
the viewer to report it, and whether the printer confirmed the job. That file is
what answers "the client says it printed but nothing came out" on the broker's own
machine.

## Print zoom (BG/02/FI)

The automatic fit above is derived from the printer's **driver**, so the same
policy came out at a different size on the office machine and on the brokers'
machines - the "the zoom is wrong on my computer but right on yours" report. A
document of a **calibrated series** is therefore not printed until the broker's
own machine knows the zoom it should use:

* The series is recognised from the file name. The office names the file after
  the document's own number (`BG/02/FI26200420` → `BG_02_FI26200420.pdf`), and
  `src/printZoom.js` matches `BG_02_FI` written with underscores, dashes,
  spaces, slashes or none at all. No particular file is special-cased.
* The gate covers **pictures as well as PDFs**. The office's PDFs are delivered
  to the broker as JPEG page pictures (`BG_02_FI26200420.jpg`); a picture of a
  calibrated series goes through the same zoom: its natural size on paper is its
  pixels at the DPI the document carries (`dpi`, 200 from the server), it is
  placed by the same fit/place maths (`src/pdfFit.js` → `fitImageToPaper`) and
  printed as a paper-sized PDF, so the saved zoom and offset apply to it exactly
  as to a PDF. Pictures outside the series keep the image-sheet print below.
* The **first** print of such a document does not print. It opens a window
  (`renderer/ZoomPage`, `src/zoomWindow.js`) that shows the document's content -
  text and graphics only, the page box itself is not drawn - over a blank sheet
  of the printer's paper, with a **50-150 %** slider. The slider starts on the
  value the automatic fit would have used, so a broker who finds it right only
  presses Save. Above 100 % the page runs past the sheet and is cut there, which
  is exactly what the preview shows and what the printer does with it.
* The page can also be **dragged** anywhere on the paper to move it off the centre
  of the sheet (a form is not always centred), with a **Re-center** button for a
  drag that went wrong and arrow keys for a nudge. The drag is pure CSS on the
  preview, so it is instant and never redraws anything; a change of **zoom** is
  applied to the screen at once the same way (a CSS scale of the page on the
  sheet) and only re-rendered crisply in the background into a second, hidden
  frame. That frame is swapped in once the viewer has actually drawn it - and it
  is **swapped, not faded**, because the two pictures are the same page in the
  same place and a fade would ghost one over the other. Nothing in the window is
  selectable or scrollable: it is a sheet being lined up, not a document being
  read. The offset is a percentage of the *sheet*, so it keeps its meaning if the
  driver later reports a different paper size. The preview is built by
  `src/printPreview.js` (pages embedded as Form XObjects, so it stays vector).
* Save writes `userData/print-zoom.json`
  (`{ "BG_02_FI": { "zoom": 96, "dx": 2.5, "dy": -1 } }`), and **every** later
  print of that series uses it instead of the automatic fit (`src/pdfFit.js` →
  `placePlan`): the page is drawn at exactly that fraction of its own size,
  centred and moved by the offset, with no further shrink. The store is read on
  every job, never cached. A file from before the offset existed (a plain zoom)
  still reads, as a centred page.
* The waiting job prints as soon as the zoom is saved; closing the window
  without saving prints nothing and leaves the document owed (its row says so).
  The main process reports the outcome to the page that asked
  (`PrintResult`), so the row turns green and an approved request can finish
  exactly as it does for a normal print.
* **Settings** (`renderer/SettingsPage`, the fifth tab) shows the printer, the
  paper the client read and the calibration of each series - the zoom, and where
  the page was moved to - with **Reset**. Resetting forgets both numbers, so the
  next print of that series asks again. It also holds the **automatic printing
  of approved files** switch (kept on this computer, like the printer) - it moved
  here from the Requests board, whose header now carries the request-mode switch.
  The native menu bar stays hidden
  (`Menu.setApplicationMenu(null)`) - this is the only place the calibration is
  managed.
* A document the client cannot preview (damaged, encrypted) is printed the way
  it always was, and the log says why: asking for a zoom nobody can see would
  only block the broker.

Every step is logged under `print` in `network.log` ("asking for it before
printing", "zoom saved: 96 %", "using the zoom set on this computer (96 %)",
"zoom reset: BG_02_FI").

## Diagnostics

`userData/logs/network.log` answers "it prints wrong / nothing came out / it went
white", but it sits three folders deep in the broker's profile. So the client
also writes a **bundle** (`src/diagnostics.js`,
`userData/logs/diagnostics/client-diagnostics-<timestamp>.json`): the log tail,
the release and runtimes, the OS, the default printer with the paper the client
read from its driver, the installed printers, the stored print zoom, and the
last errors the client recorded. It never contains the token, the password,
`login.json` or any document's bytes - only the file name of a failed document.

Bundles are collected **automatically** when something goes wrong: a failed
print, a renderer that dies, a failed page load, a GPU process that stops, and an
uncaught exception (written before the process exits). They are rate limited to
one per reason per ten minutes and the newest ten are kept, so a loop cannot fill
the disk. The **Settings** tab shows the newest bundles, collects one on demand
("Collect diagnostics now") and opens the folder, so support only has to ask for
"the newest diagnostics file".

`BROKER_ZOOM_DEMO` prints a given PDF through the real path on start, which is
how the zoom window is looked at without a broker request behind it:

```powershell
$env:BROKER_ZOOM_DEMO = "C:\path\to\BG_02_FI26200420.pdf"; npm start
```

## A white window

A window with no page paints nothing, which is exactly what a broker describes as
a white screen: the page is gone and nothing reacts. That happens when a renderer
is killed (a long list out of memory, a Chromium bug) or when the GPU process
keeps falling over - common on office PCs, remote-desktop sessions and old Intel
drivers.

`src/main.js` watches for it: a renderer that dies is logged (channel `window`)
and the page the broker was on is loaded again (at most once per 20 s, so a page
that kills itself cannot spin). When the GPU process has died twice in a run, the
profile records it in `userData/software-rendering.json` and the next start uses
software rendering, which always paints. A new release clears that record and
tries the graphics card again; `BROKER_GPU=1` does the same on demand:

```powershell
$env:BROKER_GPU = "1"; npm start
```

## Configuration

The API host is defined in exactly one place: `src/config.js` (`API_DOMAIN`).
`src/main.js` derives the window's navigation allow-list from it and passes the
host to the renderer through `renderer/preload.js`.

The Content-Security-Policy is a `<meta>` tag in each page (a `file://` window
gets no response headers); `npm test` fails if a page's CSP disagrees with
`config.js`.

The window title is `Broker Client v<version>`, built in `src/main.js` from
`package.json` `version`.

## Layout

| Path | Contents |
| --- | --- |
| `src/` | Main process: the window and its navigation allow-list, the IPC bridge, silent printing, the printer choice (`printerChoice.js`, `printerName.js`), the scanner choice (`scannerChoice.js`), the print zoom and its setup window (`printZoom.js`, `printPreview.js`, `zoomWindow.js`), the diagnostics bundle (`diagnostics.js`), the `.xlsx` export, the encrypted login record, the scans folder (`scans.js` - the OCR engine, the flatbed/WIA acquisition and the watcher, `scanPrepare.js`, `scanOrient.js`, `scanSplit.js`, `scanPanels.js`, `scanPlate.js`, `scanLifecycle.js`) |
| `renderer/` | `LoginPage/`, `RegisterPage/`, `RequestsPage/`, `RequestPage/`, `HistoryPage/`, `BillsPage/`, `NotificationsPage/`, `SettingsPage/` and the zoom setup window (`ZoomPage/`), plus the shared scripts (`common.js`, `appShell.js`, `dateField.js`, `money.js`, ...) and the pure helpers (`requestScanFill.js` is what a scan fills in). `requestVehicleData.js` is generated, not edited |
| `scripts/` | `build-vehicle-data.mjs` (the Bulins vehicle-list import) and the release helper |
| `test/client/` | The Node test suite |
| `dist/` | Build output (not committed) |

## Building

`npm run build` produces the installer in `dist/` (`Broker Setup <version>.exe`)
and publishes nothing. `npm run dist` is `electron-builder --publish always`: it
builds and creates the GitHub release, so it needs a token with write access to
the repository.

`electron-builder` reads `GH_TOKEN` (or `GITHUB_TOKEN`) from the environment.
Keep it outside this folder and load it only for the publishing command:

```powershell
$env:GH_TOKEN = "<token>"
npm run dist
```

A `.env` in this folder is ignored by git but still travels with a copied
folder, so do not leave one there.
