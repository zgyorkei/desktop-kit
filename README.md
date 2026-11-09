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
| `desktop-kit/google-signin` | Google sign-in for a desktop app | planned, DK.SIGNIN |
| `desktop-kit/shell` | the app's desktop shell | planned, DK.SHELL |
| `desktop-kit/packaging` | building the app's installer | planned, DK.PACKAGING |
| `desktop-kit/store` | the app's local store | planned, DK.STORE |

A planned part gets its entry in `tsup.config.ts` and in the `exports` map of
`package.json` when it lands, never as an empty stub.

Electron is a peer dependency, optional: the parts that use it import the
app's own Electron, and the parts that do not need none installed.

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
