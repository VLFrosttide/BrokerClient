# BrokerClient

Electron desktop client for brokers: sign in with a broker account, send policy
requests to the office, follow their status, and print the documents the office
attaches to them.

The UI is Bulgarian (default), English and Turkish.

## Requirements

- Node.js and npm.
- Windows: the installer is an NSIS package and printing goes through the shell.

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
