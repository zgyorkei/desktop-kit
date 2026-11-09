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
| `desktop-kit/shell` | the app's desktop shell | planned, DK.SHELL |
| `desktop-kit/packaging` | building the app's installer | planned, DK.PACKAGING |
| `desktop-kit/store` | the app's local store | planned, DK.STORE |

A planned part gets its entry in `tsup.config.ts` and in the `exports` map of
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
