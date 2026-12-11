# BrokerClient

Electron desktop client for brokers: sign in with a broker account, send policy
requests to the office, follow their status, and print the documents the office
attaches to them.

The UI is Bulgarian (default), English and Turkish.

## Requirements

- Node.js and npm.
- Windows: the installer is an NSIS package; documents are printed silently on
  the Windows default printer (see [Printing](#printing)).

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

## Printing

Documents print silently on the broker's **default** printer - the one Windows
prints from everywhere else - and never on "the first printer in the list": on a
machine with OneNote installed that is `OneNote (Desktop)`, whose port is `nul:`,
so the job is spooled into nothing and no paper comes out. Electron 45 no longer
sets `PrinterInfo.isDefault`, so the default is read from Windows itself
(`HKCU\Software\Microsoft\Windows NT\CurrentVersion\Windows` → `Device`) and
matched against the installed printers (`src/printerName.js`).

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
| `src/` | Main process: the window and its navigation allow-list, the IPC bridge, silent printing, the `.xlsx` export, the encrypted login record |
| `renderer/` | `LoginPage/`, `RegisterPage/`, `RequestsPage/`, `RequestPage/`, `HistoryPage/`, `BillsPage/`, `NotificationsPage/`, plus the shared scripts (`common.js`, `appShell.js`, `dateField.js`, `money.js`, ...) and the pure helpers |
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
