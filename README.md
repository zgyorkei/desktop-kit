# desktop-kit

The desktop pieces the personal apps share, in one library, so each piece is
written and fixed once. Each part is its own subpath export: an app imports
only the parts it uses, and a part it never imports is never loaded.

Used by the desktop builds of SmakMal (SM.DESKTOP), Brick Tracker
(lego-tracker's `desktop` package) and BrickBudget (budget-tracker).

## Parts

| Import | Holds | State |
| --- | --- | --- |
| `desktop-kit` | `inElectron()`: whether the code runs in an Electron process | here |
| `desktop-kit/google-signin` | the desktop Google sign-in (PKCE on a loopback port) and the kept Google session | here |
| `desktop-kit/shell` | the Electron shell around a web app: the loopback server, the main window, the app-only IPC, the setup window scaffold, the dev start, an opt-in tray | here |
| `desktop-kit/packaging` | the Windows installer build (NSIS) with the installed 7-Zip 26.03+, the web build and package guards, the Squirrel stub | here |
| `desktop-kit/store` | the local-first copy on this PC: atomic files, one folder per Google account, daily backups, the guard against an empty copy over a full one | here |
| `desktop-kit/drive` | the Google Drive app-folder mailbox's client and layout, browser-safe (the desktop and its website share it) | here |
| `desktop-kit/drive/desktop` | the desktop's side of the mailbox: the publisher, the inbox and the worker that runs them | here |

A new part gets its entry in `tsup.config.ts` and in the `exports` map of
`package.json` when it lands, never as an empty stub.

Electron is a peer dependency, optional: the parts that use it import the
app's own Electron, and the parts that do not need none installed.

## Google sign-in (`desktop-kit/google-signin`)

Main process only: the client secret and the tokens never leave it, and the
part logs nothing. Google refuses OAuth inside an embedded browser such as
Electron's, so the consent screen opens in the user's own browser, the code
comes back to a one-off port on 127.0.0.1, and PKCE (S256) protects it. A
callback with the wrong state (another local page) is refused with 400 and the
sign-in keeps waiting. The ID token it yields is what a renderer signs in to
Firebase with (`signInWithCredential`).

The part imports no Electron: the app passes `shell.openExternal` and
`safeStorage`.

```ts
import { app, safeStorage, shell } from 'electron';
import path from 'node:path';
import { DRIVE_APPDATA_SCOPE, GoogleSession, loadOAuthClient } from 'desktop-kit/google-signin';

const google = new GoogleSession({
  productName: 'Brick Tracker',                      // the browser page's text
  file: path.join(app.getPath('userData'), 'google-session.bin'),
  client: () => loadOAuthClient(path.join(app.getPath('userData'), 'oauth-client.json')),
  secrets: safeStorage,
  openBrowser: (url) => shell.openExternal(url),
  scopes: [DRIVE_APPDATA_SCOPE],                     // extra scopes, asked by a kept sign-in
});
app.whenReady().then(() => google.load());

const idToken = await google.signIn();                // keep: false asks only who the user is, and keeps nothing
const fresh = await google.idToken();                 // a fresh ID token for Firebase, or null
```

- **The kept session**: with `keep` (the default) the sign-in asks for the
  extra scopes and offline access, and the refresh token is kept encrypted
  with `safeStorage` in `file`. When Google sends no new refresh token for the
  same account, the kept one stays. `accessToken()` is for the main process.
- **When it ends by itself**: a refused refresh (`SessionRevokedError`) or an
  unreadable file drops the session and leaves a marker (`ended()`:
  `{ at, why: 'refused' | 'unreadable' }`, in `<file's name>-ended.json`) until
  the next sign-in or sign-out, so the app can say so after a restart;
  `onChange` tells it.
- **Signing out**: `forget()` drops the session on this PC. It does not revoke
  it at Google unless `revokeOnForget` is set: Google ties consent to the Cloud
  project, so a revoke also cuts the same account's access from the app's
  website and other PCs.
- **Cancelling**: a new `signIn()` cancels the one open, and `cancel()` ends it
  (`SignInCancelledError`, as when the user cancels on Google's screen).
- The pieces alone: `googleSignIn`, `refreshGoogleTokens`, `parseOAuthClient`
  and `loadOAuthClient` (a "Desktop app" or web client JSON; the secret is
  optional, the endpoints read from it), `claimsOf`.

## The shell (`desktop-kit/shell`)

What an Electron shell around a web app needs. Electron is passed in
(`import * as electron from 'electron'`), never imported, so the module also
loads in plain Node: the dev start script and the tests use it there.

```ts
import * as electron from 'electron';
import path from 'node:path';
import { appIpc, appOrigin, createMainWindow, devProfile, secretPath, showWindow, singleInstance, startLocalServer } from 'desktop-kit/shell';

const { app } = electron;
const profile = devProfile({ packaged: app.isPackaged, env: process.env, prefix: 'SMAKMAL', port: 47331 });
if (profile.userData) app.setPath('userData', profile.userData);
const origin = appOrigin(profile.port);
const secret = (name: string) => secretPath(name, { packaged: app.isPackaged, userData: app.getPath('userData'), devDir: path.join(__dirname, '..'), devProfile: !!profile.userData });

let win: electron.BrowserWindow | null = null;
if (singleInstance(app, () => showWindow(win))) {
  app.whenReady().then(async () => {
    await startLocalServer({ port: profile.port, webDir: path.join(process.resourcesPath, 'web'), api: myExpressApp });
    const ipc = appIpc(electron.ipcMain, origin);
    ipc.handle('auth:google', () => google.signIn());   // answers only the app's own page
    win = createMainWindow(electron, { origin, preload: path.join(__dirname, 'preload.cjs'), title: 'SmakMal' });
  });
}
```

- **The loopback server** (`startLocalServer`): the built web app and the app's
  API on 127.0.0.1 only, at a fixed port, since the page's origin keys its
  Firebase session and storage. The API is a connect-style handler mounted on
  `/api` (an express app is one); a request it does not answer is a JSON 404,
  never the page. A route of the app (no extension) gets the page, a missing
  asset a 404, and nothing outside the web folder is ever served.
- **The main window** (`createMainWindow`): sandboxed, context-isolated, no
  Node in the page. Links and navigation off the app's origin open in the
  user's browser (http and https only) and nothing opens another window
  (`guardNavigation`). Opt-in: `hideOnClose` for a tray app,
  `backgroundThrottling: false` for a page's scheduled work while hidden.
- **The app's channels** (`appIpc`): `handle`, `on` and `sync`, each answering
  only the app's own page, compared as parsed origins, not as a prefix
  (`assertFromApp`).
- **One instance** (`singleInstance`): a second start focuses the first.
- **The setup window** (`openSetupWindow`): a small window whose page only
  collects text. The app gives the page, its preload and the channels, each
  handler checking what the page sends; only that window may call them, it
  cannot navigate, and it resolves with what was saved, or null when closed.
  `saveSettingsFile` writes a settings file in the data folder atomically.
- **Secret files** (`secretPath`): from the data folder when packaged (or in a
  dev run with its own profile), from the dev folder otherwise. Secrets are
  never packaged. `devProfile` reads a dev run's `<PREFIX>_USER_DATA` and
  `<PREFIX>_PORT`, so it runs beside the installed app.
- **The dev start** (`runElectron`, an app's `run.mjs`): Electron on the app
  folder, without `ELECTRON_RUN_AS_NODE` (VS Code terminals export it, and it
  makes Electron exit silently as plain Node); a debugging port or an
  inspector argument is refused.

  ```js
  import { runElectron } from 'desktop-kit/shell';
  process.exit(await runElectron({ appDir: import.meta.dirname, args: process.argv.slice(2) }));
  ```
- **Opt-in, off unless the app asks**: the tray (`createTray`, with a
  "Start with Windows" checkbox for packaged apps, `setStartWithWindows`,
  `startsWithWindows`, `trayTooltip`) and the hidden start (`HIDDEN_ARG`,
  `startedHidden`). SmakMal wants a plain window.

What the two apps did differently, and what the kit keeps:

| | Brick Tracker (lego-tracker) | BrickBudget (budget-tracker) | The kit |
| --- | --- | --- | --- |
| Page | served on a fixed loopback port | `file://` or the Vite dev server | the loopback server |
| IPC | every channel checks the sender | no sender checks | every channel checks the sender, by origin |
| Close | hides to the tray, always | hides only in background mode; otherwise waits for the page's exit tasks (a Sheets sync, 15 s at most) | `hideOnClose` opt-in; exit tasks stay the app's |
| Tray | always | only in background mode | opt-in |
| Windows notifications | | `setAppUserModelId` | the app's (one line) |

## Packaging (`desktop-kit/packaging`)

For the app's build script (Node), never the app. The Windows installer with
electron-builder: NSIS, one click (or assisted, below), for the current user,
no admin rights,
never code-signed (the user's decision: a signing variable in the
environment is dropped, with a line saying so). electron-builder and
`@electron/asar` are the app's own dev dependencies, loaded from its folder.

```js
import { buildInstaller, forbiddenValuesFrom } from 'desktop-kit/packaging';

await buildInstaller({
  projectDir: desktopDir,
  productName: 'SmakMal',
  appId: 'com.zgyorkei.smakmal',
  setupName: 'SmakMal-Setup.exe',                 // the fixed name a download link points at
  icon: path.join(desktopDir, 'dist', 'icon.ico'),
  files: ['dist/**/*', 'package.json'],           // an allow-list; the secret names are always excluded too
  asarUnpack: ['**/*.node'],                       // native modules cannot load from inside app.asar
  extraResources: [{ from: webStage, to: 'web' }],
  secretNames: ['.env', 'oauth-client.json', 'app-config.json', 'google-session.bin'],
  secretFiles: [path.join(desktopDir, '.env'), path.join(desktopDir, 'oauth-client.json')],
  web: { dir: webStage, forbidden: forbiddenValuesFrom({ configFiles: [firebaseConfig], envNames: ['VITE_FIREBASE_PROJECT_ID'] }) },
  // startWithWindows: true,                      // opt-in: start with Windows, hidden, on a fresh install
  // installer: 'assisted',                      // opt-in: setup pages and a finish page; 'oneClick' by default
});
```

- **7-Zip**: only the installed one, `SEVENZIP_PATH` or
  `C:\Program Files\7-Zip\7z.exe`, version-checked (`7z i`) and refused below
  26.03; a `7za.exe` or a copy inside `node_modules` is refused outright. It is
  passed as `ELECTRON_BUILDER_7ZIP_PATH`, and the `toolsets` (NSIS 1.2.1,
  winCodeSign 1.1.0) come as .tar.gz and .zip, so no 7z-packed download is
  involved. The compression level is 7 (9 needs more memory than a busy
  machine has).
- **The web build guard**, before anything is built: no Google API key, no
  Google client id and none of the forbidden values (the builder's own
  Firebase project) in any file of the web build; every install gets its
  own at run time.
- **The package guard**, before the installer is made: no secret file by
  name inside `app.asar` or beside it, and no secret value (the Google API
  keys and OAuth client secrets in the app's secret files, and any value
  given) in `app.asar` or the unpacked files. When one is found, the build is
  discarded.
- **A build folder per build** (`release/<version>-<stamp>`), since
  overwriting fails whenever something still holds a file open; the old ones
  are removed best-effort afterwards.
- **Start with Windows** on a fresh install is opt-in (`startWithWindows`,
  desktop-kit's `installer/start-with-windows.nsh`, the same Run value the
  shell's `setStartWithWindows` writes). An app with its own include passes
  `nsisInclude` and may `!include` the kit's file.
- **The installer's kind** (`installer`): `'oneClick'`, the default, installs
  without a page and starts the app when it ends. `'assisted'` shows a welcome
  page, the install mode (only for the current user: the all-users choice needs
  an administrator, and none is asked for), the install folder, the progress,
  and a finish page whose "Run <app>" box starts unticked, so the app starts
  only when the user ticks it. It stays a per-user install, the data folder is
  kept on an uninstall as before, and the uninstaller takes electron-builder's
  assisted pages with it. The welcome page and the unticked box come from
  desktop-kit's `installer/assisted.nsh` (with start with Windows,
  `assisted-start-with-windows.nsh`, which includes both); an app with its own
  include may `!include` it.

**The Squirrel stub.** electron-builder depends on electron-winstaller
(Squirrel.Windows), which vendors 7-Zip 16.04; the apps build NSIS only, so
an app replaces it with desktop-kit's stub (`stubs/electron-winstaller`, which
throws if anything loads it), and `buildInstaller` refuses to run while the
real one is installed. In the app's desktop `package.json`:

```json
"devDependencies": { "electron-winstaller": "file:../../desktop-kit/stubs/electron-winstaller" },
"overrides": { "electron-winstaller": "$electron-winstaller" }
```

That path is right while the kit is linked from the sibling folder. npm reads
a `file:` dependency before it installs anything, so once the app pins a
release it cannot point inside `node_modules/desktop-kit`: it keeps its own
copy of the two files (`stubs/electron-winstaller` in the app) and points the
same two lines at that.

How the two apps packaged, and what the kit keeps:

| | Brick Tracker (lego-tracker) | BrickBudget (budget-tracker) | The kit |
| --- | --- | --- | --- |
| Tool | electron-builder NSIS installer | `@electron/packager`, then a zip by PowerShell | electron-builder NSIS |
| 7-Zip | the installed one, 26.03+ | none (no installer) | the installed one, 26.03+ |
| Files | an allow-list | a deny-list | an allow-list, secret names out besides |
| Native modules and Playwright | unpacked | unpacked | `asarUnpack`, `**/*.node` by default |
| Guards | the web build and the package | none | both |
| Build folder | one per build | overwritten | one per build |
| Signing | none | none | none, by decision |

## The store (`desktop-kit/store`)

Main process only, from lego-tracker's `desktop/src/store`. The app's data
lives on this PC, one folder per Google account (`<root>/<sub>/`, the account
id checked before it names a folder), and the app's own reducer decides what
the data is: the kit keeps the files.

```ts
import { AccountStore } from 'desktop-kit/store';

const store = new AccountStore<MyState>({
  root: path.join(app.getPath('userData'), 'accounts'),
  empty: () => ({ version: 1, items: {} }),
  load: (raw) => migrate(raw), // null for a file the app cannot read
  count: (s) => Object.keys(s.items).length,
  noun: 'items',
  warn: (m) => log.warn(m),
});
await store.open(session.account()!.sub);
store.commit({ state: reduce(store.state, op), changed: [op.id] });
app.on('before-quit', () => store.flushSync());
```

- **Atomic files** (`writeFileAtomic`, `writeFileAtomicSync`): a temporary
  file, flushed, then renamed over the old one; the rename is retried while
  Windows holds the file (`EPERM`, `EBUSY`, `EACCES`). The session file of
  `desktop-kit/google-signin` is written by the same function.
- **A broken file is kept** (`readJsonFile`): moved aside as
  `<name>.corrupt-<ts>` and reported through the app's `warn`, never lost.
- **Written after a quiet moment** (1 s by default), and synchronously by
  `flushSync()` as the app quits; switching account writes the open one first.
- **One backup a day** (`backup/state-<day>.bak`, the newest 7), made before
  the day's first write.
- **No empty copy over a full one**: a write that would replace N items with
  none is refused and reported ("Did not replace the copy of N items on this
  PC with an empty one."), unless the commit says the user emptied it
  (`{ emptied: true }`).
- **Change events** (`'change'`, coalesced, 150 ms by default) carry the ids
  changed and removed and the store's status (written when, the backup day,
  the last error), so a refused write reaches the page too.
- **Side files** (`readSide`, `writeSide`, `setAside`, `run`): files beside
  the copy (lego-tracker's price history), always inside the account folder,
  written one task at a time; a removed one goes to `removed/`.

The IPC between the store and the page is the app's own, on the shell's
`appIpc`.

## The Drive mailbox (`desktop-kit/drive`, `desktop-kit/drive/desktop`)

From lego-tracker's `lib/drive` and `desktop/src/drive`: the desktop and the
app's website (or a phone) share the account's Drive app-data folder
(`drive.appdata`, private to the app; the user never sees it in Drive). One
writer per file kind:

| File | Writer | What it is |
| --- | --- | --- |
| `snapshot.json.gz` | the desktop | the copy as the app publishes it, the batches applied and the ops refused |
| `status.json` | the desktop | the heartbeat (every 2 min): which PC publishes, its mode and version |
| `<prefix><id>.json.gz` | the desktop | one thing's detail, loaded lazily (lego-tracker: `history-<setId>.json.gz`) |
| `reply-<requestId>.json` | the desktop | how a request the website made went |
| `ops-<ts>-<batchId>.json` | the website | a batch of changes |

- **Applied once**: the inbox (every 15 s) checks each batch with the app's
  validator, applies it through the app's reducer, publishes the snapshot
  naming the batch, then deletes the file. A batch already named is only
  deleted, and the applied ids are kept on disk (`drive.json` in the account
  folder), so a retried batch never applies twice. A website overlays any
  batch not yet named on the snapshot it has.
- **One publisher**: a PC pauses while another's heartbeat is fresh (under
  5 min) and takes over when it goes stale; a wiped folder is published again
  from scratch.
- **The protocol's fields win**: the snapshot is the app's payload with
  `version`, `publisher`, `mode`, `applied`, `rejected` and the detail
  summary written over it.

The app gives the mailbox its copy as a `MailboxSource` (an `AccountStore`
gives the account half), its validator as a `BatchCheck`, and runs it with a
`DriveWorker` over desktop-kit's `GoogleSession`:

```ts
import { DriveWorker } from 'desktop-kit/drive/desktop';

const worker = new DriveWorker(source, session, {
  settings: () => ({ drive: settings.drive, mode: 'local' }),
  validate: validateOpBatch,
  selfFile: path.join(app.getPath('userData'), 'drive-publisher.json'),
  appVersion: app.getVersion(),
  detailPrefix: 'history-',
  detailsKey: 'history',
});
worker.on('status', (s) => send('drive:status', s));
worker.on('request', (r) => runRequest(r).then(() => worker.reply(r.requestId, 'done')));
```

`desktop-kit/drive` (the client, the layout, the page's status types) runs in
a browser too, so the website reads the same layout. Who uses which part:

| App | Store | Drive mailbox |
| --- | --- | --- |
| Brick Tracker (lego-tracker) | yes, its sets and price history | yes, with its website |
| BrickBudget (budget-tracker) | no | no: its Drive use is a Google Picker link to one Sheets file the user sees (`drive.file`), and its gift-registry page is published to a git repository |
| SmakMal | no (Firestore's own copy on disk) | no |

## Building and testing

ESM and CommonJS builds with their types, by tsup, for Node 22.

```sh
npm install
npm run build       # dist/
npm run dev         # rebuilds on every change, while an app links the kit
npm test            # builds first, then runs the tests (vitest)
npm run typecheck
```

The tests also load the built package by its name from CommonJS and from ESM,
so a broken export map fails them.

## Linking it from an app

**While it is developed**, the app's desktop package depends on the sibling
folder, and `npm run build` (or `npm run dev`) here keeps `dist/` current:

```json
"desktop-kit": "file:../../desktop-kit"
```

That is the path from `lego-tracker/desktop` (and from a `smakmal/desktop`
package); from budget-tracker, whose root package is the desktop app, it is
`file:../desktop-kit`. npm links the folder, so a rebuild here is seen at once.

**After DK.RELEASE**, the app pins the GitHub release tag's tarball, as
lego-tracker pins shop-teacher:

```json
"desktop-kit": "https://github.com/zgyorkei/desktop-kit/archive/refs/tags/v0.1.0.tar.gz"
```

The tarball needs no git and no SSH key, and the lockfile pins its checksum.
`dist/` is not committed here (`.gitignore`), and a tag's source archive holds
only what is committed, so DK.RELEASE decides how the release carries the
build: `dist/` committed at the release tag, as shop-teacher does, or the
`npm pack` tarball attached to the GitHub release and pinned by its URL.

## Secrets

Never committed: `.env` files, `oauth-client.json`, `app-config.json` and
`google-session.bin` are in `.gitignore`. An app keeps its own.

## The standard: the Chrome app matches the desktop app

The user, 2026-11-23: "do the same for lego tracker and smakmal, and this should be standard for all future developments for my own applications". On a PC, each of the user's own Chrome apps acts exactly like its desktop app, in looks and in function. The desktop layout shows in a PC-sized window; the phone keeps its own layout.

What a browser cannot do runs in the local service and its tray. Any key the service needs comes from an environment variable the user sets, never from an OS key store. Links to other sites open in a Chrome tab.

Every new app, and every change to an app, for the user's own applications is checked against this standard. Where a desktop feature has no Chrome counterpart yet, the work writes a parity page like the BrickBudget one (CHROME-BT-PARITY-2026-11-23.html, in the orchestrator's reports folder), and every gap becomes a work item after the item it extends.
