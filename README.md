# desktop-kit

The desktop pieces the personal apps share, in one library, so each piece is
written and fixed once. Each part is its own subpath export: an app imports
only the parts it uses, and a part it never imports is never loaded.

Used by the local service behind the three Chrome apps (SmakMal, Brick Tracker
and BrickBudget). The Electron builds, their installer packaging, the updater
(`desktop-kit/update`), the Electron shell (`desktop-kit/shell`), the desktop
Google sign-in (`desktop-kit/google-signin`) and `inElectron()` are retired
(CHROME.RETIRE); the version history has them.

## Parts

| Import | Holds | State |
| --- | --- | --- |
| `desktop-kit/store` | the local-first copy on this PC: atomic files, one folder per Google account, daily backups, the guard against an empty copy over a full one | here |
| `desktop-kit/drive` | the Google Drive app-folder mailbox's client and layout, browser-safe (the desktop and its website share it) | here |
| `desktop-kit/drive/desktop` | the desktop's side of the mailbox: the publisher, the inbox and the worker that runs them (removed once LEGO Tracker is off it, docs/sync-plan.md D4) | here |
| `desktop-kit/sync` | the standard sync, browser-safe: Firestore opened with its offline copy on disk, changes not sent yet, refused changes kept, batched writes, copies, the backup feed | here |
| `desktop-kit/sync/jobs` | the desktop's background services as jobs through Firestore: heartbeat, claim, delegate, the daily job | here |
| `desktop-kit/sync/migrate` | the one-time move of an app's stored data into Firestore, after a copy of the data as it was | here |
| `desktop-kit/sync/desktop` | the local backup on each PC (plain node), keyed by store and account, with the mass-delete hold | here |
| `desktop-kit/scraper` | the one Playwright scraping module: each shop in the browser its rule names (the installed Chrome or Edge, or a bundled Chromium), one page at a time at a person's pace, bot checks and cookie banners waited out, one result shape, errors that name the shop and the reason | here |
| `desktop-kit/service` | the local service the Chrome apps call on 127.0.0.1 (plain node from this repository, started at sign-in): services registered by name and switched on per machine, leased (timed jobs, scrapers) or local, the health route, the origin list | here |

A new part gets its entry in `tsup.config.ts` and in the `exports` map of
`package.json` when it lands, never as an empty stub.

Beside the parts, `template/` and the `desktop-kit create` command make a new app
(below, "A new app"); they are no import of their own.

Research notes sit in `docs/research/`. The one on automating the Firebase and
Google Cloud setup of the personal apps (inventory, options, cleanup plan) is
`docs/research/firebase-automation.html`, with the same text in
`docs/research/firebase-automation.md`.

Firebase and Playwright are peer dependencies, optional: the parts that use
them import the app's own copy, and the parts that do not need none installed.

## The store (`desktop-kit/store`)

Plain node only, from lego-tracker's former `desktop/src/store`. The app's data
lives on this PC, one folder per Google account (`<root>/<sub>/`, the account
id checked before it names a folder), and the app's own reducer decides what
the data is: the kit keeps the files.

```ts
import { AccountStore } from 'desktop-kit/store';

const store = new AccountStore<MyState>({
  root: path.join(dataDir, 'accounts'),
  empty: () => ({ version: 1, items: {} }),
  load: (raw) => migrate(raw), // null for a file the app cannot read
  count: (s) => Object.keys(s.items).length,
  noun: 'items',
  warn: (m) => log.warn(m),
});
await store.open(session.account()!.sub);
store.commit({ state: reduce(store.state, op), changed: [op.id] });
process.on('exit', () => store.flushSync());
```

- **Atomic files** (`writeFileAtomic`, `writeFileAtomicSync`): a temporary
  file, flushed, then renamed over the old one; the rename is retried while
  Windows holds the file (`EPERM`, `EBUSY`, `EACCES`).
- **A broken file is kept** (`readJsonFile`): moved aside as
  `<name>.corrupt-<ts>` and reported through the app's `warn`, never lost.
- **Written after a quiet moment** (1 s by default), and synchronously by
  `flushSync()` as the process exits; switching account writes the open one first.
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
  selfFile: path.join(profileDir, 'drive-publisher.json'),   // a file in the app's per-PC profile folder
  appVersion: pkg.version,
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

## Sync (`desktop-kit/sync`, `/sync/jobs`, `/sync/migrate`, `/sync/desktop`)

The standard every app follows (docs/sync-plan.md, approved 2026-11-15):

- **Firestore is the store of record, and every device writes it directly.** That means the phone, the website and
  the desktop's page.
- **Changes made offline are queued by Firestore itself**, in its offline copy on disk.
- **Nothing waits for a desktop.** The desktop's background services are jobs that only the job waits for.
- **Every PC keeps a daily backup file.**

Each app has its own Firebase project, except that SmakMal shares one with acn-ultra-balaton, each with its own
database. So everything the kit keeps per store is keyed by project and database (`storeOf`, `storeKey`,
`storeFolder`).

**The app passes its own Firestore module** (`import * as firestore from 'firebase/firestore'`, typed `FirestoreApi`).
The kit only imports Firebase's types, so a bundle never holds two copies of the SDK. Two copies refuse each other's
references.

### The page: phone, website and the desktop's window

```ts
import * as firestore from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { openFirestore, parseFirebaseConfig, storeOf, storeKey, PendingWrites, OutcomeLog, outcomeKey, sendWrite, stamped } from 'desktop-kit/sync';

const config = parseFirebaseConfig(runtimeConfig);           // app-config.json on the desktop, build variables on the website
const db = openFirestore(firestore, initializeApp(config), { databaseId: config.firestoreDatabaseId });
const store = storeOf(config);

const pending = new PendingWrites();                         // "N changes not sent yet"
void pending.start(firestore, db);                           // what an earlier session queued
pending.onChange((n) => setNotSent(n));
const outcomes = new OutcomeLog({ key: outcomeKey(storeKey(store), uid) });   // refusals, kept on disk

// one document per thing a person edits; one field-level update, stamped with the server's time
const ref = firestore.doc(db, 'users', uid, 'entries', entry.id);
sendWrite(firestore.updateDoc(ref, stamped(firestore, { amount: 120 })), { what: 'Amount of Rent, March', path: ref.path }, { pending, outcomes });

// listeners report their documents' local changes
firestore.onSnapshot(entriesQuery, { includeMetadataChanges: true }, (snap) => {
  pending.observe('entries', snap);
  render(snap.docs);
});
```

- **`openFirestore`** opens Firestore with `persistentLocalCache` and the multi-tab manager, on the named database.
  `cache: 'memory'` is only for where a copy on disk is unwanted.
- **`PendingWrites`** counts what this device changed and Firestore has not confirmed: the documents shown with local
  changes, the writes in flight, and what an earlier session queued. These are never added together; the largest
  wins. The count goes to zero as soon as the device is online, whether or not a desktop runs.
- **`sendWrite`** sends a write without waiting for it (offline, it settles only when the device is online again).
  A refusal goes to the `OutcomeLog`, which keeps it in localStorage so the reason survives a reload:
  - an edit to something deleted elsewhere: `deleted-elsewhere`, from `not-found`
  - a write the rules refused: `refused`

  A page closed before Firestore answers never hears the answer. The log holds what this page heard.
- **`commitWrites`** commits a change that touches several documents (copies into later months, cooking that uses
  several items) as batches of at most 400. A failed batch rejects with `written`: what the batches before it wrote.
  Copies get ids derived from the change, and amounts change with `increment()` or a transaction.
- **`readCopy`** reads an account's data from the server, never from the offline copy, because offline a plain read
  can answer partly or wholly empty. `downloadCopy` saves it as JSON ("Download a copy"). `restoreBatch` turns a
  backup into the writes that make the store hold exactly it.

### The local backup on each PC

The app's page feeds the backup from the listeners it already has, so it costs no extra reads. A `BackupWriter`
keeps it with `desktop-kit/store`'s `AccountStore`. (The preload bridge and IPC that once carried the copies from the page to
the writer are retired; the page reaches the writer by whatever channel the app has.)

```ts
// page, once Firebase Auth has signed the user in
import { BackupFeed } from 'desktop-kit/sync';
const uid = auth.currentUser!.uid;                          // the Firebase Auth uid the rules check, not the Google sub
const feed = new BackupFeed({
  source: { ...store, uid },
  collections: [`users/${uid}/entries`, `users/${uid}/wishlist`],
  docs: [`kitchens/${kitchenId}`],
  send: (copy) => sendToBackup(copy),                       // the app's own channel to the writer below
});
firestore.onSnapshot(entriesQuery, { includeMetadataChanges: true }, (snap) => feed.collection(`users/${uid}/entries`, snap));

// the process that keeps the backup (plain node)
import { BackupWriter } from 'desktop-kit/sync/desktop';
const backup = new BackupWriter({ root: path.join(dataDir, 'backup'), store: storeOf(config) });
await backup.open(uid);                                     // this account's backup on this PC
backup.put(copy);                                           // each copy the page sends
backup.on('held', (h) => askUser(`The newest copy would drop ${h.removed} of ${h.total}. Keep it?`));
process.on('exit', () => backup.flushSync());
```

- **What it sends:** only answers from the server count; a snapshot `fromCache` is ignored. Nothing is sent until
  every named collection and document has had one server answer, and then the whole copy is sent after a quiet
  moment (10 s).
- **Which account:** the Firebase Auth uid, one id end to end: the feed tags each copy with it, the page opens the
  backup with it, and it names the folder. Only a uid safe as a folder name opens (1 to 128 letters, digits, - or _,
  never a Windows device name); Firebase Auth's are 28 letters and digits.
- **Where it is kept:** `<root>/<project>~<database>/<uid>/`, holding:
  - `state.json`: the newest copy
  - `backup/state-<day>.bak`: one a day, the newest 7
  - `backup/before-<label>-<stamp>.json`: kept for good (`saveNamed`), for a restore or a migration

  AccountStore's rules apply: atomic writes, a broken file set aside, no empty copy over a full one.
- **What it refuses:** a copy from another project, database or account.
- **What it holds:** a copy that drops more than max(3, 10%) of the documents, or all of them, is held until the
  user confirms it (`confirmHeld`) or keeps the backup (`dropHeld`).
- **It is a backup, not a working copy.** To restore:
  1. `saveNamed('before-restore', await readCopy(...))`
  2. `commitWrites(firestore, db, restoreBatch(firestore, db, current, chosen))`

### Background services as jobs (`desktop-kit/sync/jobs`)

LEGO Tracker's handshake, made general:
1. The desktop writes a heartbeat to `<status>/{uid}`.
2. A page writes a pending job to `<jobs>/{id}`, as `{userId, kind, status, requestedAt, ...payload}`.
3. One desktop claims it in a transaction, runs it, and marks it `done` or `failed`.
4. A page that is not answered in time cancels the job and goes its own way.

A desktop whose services are switched off on that machine (`enabled`) neither beats nor claims, so pages never wait
for it. When the switch changes, start `serve` again.

**Timing** (`JOB_TIMING`; pass `timing` to `createJobs` to change any of it for one app): the heartbeat is every
**4 minutes** and a desktop counts as online for **10 minutes** after its last beat (they were 2 and 5 minutes; the kit
keeps no separate changelog file, so this paragraph is the record of the change). A beat is one Firestore write, so
4 minutes makes 360 a day instead of 720 against the free 20,000, and a page that reads the heartbeat on demand (when
it is shown, at most every 5 minutes while shown) instead of through `watchDesktop`'s listener pays no read per beat. Keep
`onlineWindowMs` above `heartbeatMs` plus the page's read interval (4 + 5 = 9 minutes, under 10), so a beat up to 4
minutes old that the page read up to 5 minutes ago is still inside the window. A page's "online" can therefore lag by
its read interval; read the heartbeat again right before a hand-off.

```ts
import { createJobs } from 'desktop-kit/sync/jobs';
const jobs = createJobs<{ setIds: string[] }>(firestore, db, { jobsCollection: 'refreshRequests', appVersion });
const stop = jobs.serve(uid, (job) => refresh(job.kind, job.setIds), { enabled: () => servicesOn() });   // desktop
const outcome = await jobs.delegate(uid, 'prices', { setIds }, lastSeenAt);                              // page: 'done' | 'failed' | 'unavailable'
await jobs.scheduleDaily(uid, today, 'prices', { setIds });                                              // once a day, whichever desktops are on
```

LEGO Tracker keeps its collection names (`desktopStatus`, `refreshRequests`) and its payload (`setIds`), so its
rules stay as they are.

### The one-time move (`desktop-kit/sync/migrate`)

`migrateOnce(name, ports)` runs these steps in order, and each one stops the move when it fails:
1. **Marker:** if this PC or another already made the move, there is nothing to do.
2. **The copy as it was:** saved, and read back equal. Nothing is written to Firestore before this holds.
3. **Upload:** in batches.
4. **Check:** what was written is read back from the server and checked with the app's `check`, for example counts
   and sums. A failed check deletes what was written.
5. **Marker:** written last, with the document count and the source's SHA-256.

Two PCs may run the move at once. A step that fails reads the marker again before it deletes anything: when another
PC's marker is there (the rules refuse a second one), the move is done (`already`) and the documents stay. It deletes
what it wrote only when the server shows no marker, and nothing when the marker cannot be read.

`firestorePorts` gives the Firestore half of the ports. The app gives the old store's half: `readSource`, `saveCopy`,
`readCopy`, `toDocs` and `check`.

Under the rules below, each document carries `updatedAt: serverTimestamp()`. Compare with
`sameDocs(docs, back, { ignore: ['updatedAt'] })`, and add the app's own sums on top.

A restore restamps those fields the same way (`restoreBatch(..., { restamp: ['updatedAt'] })`, the default).

### Rules (a template for each app to adapt)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() { return request.auth != null; }
    function isOwner(uid) { return signedIn() && request.auth.uid == uid; }
    function stamped() { return request.resource.data.updatedAt == request.time; }

    // the account's data: one document per thing a person edits, stamped with the server's time
    match /users/{uid}/{coll}/{id} {
      function isMarker() { return coll == 'meta' && id == 'migration'; }
      allow read: if isOwner(uid);
      allow create, update: if isOwner(uid) && !isMarker() && stamped();
      allow delete: if isOwner(uid) && !isMarker();
      // the migration marker: written once, never changed, so a second PC never uploads again
      allow create: if isOwner(uid) && isMarker();
    }

    // jobs (desktop-kit/sync/jobs)
    match /desktopStatus/{uid} {
      allow get, delete: if isOwner(uid);
      allow create, update: if isOwner(uid) && request.resource.data.keys().hasOnly(['lastSeenAt', 'appVersion']);
    }
    match /desktopJobs/{id} {
      function valid(d) {
        return d.status in ['pending', 'running', 'done', 'failed', 'cancelled'] && d.requestedAt is string;
      }
      allow get: if signedIn() && (resource == null || isOwner(resource.data.userId));
      allow list: if isOwner(resource.data.userId);
      allow create: if isOwner(request.resource.data.userId) && valid(request.resource.data) && request.resource.data.status == 'pending';
      allow update: if isOwner(resource.data.userId) && request.resource.data.userId == resource.data.userId && valid(request.resource.data);
      allow delete: if isOwner(resource.data.userId);
    }
  }
}
```

Each app checks its own fields and payload on top. Rules are published in the Firebase console (Firestore > Rules).

## The scraper (`desktop-kit/scraper`)

Node only (the local service runs it), from what BrickBudget's and Brick
Tracker's desktop scrapers did before they were retired (APPS.SCRAPER). The app keeps what
it reads off a page (shop-teacher's recipes, its own extractor); the kit
starts the browser, opens the page and hands it over. `playwright-core` is the
app's own (an optional peer dependency), loaded on the first launch, never when
the part is imported.

```ts
import { Scraper, useBundledChromium, isScraperError } from 'desktop-kit/scraper';

useBundledChromium(path.join(profileDir, 'ms-playwright')); // only where a Chromium build was staged there; false otherwise
const scraper = new Scraper({
  profileRoot: path.join(profileDir, 'scraper'),
  browsers: { default: ['chrome', 'msedge'], shops: [{ match: /(^|\.)amazon\.[a-z.]+$/, use: ['bundled'], name: 'Amazon' }] },
  locale: 'en-US',
});
const result = await scraper.scrape(url, ({ page }) => page.evaluate(readProduct), { consent: '#onetrust-accept-btn-handler' });
// { shop, url, title, price, currency, image, source }; or a ScraperError: isScraperError(e, 'blocked')
process.on('exit', () => void scraper.close());   // and when the service stops
```

- **The browser per shop** (`browsers`): a list tried in order, `'chrome'` and
  `'msedge'` (the installed ones, by Playwright's channel) or `'bundled'` (the
  Chromium build staged for the app: Amazon served its 503 page to the installed
  Chrome). A rule matches a host by a RegExp, or by a domain and its
  subdomains. The default is BrickBudget's: Chrome, Edge, then a bundled one.
  A browser that failed to start is skipped for a minute (`launchRetryMs`), so
  the jobs behind it fail at once rather than each waiting out a launch.
- **Started by Playwright over its pipe only.** A debugging port or an
  inspector flag among `args` is refused (`launchArgs` throws). The window is
  real and parked off-screen (Cloudflare never cleared in headless mode), with
  no automation tells; `revealWindow(page)` brings it on-screen for the user
  to get past a consent wall or an "are you human" check.
- **One job at a time** (`withPage`, `scrape`), across every browser: a
  profile can be open only once, and one page at a time is a person's pace. A
  newcomer hears that it waits (`report`); `waiting` counts the queue. Each job
  has a limit (`timeouts.jobMs`, 4 minutes; `limitMs` per job): past it the job
  is given up (`'timed-out'`) and the browsers closed, so one that stopped
  answering cannot hold up the rest. The browsers close after 2 minutes idle
  (`idleCloseMs`; 0 closes them after every job, BrickBudget's way).
- **Opening a page** (`session.open`, `openPage`): a person-paced gap first
  (`pace`, 1.5 to 3.5 s), then the load; a Cloudflare challenge waited out; with
  `realPageMinChars` (BrickBudget: 200), a near-empty bot check page waited for
  until it reloads into the page; the cookie banner's button clicked (a
  selector, or the app's own step such as shop-teacher's `acceptConsent`); then
  `'bot-check'`, `'blocked'` (a captcha, Akamai's block page, the app's own
  `blocked` check) or `'http-error'` (a 5xx or 403 no challenge explains;
  `httpErrorBlocks: false` reads such pages anyway). A job that reads several
  pages (a search, then a product) calls `open` for each.
- **One result shape** (`ScrapeResult`): `shop`, `url` (after redirects),
  `title`, `price` (a number; `parsePrice` reads "38.990 Ft" or "1.234,56 €"),
  `currency` (ISO 4217), `image`, `source`.
- **Errors that say which shop and why** (`ScraperError`: `shop`, `reason`,
  `status`, `detail`): "amazon.de: the shop answered with an HTTP error (HTTP
  503)". `isScraperError(e, reason)` holds across the ESM and CommonJS builds.

**The bundled Chromium.** At build time, `stageBundledChromium({ target })`
stages the build the pinned `playwright-core` expects (`chromiumBuild()`) into
the folder the app keeps its Chromium in (`ms-playwright`), copied from
Playwright's per-user cache; it downloads nothing itself (pass the app's own
`download` for a machine whose cache lacks it). At start, the app
calls `useBundledChromium(folder)` before its first scrape. The bundled build
is for a headed browser (headless needs Playwright's separate headless shell).

## The local service (`desktop-kit/service`)

From CHROME.SERVICE (the user's answer: the service runs on the mini PC and on his own PC, and one of them holds
each app's lease at a time, CHROME.LEASE). A Chrome app (the web app on its Vercel site, open in Chrome) cannot scrape
a shop or run a job at four in the morning by itself; a small Node program on the PC does that for it, and the page
talks to it on `http://127.0.0.1:47380`. It is plain `node` running `bin/desktop-kit-service.mjs` from this
repository. The setup program (`bin/desktop-kit-setup.mjs`) puts it and the apps on a machine, and
`desktop-kit-setup.exe`, a small unsigned bootstrapper, starts that on a machine that has nothing yet (DK.INSTALL,
[below](#the-setup-program-and-the-exe)).

- **127.0.0.1 only.** It listens on 127.0.0.1 and nothing else (`0.0.0.0`, `::`, `localhost` and a `host` in the
  settings are refused before a socket opens), checks the address it got, and answers only a `Host` of
  `127.0.0.1:<port>` or `localhost:<port>`, so a DNS rebinding page is refused. It refuses to run with a Node
  inspector flag.
- **Services by name, each off until it is switched on.** Each app adds its own service (a module). The switch is
  per machine, in the user's profile, never in a repository. A service that is off is never imported, let alone
  started.
- **An app's modules register themselves.** The service reads the `desktop-kit.app.json` of each app installed on the
  machine and registers the modules it lists, so an app that adds a module to its manifest needs no `services add`
  (DK.SERVICE.MANIFEST-SYNC, [below](#the-modules-an-apps-manifest-lists)). The per-machine switch still wins.
- **Two kinds.** `leased`: a timed job or a scraper, which runs only on the machine that holds the app's lease.
  `local`: answers on this PC only (such as the Claude route), never leased, and starts as soon as it is on.
- **CORS from a list.** Only the apps' own origins, from a list in the profile, and pages on `http://127.0.0.1` get
  CORS headers: the one origin is named, never `*`, and no credentials are allowed. Any other origin gets a 403
  without them.
- **No browser of its own.** A scraper goes through `desktop-kit/scraper` (Playwright over its pipe). Nothing here
  starts a browser with a debugging port or attaches to one over CDP.

### The setup program and the exe

`bin/desktop-kit-setup.mjs` sets a machine up: desktop-kit, the apps chosen from `catalog/apps.json`, their services
and origins, the lease, the tray, the Startup shortcut and, on the mini PC, the daily update. It uses Node's built-ins
only, so it runs right after a clone, before `npm ci`. Each app's own details (its install steps, services, origins,
variable names and lease) are in `desktop-kit.app.json` at the app's root. The catalog and the manifests carry names
only, never a key and never a secret value.

**A machine with nothing on it: the exe.** `desktop-kit-setup.exe` is a small unsigned bootstrapper (Node's single
executable applications). It installs Git and Node.js LTS with winget when they are missing, downloads the newest
desktop-kit tag's source from GitHub over HTTPS, unpacks it into `C:\desktop-kit` (no shell, no 7-Zip, no temp
folder), makes that a clone, installs and builds it, and hands over to the setup program. It is unsigned (the decision
of 2026-10-22 for the apps' installers), so Windows usually warns once before it runs. Check its SHA-256 against the
`SHA256SUMS` of the same release first, in PowerShell in its folder:

```powershell
Get-FileHash .\desktop-kit-setup.exe -Algorithm SHA256
```

The exe, its build and the release carry no key and no secret, as `test/setupNoSecret.test.ts` checks in the sources,
the catalog, the app manifests beside the kit and, once built, in the exe.

**A machine that has the kit:**

```powershell
cd C:\desktop-kit
node bin/desktop-kit-setup.mjs
```

It asks the role (`mini`: the preferred lease holder, tray off, the daily update; `pc`: the user's own PC, which takes
the lease over while the mini PC is off and is updated only when he says so; `solo`: one machine runs every leased
job), the apps' folder, the apps, and each leased app's key file: its full path, or the name of a variable that holds
the path, never the key itself (`lease app add` copies it into the profile, and only then does the setup offer to
delete the downloaded file; `solo` copies nothing, so the key file variable points at the file given, which stays where
it is). Then it shows the plan, asks
`Go ahead? [y/N]` and runs it. `--plan` only shows the plan, `--answers <file.json>` takes the answers from a file
(`-` reads stdin). Plain variables and key file paths it sets itself; a secret (such as `BRICKBUDGET_CRON_SECRET`) it
only names, and the user sets it in PowerShell:

```powershell
[Environment]::SetEnvironmentVariable('<NAME>', '<the value>', 'User')
```

A user variable reaches only the programs started after it, so the last step runs in a new PowerShell window. It
checks the variables, starts the service and waits for `/health`:

```powershell
node bin/desktop-kit-setup.mjs finish
```

The choices are kept in `setup.json` in the service's profile folder, which refuses anything that looks like a key.
The running service reads it too: the apps it names (each with its folder), its apps folder and its role are where
the service finds the installed apps, and it then registers every module their manifests list by itself, at start,
on `reload`, after `update` and when a manifest changes, so the setup is needed once per machine and per app, not once
per module ([the modules an app's manifest lists](#the-modules-an-apps-manifest-lists)).

**Updates.** `update --check` tells what is behind. `update` moves the kit to its newest tag (`--to <tag>` for
another), fast-forwards each app (one with local changes is skipped, never reset), installs and builds again,
restarts the service and checks `/health`. On the mini PC the setup adds a daily Task Scheduler task,
`desktop-kit update`, at the quiet hour (04:00 unless `setup.json` says another). It runs `update --auto`: no
questions, and when the service does not answer after the update, it rolls back to the kit tag and app commits from
before it and starts again. The own PC has no such task: it is updated only when the user runs `update`.

An app whose repository the machine cannot read (a private one, no GitHub login there) is skipped, not failed: its
fetch or pull is refused for lack of access, so `update` says `<app>: ... so it is skipped (nothing in it is
changed)` with the way to send its commits (`desktop-kit-setup.mjs remote --apps <id>` from a PC that can read it),
goes on with the other apps, and ends with exit 0 and no rollback. `update --check` names such an app as not known
to be behind. A fetch that fails for another reason (no network) skips the app too, with git's first line and no hint
to send commits. A pull that fails for another reason still fails the run and rolls back as before. git never waits
for a login there (`GIT_TERMINAL_PROMPT=0`), so a daily task cannot hang on a prompt.

**The mini PC from this PC: the remote mode.** Run on the user's own PC, it sets the mini PC up over OpenSSH: Git and
Node.js with winget when they are missing, desktop-kit cloned into `C:\desktop-kit`, each leased app's key file copied
with scp straight from this PC into the mini PC's profile
(`%LOCALAPPDATA%\desktop-kit\service\lease\keys\<app>.json`, where `lease app add` keeps it), the user variables each
manifest names, set from this PC's own, and then the setup (role `mini`) and `finish` there. The keys and variables
it sends are for the mini PC only; the own PC keeps its own. First see what it would do, in PowerShell in the kit:

```powershell
node bin/desktop-kit-setup.mjs remote --dry-run
```

- **Where and as whom.** The host is `--host`, else `DK_MINIPC_HOST`, and `DK_MINIPC_IP` when that name does not
  resolve. The user is `DK_MINIPC_USER` (a name with a letter such as `á` works). The ssh key is `--key`, else
  `DK_MINIPC_KEY`, else `%USERPROFILE%\.ssh\id_ed25519_minipc`. Each is read from the user's variables when the
  process started before they were set.
- **ssh.** Every call is `ssh -i <key> -o BatchMode=yes -o StrictHostKeyChecking=accept-new`: never `ssh-add` or an
  agent, never `StrictHostKeyChecking=no`. A host key not yet in `known_hosts` is accepted on the first connection and
  checked from then on; `--dry-run` says which it is. The mini PC's ssh shell must be cmd (OpenSSH's default on
  Windows). An ssh session there has only the machine PATH of the moment sshd started (not the user's `WindowsApps`
  folder, where `winget` and `pwsh` live, and not Node or Git installed since), so every call after the first puts
  `C:\Program Files\nodejs`, `C:\Program Files\Git\cmd` and `%LOCALAPPDATA%\Microsoft\WindowsApps` on its PATH.
- **No value in sight.** The commands sent carry names and paths only. Each value goes over ssh's stdin and is read on
  the mini PC by `pwsh -NoProfile -NonInteractive` (Windows PowerShell when pwsh is missing), never with an
  execution-policy bypass and with no script file on either machine. The output names the variables, never their
  values, and the key files are copied, never opened.
- **Where the apps are, on this PC.** Each app's `desktop-kit.app.json` is read here, never on the mini PC.
  `--apps-source <folder>` says where: the folder that holds the apps' folders (`rawe_ceek`, `budget-tracker`, ...),
  like `C:\git_personal`. Without it, remote looks in the folder this PC's `setup.json` names for the app, beside the
  kit folder, beside the checkout the kit folder is a worktree of (so a run from an item's worktree finds the apps
  next to the main checkout), and in `setup.json`'s apps folder. When none has the manifest it names the folders it
  looked in and asks for `--apps-source`. The output says which folder each manifest was read from.
- **Where the apps go, on the mini PC.** `--apps-folder <path>` is their folder there, a full Windows path like
  `C:\git_personal`. Without it nothing is taken from this PC: the setup there uses the folder its own `setup.json`
  names (a re-run keeps it), else the folder beside its kit (`C:\`).
- **Options.** `--dry-run` shows the host and why, the user, the ssh key, the host key's state, the manifests' folders,
  the files to copy and the variable names, and does nothing. `--apps a,b` chooses the apps (else the ones set up on
  this PC).
- **An app whose repository the mini PC cannot read (a private one, no GitHub login there).** After the kit is cloned,
  remote asks the mini PC to read each app's repository once (`git ls-remote`, never a prompt). One it can read is
  cloned and pulled there as usual. For one it cannot, remote makes a git bundle on this PC from the app's clone (its
  `origin/main` or `origin/master`, so only what is pushed, never a local commit), copies it with scp to
  `%LOCALAPPDATA%\desktop-kit\bundles\<app>.bundle` and hands the setup there its path as the `bundle` answer. The
  setup makes the clone from the file (`git init`, origin set to the app's GitHub address, the bundle's branch
  fetched and checked out), or, when the clone is there, fetches the file into `origin/<branch>` (refs only) and the
  plan fast-forwards the branch (`merge --ff-only`, never a reset; a clone with local changes or on another branch is
  left as it is, with a warning). The bundle is deleted on both machines when the run ends. A bundle is a file of
  commits: no credential is sent, stored or needed. The app's folder on this PC must be a git clone (remote says so
  when it is not). `--dry-run` shows the plan line and connects to nothing. The same command later
  (`remote --apps <id>`) sends the newer commits.

  How the mini PC gets read access itself (a deploy key or a GitHub sign-in there) is the user's decision; neither
  is set up, asked for or stored by the setup. Until then the bundle is the way, and the daily update skips the
  app (below).

**Building the exe.** `npm run build:setup-exe` makes `release/desktop-kit-setup.exe` with `node --build-sea`, writes
`release/SHA256SUMS` and, when the installed 7-Zip 26.03 or newer (`C:\Program Files\7-Zip\7z.exe`) is there, packs
both into `release/desktop-kit-setup-<version>.zip`; an older or bundled 7-Zip is never used. There is no signing
step, and `release/` is never committed.

### Setting it up on both machines

On the user's own PC, in the repository he works in:

```powershell
cd C:\git_personal\desktop-kit
npm ci
npm run build
node bin/desktop-kit-service.mjs autostart on
node bin/desktop-kit-service.mjs start
```

On the mini PC, by hand from a git tag (the setup program above does the same; a new version is a newer tag checked
out and built, which its `update` does).

```powershell
git clone https://github.com/zgyorkei/desktop-kit.git C:\desktop-kit
cd C:\desktop-kit
git checkout <tag>
npm ci
npm run build
node bin/desktop-kit-service.mjs autostart on
node bin/desktop-kit-service.mjs start
```

To move the mini PC to a newer tag:

```powershell
cd C:\desktop-kit
node bin/desktop-kit-service.mjs stop
git fetch --tags
git checkout <newer tag>
npm ci
npm run build
node bin/desktop-kit-service.mjs start
```

**At sign-in, the way Skuggbyrån's broker starts.** `autostart on` writes a shortcut in the user's Startup folder
(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\desktop-kit service.lnk`). It points to the installed
`node.exe` with `"<repository>\bin\desktop-kit-service.mjs" start`, runs minimised and works in the repository.
`start` runs the service in the background, with no window, and returns once it answers. `autostart off` removes
the shortcut and `autostart status` shows it. It needs no admin rights.

**Or a Task Scheduler entry** in place of the shortcut (one or the other, never both). A sign-in trigger usually
needs an elevated PowerShell to register:

```powershell
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument '"C:\desktop-kit\bin\desktop-kit-service.mjs" start' -WorkingDirectory 'C:\desktop-kit'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
Register-ScheduledTask -TaskName 'desktop-kit service' -Action $action -Trigger $trigger
```

On the user's own PC the folder is `C:\git_personal\desktop-kit` instead.
`Unregister-ScheduledTask -TaskName 'desktop-kit service'` removes the entry.

### The switch and the services

The settings are one file in the profile, `%LOCALAPPDATA%\desktop-kit\service\service.json`. It is under Local, not
Roaming, because it belongs to this machine. `DESKTOP_KIT_SERVICE_HOME` moves the folder, and a folder inside a git
repository is refused. The first start writes the file with a new machine id, the computer's name, nothing
registered and nothing on. The log is `logs\service.log` in the same folder: it is rotated at about a megabyte, three
old files are kept, and anything that looks like a credential is redacted. Each service keeps its own files in
`data\<name>\`.

```json
{
  "machine": { "id": "5f0c1a2e-...", "name": "MINI-PC" },
  "port": 47380,
  "origins": ["https://lego-tracker.vercel.app"],
  "originsFrom": { "https://lego-tracker.vercel.app": "lego-tracker" },
  "services": {
    "lt-prices": { "module": "C:\\git_personal\\lego-tracker\\service\\prices.mjs", "app": "lego-tracker", "kind": "leased", "on": true, "manifest": "lego-tracker" },
    "lt-claude": { "module": "C:\\git_personal\\lego-tracker\\service\\claude.mjs", "app": "lego-tracker", "kind": "local", "on": false, "manifest": "lego-tracker", "offByHand": true }
  },
  "lease": "none"
}
```

`manifest`, `offByHand`, `gone`, `originsFrom`, `originsOff` and `pending` are the bookkeeping of the manifest sync
([below](#the-modules-an-apps-manifest-lists)); a file from before it has none of them, and every entry in it reads
as registered by hand.

A service is on only with `"on": true`. Any other value, a missing entry, or a module path that is not absolute
leaves it off (fail closed). An app's service is added once on each machine, and each machine switches it on or off
for itself:

```powershell
node bin/desktop-kit-service.mjs services add C:\git_personal\lego-tracker\service\prices.mjs
node bin/desktop-kit-service.mjs services on lt-prices
node bin/desktop-kit-service.mjs services list
node bin/desktop-kit-service.mjs services off lt-prices
```

`services add` imports the module to read its name, app and kind, without calling its `start`. It registers the
service off; `--on` switches it on at once. Each change tells a running service to read its settings again. `reload`
reads the settings and tries a service that failed again (its module is imported afresh); it does not load changed
code into a service that runs: that is what the restart below does. The other commands are `run` (the service in the
foreground), `stop`, `status`, `reload`, `restart`, `services remove <name>`, `log [lines]`, `where` and `help`.

### The modules an app's manifest lists

From DK.SERVICE.MANIFEST-SYNC (the user, 2 January 2027: one service that serves every Chrome app, always on, so an
app's services need only the desktop kit). A module is registered by `services add`, by the setup program, and by the
service itself: it reads the `desktop-kit.app.json` of each installed app and registers what the manifest lists and
the machine lacks. An app that adds a module to its manifest (BLOK.AI's `blok-projects` was the first) needs no command
on any machine.

- **Which apps.** Only those this machine already knows, never a scan of the disk: the apps `setup.json` names (each
  with its folder); the apps folder `setup.json` names, with the folder names of the catalog (`catalog/apps.json` of
  the kit); and the app root of every module already registered (the nearest folder above the module that holds a
  manifest, stopping at a repository's top), because a PC may be set up partly by hand. A folder with a manifest that
  none of these names is ignored, and so is a manifest whose `app` is not the id the setup gives its folder.
- **When.** At start; on `reload` (so `reload` is also how a person asks for it); after `update`, which restarts the
  service; when a manifest file changes (a file watch on each app's folder, read after half a second of quiet); and
  every 60 seconds, the slow look for a change a watch missed and for a module built since.
- **Which modules.** Those the manifest lists for this machine's role: `role` in `setup.json`, else inferred from the
  lease setting (`solo`: solo; the shared lease with this machine preferred: mini; anything else: pc). A module whose
  `roles` leave this machine out is not registered.
- **Registered.** A listed module whose file is there is imported once to read its name, app and kind (its `start` is
  not called), registered, switched on and marked `"manifest": "<app id>"`. A leased module keeps the lease rules: the
  lease decides whether it runs. A module registered by hand that a manifest lists is taken over as it is, with its
  switch untouched.
- **The switch of this machine wins.** `services off` records `"offByHand": true` and a sync never switches that
  module on, through any number of syncs and restarts; a module found off when a sync takes it over counts as off by
  hand. `services on` clears the record.
- **Gone.** A module the manifest no longer lists is switched off and marked `"gone": true`, shown as gone by
  `services list`, and kept: it is never deleted. Listed again, it is switched on again (unless it is off by hand).
- **Not built yet.** A listed module whose file is missing (such as SmakMal's `service/dist`), or that does not load,
  is kept as pending, with the manifest's build steps and the app's folder, in `services list` and once in the log,
  and is registered by the next sync after the file is there. Nothing else fails for it.
- **Names only.** A manifest with anything that looks like a key in it is refused, as `setup.json` refuses it; a
  manifest that is not valid JSON, or breaks a rule of the manifest, changes nothing of what it listed, with one
  warning. Nothing here reads a key store (no DPAPI, no Credential Manager): a key comes from the environment
  variable the manifest names, as before.
- **One log line per change.** Each change a sync makes (registered, took over, gone, back, origin allowed or
  removed) is one line in the service log, naming the manifest. A complaint about a manifest is logged when it
  appears, not again on each look.
- **Where it came from.** `services list` has a column for it: `manifest:<app id>`, or `by hand`, and notes such as
  `gone from its manifest` and `off by hand`. Modules listed and not registered yet follow as `pending` lines.
- **`services remove`** drops the registration, but a manifest that lists the module registers it again on the next
  sync; `services off <name>` is the switch that keeps it away, and the command says so.

```text
lt-prices     on   leased  lego-tracker  running   manifest:lego-tracker  C:\git_personal\lego-tracker\service\prices.mjs
lt-claude     off  local   lego-tracker  not running  manifest:lego-tracker  C:\git_personal\lego-tracker\service\claude.mjs  (off by hand: a manifest sync keeps it off)
service/dist/reminders.mjs  -  ?  smakmal  pending  manifest:smakmal  not built yet: run "npm run build:service" in C:\git_personal\smakmal
```

### Origins, and Chrome's prompt

```powershell
node bin/desktop-kit-service.mjs origins add https://lego-tracker.vercel.app
```

An origin is https (plain http only on 127.0.0.1 or localhost, for a dev server), with no path and no wildcard, and
never `*` or `null`. Origins are compared parsed and exact, so `https://lego-tracker.vercel.app.evil.example` does
not match. A preview deployment has an origin of its own: add it while it is in use and remove it afterwards
(`origins remove`). Pages on `http://127.0.0.1` (any port) are always answered, since only a program on this PC can
serve one. A page may use GET, HEAD and POST with `Content-Type` and `Authorization` headers.

**An installed app's manifest names its origins too** ([the modules an app's manifest lists](#the-modules-an-apps-manifest-lists)):
each `https://host` line of its `origins` goes through the same checks as `origins add`, one by one, and only for an
installed app. One that fails (`https://example.com:443`, `http://evil.example`, a wildcard, `*`, `null`, a path) is
refused with a log line and the others stand; a line with a `{placeholder}` is the setup's to fill in and is left
alone. `origins list` shows where each came from, `manifest:<app id>` or `by hand`. An origin a sync allowed goes when
its manifest stops listing it; one added with `origins add` is the user's and stays. An origin taken away with
`origins remove` is never allowed again by a sync, until it is added by hand again.

Chrome treats an https page calling `127.0.0.1` as a local network request. The service answers the preflight's
`Access-Control-Request-Private-Network` with `Access-Control-Allow-Private-Network: true`, and newer Chrome versions
also ask the user once per site for local network access. Allow it for the app's site. A refused prompt shows in the
page as a failed fetch, and is undone in the site's settings in Chrome.

```ts
const r = await fetch('http://127.0.0.1:47380/health?app=lego-tracker');
const health = await r.json();
if (health.app.holdsLease) {
  // this PC runs lego-tracker's timed jobs and scrapers
}
```

### The health route

`GET /health`, or `HEAD`; any other method gets a 405. It holds no secrets: no token, no settings, no module
paths, no origins and no folders of the PC. A failed service's error, and a running service's note (below), are
redacted, with paths replaced by `<path>`.

```json
{
  "ok": true,
  "service": "desktop-kit-service",
  "version": "0.1.0",
  "machine": { "id": "5f0c1a2e-...", "name": "MINI-PC" },
  "startedAt": "2026-11-20T06:00:00.000Z",
  "code": {
    "host": { "version": "0.2.2", "commit": "ebc957e", "fileTime": "2026-12-23T11:42:00.000Z" },
    "update": { "since": "2026-12-24T09:15:00.000Z", "what": ["desktop-kit", "lt-prices"], "restart": "waiting", "jobs": 1 }
  },
  "lease": { "mode": "solo", "apps": { "lego-tracker": { "holds": true, "holder": { "id": "5f0c1a2e-...", "name": "MINI-PC" } } } },
  "services": [{ "name": "lt-prices", "app": "lego-tracker", "kind": "leased", "state": "running", "since": "2026-11-20T06:00:01.000Z", "note": "the price list is not set", "loaded": { "version": "1.4.0", "commit": "9f2c1ab", "fileTime": "2026-12-22T18:03:00.000Z" } }],
  "app": { "name": "lego-tracker", "holdsLease": true, "holder": { "id": "5f0c1a2e-...", "name": "MINI-PC" } }
}
```

`app` is there with `?app=<name>`; with the shared lease it also carries `expiresAt`. A service's `state` is one of:

- `off`;
- `waiting`: on and leased, with the lease held elsewhere or not known;
- `starting`, `running` or `stopping`;
- `failed`: tried again on the next `reload`.

`code` is what the service runs (see [Updated code](#updated-code-the-service-restarts-itself)): `host` is the kit's
version, checked-out commit and newest file time as the process loaded them, each service's `loaded` the same for its
module (no folder of the PC), and `update` is there only while the disk holds newer code. `restart` in it is `ready`
(offered), `waiting` (asked, `jobs` still running), `restarting` or `manual` (this service runs in a window and cannot
restart itself).

A service may carry a `note` (the one line it set with `ctx.status`, shown after the state by `status`): a running
service that cannot do its job says why there. It is gone when the service stops or fails.

`/services/<name>/...` reaches a running service's own routes; while the service is not running it answers 503 with
the state. `/control/stop`, `/control/reload` and `/control/restart` are for the CLI only. They take POST only, need the token from
`control.json` (in the profile folder, written at each start), and refuse any request from a page (one with an
`Origin` or `Sec-Fetch-Site` header).

A service's `http` handler may be `async`. A throw, or a rejected promise, is logged and answers 500
`{"error":"Server error"}` when nothing was sent yet (the answer is ended when it had begun), and the host and its
other services go on.

### Updated code: the service restarts itself

A service that runs for days must not keep running code that was fixed meanwhile (DK.SERVICE.RELOAD-ON-UPDATE: the
service that ran from 21 December kept the 0.2.0 code and the apps' pre-fix modules for three days). The host stamps
its own code and each app module it loads, and looks again every minute:

- **The kit:** the built files under `dist`, `bin/desktop-kit-service.mjs`, the version in `package.json` and the
  checked-out commit (`.git/HEAD` read from the files; a worktree and packed refs are followed).
- **An app's module:** the module and the code files beside it (`.js`, `.mjs`, `.cjs`, `.ts` up to three folders down,
  never tests, `.d.ts` files or `node_modules`: a thin `prices.mjs` that loads `pricesService.ts` is covered), the
  version of the package it is in, and its repository's checked-out commit, which also shows a change in a folder next to
  the service's.

A stamp is built from file sizes and times, a version and a commit, never from contents. A change counts once it has
stayed the same for 30 seconds (a build writes `dist` for a while; a change that moves on starts the wait again, and one
that goes back to what was loaded is no update). A kit that is being rebuilt (`dist/service/cli.js` missing for a
moment) and a module file that is gone for a moment give no answer, so the next look decides.

**What is done about it: a restart of the whole process, not a reload of one module.** Node keeps every module a loaded
file imports, so reloading an app's entry file (`?v=<time>`) loads nothing of what it imports, a thin loader such as
`prices.mjs` keeps running the old `pricesService.ts`, and the host's own `dist` cannot be loaded again in the process
at all. A fresh process loads everything. The restart waits for a moment with nothing to cut off:

1. A job counts as running from its start to its end: `every()` and `daily()` runs of local and leased services (a leased
   run counts from before its claim), a request to a service's own routes until its answer is over, and what a
   service wraps in `ctx.work(fn)` (a scrape its own timer or an event starts; `work` also returns what `fn` returns).
   A tray click on a service's entry counts while it is handled.
2. With an update there and nothing running, the host stops every service (each one's `stop()` and abort signal, the lease
   handed back, the port and `control.json` let go of) and only then starts its successor: no job is cut off, and none
   runs in both processes.
3. If a job runs, the restart waits for it. Jobs that start meanwhile are not held, so a gap shows soon, until the update
   has waited 10 minutes: from then on no new job starts (a `daily()` day stays unmarked and a leased run unclaimed, so the
   successor runs it), and the restart comes when the last running job ends.
4. `desktop-kit-service run --quiet` (what `start`, the Startup shortcut and the broker run) starts the successor
   itself: it spawns `run --quiet` detached, waits up to 20 seconds for it to answer its health route and then ends. If the
   successor does not come up (it ended, or no answer), this process starts the service again with the code it has, logs
   the failure and tries no further automatic restart for 30 minutes. `run` without `--quiet` (a window) never
   restarts itself: it logs and shows the update, and the user stops it and runs it again.

`restart` asks for it by hand: `node bin/desktop-kit-service.mjs restart` answers `restart asked: 1 job still running, ...`
(and from then on no new job starts) or, when idle, waits for the new process and prints its status. A service from
before the restart existed answers 404 to it; stop and start that one once. The options of `startServiceHost` (for the
cases): `kitRoot`, `loadedKit`, `updateCheckMs` (60 s, 0 off), `updateSettleMs` (30 s), `autoRestart` (true),
`updateDrainMs` (10 min), `holdUpdatesUntil` and `onRestart` (without it the host never restarts itself and the tray
offers no restart).

**What you see.** `status` and the log show the host's code (`code: 0.2.2 (ebc957e), files of 2026-12-23T11:42:00Z`) and,
under each service, `loaded: <version> (<commit>), files of <time>`; while the disk holds newer code, `status` adds
`update: newer code on disk (desktop-kit, lt-prices) since ...; run "restart" (or use the tray) to load it` (or `restarting
when the 1 running job finishes`). The log says `code: host ...` at the start, `loaded <name>: ...` for each module,
`the code on disk is newer than the code loaded (...)` and `restarting to load ...`. On the tray, every icon's menu ends,
after a separator, with **Restart to update** (bold) and the tooltip ends ` - update ready`; after a click, or while a job
is still running, the entry reads *Restarting when the running jobs finish...* (greyed, tooltip ` - update waits for jobs`)
and then *Restarting...* (` - restarting`). The icon of the new process replaces it. With `autoRestart` on the host
restarts by itself as soon as nothing runs, so the entry shows mostly while a long job runs.

A restart gives the lease back and takes it again in the successor (a few seconds); a leased `every()` run whose interval
passes meanwhile is claimed by whichever machine holds the lease then. A service that holds a long-lived open response
(an event stream on its own routes) keeps the restart waiting for as long as it is open, because a request counts until its
answer is over: a service's routes answer and end (a page polls), and its own work goes through `ctx.work`.

### Writing a service

The app's module default-exports its definition (`defineService` only checks it; a plain object works too). Its top
level only defines, because it is imported only while the service is on; the work starts in `start`:

```js
// lego-tracker/service/prices.mjs
import path from 'node:path';
import { defineService } from 'desktop-kit/service';
import { Scraper } from 'desktop-kit/scraper';

export default defineService({
  name: 'lt-prices',
  app: 'lego-tracker',
  kind: 'leased',
  description: 'the daily price check',
  start(ctx) {
    const scraper = new Scraper({ profileRoot: path.join(ctx.dataDir, 'browser') });
    let last = null;
    ctx.daily('04:00', async () => {
      last = await scraper.scrape('https://shop.example/set/10497', ({ page }) => page.evaluate(() => document.title));
    }, { name: 'prices' });
    return {
      stop: () => scraper.close(),
      // GET http://127.0.0.1:47380/services/lt-prices/last
      http: (req, res, next) => {
        if (req.method !== 'GET' || req.url !== '/last') return next();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(last));
      },
    };
  },
});
```

The context gives:

- `name`, `app`, `kind` and `machine`;
- `log`: the service's lines in the service's log;
- `signal`: aborted when the service stops;
- `dataDir`: a folder of its own in the profile;
- `every(ms, job, { name })`: at least a second apart, never two runs at once. A leased service's `every` runs at
  least a minute apart, once per interval of the clock (the same intervals on both machines), and claims each
  interval's run through the lease first;
- `daily('HH:MM', job, { name })`: once a day at or after that local time, also on the first check after the PC
  wakes past it. A leased service claims each day's run through the lease first, so a hand-over between the machines
  runs it once. The day is marked done only after a run succeeds: a run that throws, or returns `{ retryAt }`, is tried
  again later the same day, with a backoff, until it succeeds or the day ends (see "A daily job that fails" below);
- `status(note)`: sets the service's one-line note (shown by `status` and the health route), or clears it with no
  argument. The note is redacted like an error and cut to 200 characters; it is cleared when the service stops or
  fails. Name what is missing (a setting's name), never a value. A kit older than this one has no `status`, so a
  module that must run on both calls `ctx.status?.(...)`.

A job's name (lower case letters, digits and hyphens) defaults to `every-<ms>` or `daily-HHMM`; a leased service
names its jobs when it has two of one kind, since the name is part of the run's record.

- `setCount(n)` and `addCount(n)`: this service's share of its app's number on the tray icon (below), for example
  the new films a timed job found while no window is open. 0 clears it; nothing happens while the tray is off;
- `appDataDir`: a folder shared by every service of the app (`apps/<app>` in the profile), for a setting several of
  them read; `hostUrl`: the host's own address (`http://127.0.0.1:<port>`), for a service that calls another
  service's routes;
- `tray`: the service's part of its app's tray menu (below): its own entries, a balloon, a status, the window events,
  exit and start at sign-in.

A service stops when it is switched off, when its lease goes, or when the service stops: `signal` aborts, its timers
end and its `stop` is called.

#### A daily job that fails

From DK.SERVICE.DAILY-RETRY (on 24 December 2026 lego-tracker's 04:00 price run failed on a Firestore quota error, 429,
which resets at 08:00 UTC, and nothing ran again that day, because the day had been marked before the run).

- **Done means succeeded.** `daily()` writes the day into `data/<service>/.daily.json` (job name -> day) only after the run
  succeeded: the job returned, or its promise resolved, with no `retryAt` in the result. A run still going is not marked.
- **A failure is tried again, with a backoff.** A job that throws (or rejects) is a failed run. It is recorded in
  `data/<service>/.daily-retry.json` (job name -> `{ day, failures, retryAt }`), and the next try is made at the first
  check from `retryAt`: **15 minutes** after the first failure of the day, **30 minutes** after the second, **1 hour** after
  the third and **every hour** after that (`DAILY_RETRY_BACKOFF_MS`). It goes on until the run succeeds or the local day
  ends; the next day starts afresh (a failure of an earlier day is ignored). The file is on disk, so a restart or a
  restart for an update keeps the backoff instead of trying at once.
- **A job may say when.** A job that knows when it is worth trying again returns `{ retryAt }` or throws an error that
  carries one; the value is a `Date`, epoch milliseconds or an ISO string. The host uses it in place of its own backoff
  (but at least a minute from now, `MIN_RETRY_MS`), and takes the run as failed whatever else the result says:

  ```js
  ctx.daily('04:00', async () => {
    try {
      await updatePrices();
    } catch (err) {
      if (err.code === 429) return { retryAt: '2026-12-24T08:00:00Z' }; // the quota resets at 08:00 UTC
      throw err;                                                       // any other error: the host's backoff
    }
  }, { name: 'prices' });
  ```

  `Object.assign(new Error('quota'), { retryAt })` does the same by throwing. A time that cannot be read is a failure with
  the host's backoff (logged). A retry time after midnight is not tried: the day ends first (the log says so), and the
  next day's run is a fresh one.
- **A missed run is made once (catch-up).** A run missed while the PC was off, asleep, or the service stopped, is made at
  the first check after, once, not once for each day missed (`dueDay` names today, never an earlier day). The same
  holds for a retry whose time passed while the PC was off: it is made once, at the first check after. While the app is
  paused or exited from the tray (`tray.held(app)`), no run or retry is made and nothing is marked: the first check after
  the pause ends makes it, once.
- **A stop is no failure.** A run cut off by a stop (the service's `signal` aborted, a restart for an update) is recorded
  with the failures as they were and a retry time of now, so the next process runs it at once.
- **`every()` is as it was**: a failed run waits for the next interval.
- **Leased services.** Each try claims the day's run through the lease again, so the record `jobs/<app>/<service>.<job>/<day>`
  counts the attempts: a daily run may have up to 24 (`DAILY_MAX_ATTEMPTS`; an `every()` run still 2). A machine
  whose record of its own failed run still reads `running` (the write of its end failed, as it does when the store's quota
  is what the run failed on) claims it again with `again`. If another machine has run the day, or the attempts are used
  up, the log says so and the day is marked done here. A claim that cannot tell (the lease's store out of reach) marks
  nothing and is asked again at the next check, no backoff. The backoff is kept on the machine whose run failed: when the
  lease moves to the other machine meanwhile, that machine, which has no failure of the day on record, tries at once.

#### Example: SmakMal's reminders

SmakMal's reminder sender is a leased service of the app `smakmal` (`service/sm-reminders.mjs` in the SmakMal
repository). Every 15 minutes, once per clock interval on whichever machine holds the lease, it POSTs to the
website's `/api/reminders/run` with `Authorization: Bearer <secret>`. It reads two environment variables at each call
and keeps neither: `SMAKMAL_URL` (the site's https address) and `SMAKMAL_CRON_SECRET`. With one missing it makes no
call and says so once, with `ctx.status` and one warning, naming the variable and never a value. A failed call is one
line in `reminders.log` in the service's `dataDir`, never the secret. The SmakMal README has the steps to register it.

### A daily backup of the app's Firestore data

The Chrome app's counterpart of the desktop's local backup: a service reads the account's documents over Firestore's
REST API as the shared lease's service account, and keeps them in the desktop's format and layout (`SyncCopy`,
`BackupWriter`): `state.json`, the newest copy, and `backup/state-<day>.bak`, one a day, the newest 7.

```js
// lego-tracker/service/backup.mjs
import { leaseFirestoreOf, startServiceBackup } from 'desktop-kit/service';

export default {
  name: 'lt-backup', app: 'lego-tracker', kind: 'local',
  start(ctx) {
    const backup = startServiceBackup(ctx, {
      // the key file the user's variable names, else the shared lease's; null: no key on this PC
      firestore: leaseFirestoreOf(ctx, { keyFileVariable: 'BRICK_TRACKER_FIRESTORE_KEY_FILE' }),
      account: () => process.env.BRICK_TRACKER_UID ?? null,
      spec: (uid) => ({
        docs: [`userSettings/${uid}`],
        queries: [{ collection: 'sets', where: { userId: uid }, subcollections: [{ id: 'priceHistory', appendOnly: 'createdAt' }] }],
      }),
      at: '05:00',
    });
    return { http: backup.http, stop: backup.stop };  // GET /status, POST /run, GET /files
  },
};
```

- **The key:** a service account key is read only by the service's own sign-in, never through a key store. With
  `keyFileVariable: 'NAME'`, the service reads the environment variable `NAME` that the user sets on this PC to the
  absolute path of the key file (outside every repository; the path rather than the JSON, since a Windows `setx` keeps
  1,024 characters and a key is about 2.4 KB). While it is set, that key signs in, whatever key the lease names, and
  the app need not be in the lease at all: the project is then the key's own `project_id` and the database
  `(default)` (a lease entry for the app still names a database, and its project). Only while the variable is not
  set does the lease's key file (in the kit's profile) sign in. The result is `null` (not set up on this PC) with no
  variable and no lease entry, or with the variable naming a file that cannot be read or holds no `project_id` and
  no lease entry; a sign-in that fails is reported with the variable's name in front, never the key or its path.
  Without `keyFileVariable`, only the lease is used, as before.
- **Where:** `<dataDir>/backup/<project>~<database>/<uid>/` by default, or `root` (absolute, outside every repository).
- **When:** once a day at or after `at` on each PC where the service is on (a `local` service, as every desktop kept
  its own), checked every 5 minutes; a failed run is tried again after 30 minutes.
- **What it reads:** single documents (`docs`), whole collections (`collections`) and the account's documents of a
  shared collection (`queries`, equality filters), with each found document's subcollections. The service account is
  not held to the rules, so the spec names exactly what is the account's.
- **A copy is whole or not made:** an answer whose body cannot be read (a timeout or a reset while a page streams, a
  proxy's page that is not JSON) or is JSON of the wrong shape is an error naming what was read, for a document, a
  collection page and a query alike, and the run fails: no empty page, no copy written, `state.json` and the daily
  files stay as they were. Only a document's own `404 NOT_FOUND` from Firestore means "no such document".
- **What it costs:** one read per document. An `appendOnly` subcollection (documents created and deleted, never
  changed, each with the server's time in that field) is read whole once and then only its newer documents. First
  reads of subcollections stop starting after 10,000 reads a run (`budget`), so a big account is copied over a few
  days; the status says how many wait.
- **A mass drop:** nobody is there to confirm one, so when more than max(3, 10%) of the account's own documents
  (those in the collections the spec names, not a queried document's subcollections) go at once, the copy before is
  kept for good as `backup/before-drop-<stamp>.json` and the new one written, whatever the writer's own count of every
  document says.
- **Its status:** `GET /status` (the store, the account, the last run and the last good one, the newest daily file's
  day) and `GET /files` (the copies, newest first, with their counts); no folder of this PC is in either.

### A service's own entries on the tray menu (CHROME.BT.TRAY-MENU)

`ctx.tray` lets a service of an app the tray names add to that app's menu. Every call does nothing when the tray is off
or does not name the app (a bad argument still throws), and everything a service set goes when it stops:

- `setEntries(entries)`: replaces the service's entries, 12 at most. An entry is `{ id, text }`, a check box
  `{ id, text, checked }`, `disabled: true` greys it, `{ sep: true }` is a separator. An id is letters, digits, `_`,
  `.` and `-` (40 at most) and unique among the service's entries. They sit between the page's quick actions and
  Changes waiting; on the menu the id is `svc:<service>:<id>`. They are not kept across a restart: `start()` sets them
  again;
- `onClick(cb)`: the one handler of a click on one of the service's entries, given the entry's own id. The menu does
  not toggle a check box itself: the handler changes its setting and calls `setEntries` again with the new state. A
  handler that throws is logged;
- `notify(title, text)`: a balloon from the app's icon (Windows' own notification area, 6 seconds); only while the host
  draws the icon; an empty or blank `text` sends no balloon (Windows refuses one, and it would end the tray host), a
  warning is logged;
- `setStatus(text)`: a short state appended to the tooltip (`BrickBudget: 0 new (none) - checking wishlist prices`, 63
  characters at most); `undefined` clears it;
- `windowOpen()` and `onWindow(cb)`: whether a window of the app has its page stream open (pwa-kit's
  `connectService`), and a callback when the first one opens (`true`) and the last one closes (`false`);
- `exit()` (also `quit()`, its old name): the app exits on this PC, as the tray menu's Exit does (below): its pages
  close their windows, its icon is removed, and this service stops with its timed jobs until a window of the app opens
  again. The state is kept in `tray.json`. The host itself keeps running, so the routes still answer, and so do the other
  apps' services. The call does nothing once the service has stopped, and nothing (a warning in the log) for an app none
  of whose pages has ever opened its event stream: nothing could bring that app back ("Exit only for an app whose page has
  linked", below);
- `autostart`: `get()` and `set(on)` for start at sign-in, the Startup shortcut `autostart on` writes. The host takes it
  from the CLI's `run`; a host started from code has none (`get()` is false, `set` throws) unless it is given
  `autostart: { get, set }`, so a case never touches the Startup folder.

### The tray icon (CHROME.TRAY)

While the service runs, each Chrome app the tray setting names has an icon of its own in the Windows notification
area (the user's pick A, one icon per app, shown always while the service runs):

- **the number**: the app's notifications as a red number on the icon (1 to 99, then `99+`), and a tooltip such as
  `BrickBudget: 3 new, 2 changes waiting`. The number is the page's own count plus each service's share
  (`setCount`); a page that reports its count takes the shares as seen. The counts are kept in `tray.json` in the
  profile folder, so they survive a restart;
- **a left click** opens the installed app through pwa-kit/browser's `openApp` with `--app-id`, which brings the
  window forward when it is open;
- **the right-click menu**: Open, the page's quick actions, the entries the app's services add (above), the changes
  waiting for the desktop (a click opens the app), Pause timed jobs (a check box: the app's `every` and `daily` runs
  are skipped while it is checked, and a skipped day stays unmarked), and Hide this icon until next close (not kept:
  the icon comes back when the app's last window closes or its number rises), and, after a separator, **Exit** (below),
  the last entry of the menu of an app whose page has linked (this default one and an app's own); none before that.

A quick action picked while a window of the app is open goes to that page as an `action` event and the window is
brought forward; otherwise the app opens at the action's page (`--app-launch-url-for-shortcuts-menu-item`). Only
actions of the reporting page's own origin are kept, 8 at most.

The icons are drawn by Windows' own signed PowerShell (System32, hidden) with a NotifyIcon per app, its fixed script
fed on its stdin: no script file, no `-EncodedCommand`, no compiled code, the way SKB draws its tray. When Explorer
restarts the icons are added again; a host that ends on its own is started again, 3 times. Off Windows nothing is
drawn.

The switch is per machine, on by default, but no icon shows until an app is named. On the mini PC, which has no
desktop to show it on:

```powershell
node bin/desktop-kit-service.mjs tray off
```

On the user's PC, one line per app, with the app id from `chrome://apps` (or pwa-kit's install):

```powershell
node bin/desktop-kit-service.mjs tray app brickbudget <chrome app id> --name BrickBudget
```

`--icon` takes an `.ico` or `.png` file for the icon (without one, a tile with the name's first letter) and `--color`
the tile's colour (`#rrggbb`). `tray status` shows the switch, the apps and their counts; `tray app-remove <app>`
takes an app off; `tray unexit <app>` brings an exited app back (Exit, below). When desktop-kit cannot import `pwa-kit/browser` itself, `tray pwa-kit <folder>` names a built
pwa-kit's folder (`none` clears it).

The tray should show the picture of the Chrome app on the PC, so name the `.ico` Chrome wrote for the app when it was
installed (`%LOCALAPPDATA%\Google\Chrome\User Data\Default\Web Applications\_crx_<chrome app id>\<name>.ico`, 8 to 256
px, so the 32 px face is not scaled down from a big picture), not a copy of the app's PNG:

```powershell
node bin/desktop-kit-service.mjs tray app smakmal <chrome app id> --name SmakMål --icon "<that .ico>"
```

The running service takes the change at once (no restart). It also follows the file (DK.TRAY.ICON-FOLLOWS): the host
draws a face once and keeps it, so each view carries the icon file's modified time and size (`stamp`), part of the host's
face key, and the service looks at each file every 30 s while the host is up. Chrome writes the `.ico` again when the app
is installed again (a new icon, or "uninstall and install"), and the next look sends the icon again and the host draws
it afresh; before this the old face stayed on the tray until the service restarted. A file that was not there at first is
drawn once it is, and the letter tile comes back if it goes. A picture of another size than 32 px is scaled down with
bicubic smoothing. The setting, in `settings.json`:

```json
"tray": {
  "on": true,
  "apps": { "brickbudget": { "appId": "<32 letters a to p>", "name": "BrickBudget" } }
}
```

The page's side is `connectService` from `pwa-kit/service` (pwa-kit 0.6.0). It uses two routes, both under the
origin list, and both 404 for an app the tray does not name (`<app>` is the tray's key, or the one app's tray name written
as a word, DK.TRAY.EXIT.GONE below):

- `GET /tray/<app>/events`: an event stream the page holds open while its window is (a `: ping` comment every 25 s;
  a quick action comes down it as `event: action` with `data: {"id":"...","url":"..."}`);
- `POST /tray/<app>` with `{ "count": 3, "pending": 2, "actions": [{ "id": "deals", "title": "Open the deals",
  "url": "https://.../deals" }] }`, each field optional, answered `{ "ok": true }` (a 400 for a body that is not
  one). It also takes `"title": "Brick Tracker - Deals"`, the page's `document.title` (80 characters at most; the 4 newest are
  kept): the name of the page's window, which Exit finds the window by (below).

#### An app's own menu and tooltip (CHROME.LT.TRAY-MENU)

The same `POST /tray/<app>` takes two more fields, kept in `tray.json` like the counts:

- `"status": "57 sets in Firebase, prices 1 Dec, 04:02"`: the tooltip's line in place of "N new" (120 characters at
  most, one line; the tooltip shows what fits in 63). An empty status gives the tray's own line back;
- `"menu": ["open", "action:refresh", "action:settings", "-", "services", "-", "autostart", "-", "quit"]`: the app's
  menu in its own order, 16 entries at most, from `open`, `actions` (all its quick actions), `action:<id>` (one of
  them), `services` (the entries its services add with `ctx.tray.setEntries`, above), `pending`, `pause`, `hide`,
  `autostart`, `quit` and `-` (a separator, shown only between two entries). Each entry shows once. `quit` (and `exit`) is
  accepted and places nothing: Exit is the last entry, whatever the menu names, once the app's page has linked (below). An empty list
  gives the menu above back. The default menu has `services` between the quick actions and Changes waiting, but a
  custom menu without a `services` token shows no service entries at all, so name it where they should sit.

Start with Windows is the one entry that exists only in an app's own menu: a check box for the service's own start at
sign-in, the same Startup shortcut as `autostart on | off` and `ctx.tray.autostart` (shared by every app, so each icon
that has the entry shows the same state). A host started from code with no `autostart` has none: the box stays off and a
click logs the failure.

pwa-kit 0.6.0's `connectService` sends only `count`, `pending` and `actions`, so a page posts the others (`status`,
`menu`, `title`) itself (the same route, the same origin rules).

#### Exit (DK.TRAY.EXIT)

The user, 2026-12-28: "the chrome apps should have an exit (close) option that truly closes them, not just to the
tray". The menu of every app whose page has linked (below), the default one and an app's own whatever it names, ends
with a separator and **Exit** (an update's "Restart to update" sits above them); before the link a greyed "Exit (open
its window once first)" stands there, so the missing entry is explained (DK.TRAY.EXIT.GONE, below). An app's old `quit`
token is this Exit,
so an app that reports it needs no change, and so is `ctx.tray.quit()` (now also `ctx.tray.exit()`). Exit does this, in
this order:

1. The app is **exited**: kept in `tray.json` (`exited: true`; a file from before it with `quit: true` reads as exited),
   so a restart of the service or a sign-in keeps it. Its timed jobs are held, its services are stopped (a running job
   is cut off by its `signal`; a leased service keeps its lease and its jobs are held, as with Pause, not handed to
   another PC) and **the icon is removed** (it is not kept with "(quit)" as the old Quit did). A click that was already
   on its way when the icon went does nothing.
2. Every open page is told to exit, and may try to close its own window (a fast path, not the way, see below):
   `GET /tray/<app>/events` sends

   ```text
   event: exit
   data: {"app":"brickbudget"}
   ```

   and, for a page built before it, the old `event: action` with `data: {"id":"quit"}` as well (so a page that only
   knows `quit` still closes). The stream is **not** ended by the service: a page that reconnects would look like the
   app opening again. A page's answer to `exit` is `window.close()`, but **Chrome lets a script close its own window
   only while the window has a single history entry (an app window as it was launched, before anything moved in it)
   or when the page opened the window itself**. A window that has moved (`history.pushState`, a navigation: nearly
   every real session) refuses it, with the console warning "Scripts may close only the windows that were opened by
   them.", and no in-page way round it works (measured with a real Chrome, 159, on this PC: pwa-kit's
   `docs/parity/PWA.SERVICE.EXIT-parity.md`, "What Chrome lets the page do (measured)"; an app window opened with
   `--app` is the same kind of window as an installed app's, which was not tried). So the page's close is a **fast
   path** for a fresh window (its stream ends with it), and **the host's close, in point 3, is the way**. pwa-kit's
   `connectService` hands `exit` to the app's own handler first, then closes the window (PWA.SERVICE.EXIT).
3. The tray host closes what is left of the app's windows: this is the close that works for a window that has moved, and
   the only one for a page that does not answer (an app built against an older pwa-kit). 1.5 s after the click, then
   every 2 s (twice at least, up to 4 times while a page's stream is still open), the service sends the host
   `{"close":{"app":..,"names":[..],"origins":[..]}}` and the host asks each of the app's own top-level Chrome windows
   to close with UI Automation (`WindowPattern.Close`, the same as
   the window's close button; nothing is killed) and answers `{"closed":"<app>","n":<windows closed>}` (the log
   line "the tray host closed N windows of it"). The host stays Windows' signed PowerShell 5.1 with its fixed script on
   stdin: only installed assemblies, no `Add-Type -TypeDefinition` and no script file. A window is the app's when
   - its **name** is the tray's name for the app (`--name`), or a title a page reported (`title`, above), exactly or
     before a separator (`Brick Tracker - Deals`, `Brick Tracker | Deals`). A Chrome app window's name is its page's
     title; measured on this PC, nothing else on the window says which app it is (its process is the browser's, shared
     by every app of the profile);
   - or the page's **origin** (`http://...`) is one the tray has seen (kept in `tray.json` as `origins`, 4 at most),
     where Chrome shows the page's URL to UI Automation. On this PC it does not: Chrome builds a web page's accessibility
     tree for a screen reader, not for a plain UI Automation client, so the page's document is empty and this only
     helps where it is there.

   Only a window of a `chrome.exe` process is looked at, so the same product's Electron desktop app (also a
   `Chrome_WidgetWin_1` window, often with the same title) is left running. A tabbed Chrome or Edge window
   (`<title> - Google Chrome`) is never closed, whatever its page. After the last pass,
   a page of the app whose stream is still open logs a warning ("a window of it is still open after Exit; it stays
   exited"): a window that refused both its page's close and the host's **only warns**, the exit stands. An app whose
   window title is not its tray name has to report its `title`, or the host finds no window of it to close.

   **A page that is saving first (DK.TRAY.EXIT.BT-SHEET-ON-EXIT).** The 1.5 s is for a page that has nothing to finish.
   A page that must finish something before its window goes (BrickBudget's last copy to its Google Sheet; the desktop
   app held its close for that, 15 s at most) says so in the event's answer: a report that is only the note
   `POST /tray/<app>` `{"exiting": true}`, and `{"exiting": false}` when it is done (pwa-kit's `connectService` does
   both for an `onExit` that returns a promise, and closes the window after the second). While a page is saving the
   service **sends the host no close**: the pass that was due waits, and goes ahead 0.5 s after the page says it is done
   (so the page's own close gets the moment first), or **15 s after the click** whatever the page says (a warning in the
   log: "its page was still saving 15 s after Exit; its windows are closed anyway"), or when the app's last page stream
   ends (the window went). The later passes follow as before. A page that sends no note keeps the timing above, and a
   note is heard only while the app has exited (one before the Exit click, or after the app came back, holds nothing).
   The note is not state: it is not kept in `tray.json`, changes nothing on the icon, and a body that carries only
   `exiting` is answered `{"ok":true}` and read no further. `exiting` must be `true` or `false` (a 400 otherwise). The
   report carries no page id, so one page's "done" ends the wait for all of the app's pages: an app with two windows
   open and one flushing should flush from one page only. The waits are the tray options `exitWaitMs` (15000) and
   `exitDoneMs` (500), for a test.
4. The app is back **only when a window of it opens**: its page's event stream connecting (the pin, the Start menu, a
   window of it). Then its icon, its jobs and its services come back
   as at a normal start, with the count and status it last had, and a pass of the host still closing windows stops. A
   report (`POST /tray/<app>`) from a page without a stream does not bring it back, and neither does a click.

A leased `every()` job (SmakMal's `sm-reminders`, every 15 minutes) is held by Exit in two places: the tick does nothing
for an exited app, and a run whose claim is still on its way when the service is stopped does not start the job (the
signal is already aborted; the run is ended as not done), so no call is made after Exit. A call in flight is cut off by
the job's `signal`. After a window opens again the job's next tick is the next quarter hour plus 1 s; it makes no call
when it starts. `test/serviceExitJobs.test.ts` runs this with the real host, tray and lease and a fake clock
(DK.TRAY.EXIT.SM-CHECK).

When no app has an icon left, the service and the tray host run on unseen (the other apps' services, the lease, the
routes and the next sign-in's icons need them; stopping would make "Exit" end the service for every app, which the user
did not ask for). `tray status` names an exited app: `exited (no icon, no timed jobs, until a window of it opens)`.

##### Exit only for an app whose page has linked (DK.TRAY.EXIT.UNLINKED)

Point 4 is the app's one way back, so an app whose page never opens that stream would be stranded by Exit: icon, timed
jobs and services off, and its window opening would do nothing. (Rawe Ceek was, before its page had pwa-kit's
`connectService`: on 2026-12-28 `tray status` showed it exited, with no way back.) The rule that prevents it:

- an app is **linked** once a page of it has opened `GET /tray/<app>/events` at least once. The first time, the tray keeps
  `linked: true` for the app in `tray.json` (never cleared; a report with `POST /tray/<app>`, which a page without a
  stream may send, does not link it) and logs "a page of it opened its event stream for the first time";
- **Exit is offered only to a linked app**: its menu has no Exit entry before that, only the greyed note "Exit (open its
  window once first)" (id `exit-wait`, after a separator; DK.TRAY.EXIT.GONE), which a click does nothing on; the Exit
  entry takes its place at once when the page first connects. A stale click on `exit` or `quit` does nothing, and
  `ctx.tray.exit()` and `ctx.tray.quit()` do nothing; each logs `not exited (...): no page of it has ever opened its
  event stream`. An app that never links has no Exit at all, and so cannot be stranded. `tray status` shows `(no Exit
  until a page of it opens its stream)` for it;
- an app that is **exited and never linked** (a `tray.json` written before this rule, or before the link was kept) is
  **returned when the service starts**: the icon, timed jobs and services come back, and the log says why. A linked app
  stays exited across a restart, as before;
- `tray unexit <app>` brings any exited app back at once, linked or not, without a window opening. A running service
  does it (it owns `tray.json`, so the CLI asks it on the control route `POST /control/tray-unexit?app=<app>`); with no
  service running the command changes `tray.json` and the next start runs the app.

```powershell
node bin/desktop-kit-service.mjs tray unexit rawe-ceek
```

An app that linked once and later ships a page without the stream is not caught by this: it can be exited, and
`tray unexit` (or opening a window of a page that connects) is the way back.

##### A page may name its app by the tray's key or its tray name (DK.TRAY.EXIT.GONE)

The user, 2026-12-29: "the exit button from the chrome apps has vanished, it was there yesterday". Exit had gone from
two of the four apps because they had never linked (DK.TRAY.EXIT.UNLINKED, above, took their Exit away on 2026-12-28):

- **Brick Tracker**'s deployed page opens `GET /tray/bricktracker/events`, while the tray's key for it is `lego-tracker`
  (its `name` is "Brick Tracker"): the route answered 404 `No tray for this app` and the page had never linked. The tray
  now takes the name a page uses for an app (`/tray/<name>` and `/tray/<name>/events`) as **the key, or else the one app
  whose key or `name` is the same word** (case, spaces, dashes and accents do not count: "Brick Tracker",
  `brick-tracker` and `bricktracker` are one word). The key always wins; a name that fits two apps, or none, is still
  404. The first page to use a name that is not the key is told in the log (`lego-tracker: a page names it
  "bricktracker" (the tray's key for it is "lego-tracker"); taken as the same app, but the page should use the key`),
  once per name until the service restarts, and the link, the report and the origin are kept under the key. Brick
  Tracker's page links the next time a window of it opens, with no new deploy of the page; its own fix is to say
  `lego-tracker` (a follow-up item for that repository).
- **Rawe Ceek**'s page is right (it says `rawe-ceek`) but no window of it has opened since it got `connectService`, so it
  has not linked yet: one window opened once links it.
- **BrickBudget** and **SmakMal** had linked, so their menus have Exit.

Until an app links, its menu ends with the greyed note "Exit (open its window once first)" instead of nothing, so the
missing Exit is not a mystery. Exit stays off an unlinked app (it would not come back by a window opening, see above);
the note is no entry the host acts on (`disabled`), never `exit`.

Whether Chrome itself ends with the last app window: measured on this PC on 2026-12-28 with a throwaway Chrome profile
and one app window of a local page, it had 10 to 14 chrome.exe processes with the window open and none within 9 seconds of the host closing that window (the
whole PC: 22 before and after, in two runs), so Chrome ends with its last window when nothing keeps it. Two settings can keep it
alive in the user's own profile: "Continue running background apps when Google Chrome is closed" (chrome://settings/system)
and an installed app or extension that asks for background permission; a service worker alone does not. This was not
read from the user's profile, and desktop-kit changes none of Chrome's settings: if chrome.exe stays after the last app
window closed, look there.

### The lease

The `lease` setting decides where the leased services run:

- `"none"` (the default): no lease, so no leased service runs here (fail closed). Local services still run.
- `"solo"`: this machine always holds every app's lease. Use it on one machine only: two machines on solo would both
  run the jobs.
- `{ "firestore": { "preferred": true, "apps": { ... } } }`: the shared lease (CHROME.LEASE, below). One machine
  at a time holds each app's lease, the mini PC preferred. This is the setting for the mini PC and the user's PC.
- `{ "module": "<absolute path>" }`: a lease module of its own. The module exports
  `createLease({ machine, log, dataDir })`, which returns a `Lease` with `state(app)` (never throws, never waits),
  `want(app)`, `release(app)`, `claimRun(app, job, slot, options?)`, `onChange(listener)` and `close()`. If the module
  fails to load there is no lease, and a lease whose state cannot be read counts as not held. `options` is
  `{ maxAttempts?, again? }` (`ClaimOptions`): the most attempts a run may have had (a daily run asks for 24, the
  default is the lease's own, 2) and whether this machine's own earlier attempt ended in failure though its record may
  still read `running`. A module written before it ignores them: a daily job's retries then stop at the module's own
  attempt cap, and the day is marked "run by another machine".

```powershell
node bin/desktop-kit-service.mjs lease
node bin/desktop-kit-service.mjs lease solo
node bin/desktop-kit-service.mjs lease firestore
node bin/desktop-kit-service.mjs lease module <the lease module's absolute path>
node bin/desktop-kit-service.mjs lease none
```

`lease` alone shows the setting. When an app's lease moves to the other machine, this one stops the app's leased
services and they wait. Local services are not touched.

### The shared lease (Firestore)

From CHROME.LEASE. The leased services (timed jobs, scrapers) run on the mini PC and on the user's PC, on one of
them at a time. Each app's lease is one Firestore document, `leases/<app>`, in the app's own Firebase project:

```json
{ "holder": "5f0c1a2e-...", "name": "MINI-PC", "preferred": true, "expiresAt": "2026-11-20T06:03:00Z",
  "writtenAt": "2026-11-20T06:00:00Z", "wantedBy": null, "wantedName": null, "wantedAt": null }
```

- **One winner.** A machine that finds the lease free or run out takes it with a compare-and-set: a Firestore
  commit that holds only if the document is still the version it read (or still missing). Of two machines starting
  together exactly one wins; the other reads the winner and waits.
- **Fifteen minutes, renewed every five.** A hold lasts 15 minutes and the holder renews it every 5 minutes
  (`LEASE_TTL_MS`, `LEASE_RENEW_MS`; LT.FIRESTORE-QUOTA.FIX-10, from 3 minutes and 1 minute). A renewal is one read
  and one write, and a machine that waits looks as often, so a PC on the lease costs 288 reads a day and the holder
  288 writes (1,440 of each before), against Firestore's free 50,000 reads and 20,000 writes a day for the whole
  project. The holder stops its leased services 15 seconds before its hold runs out if it could not renew (so when
  Firestore is out, about 14 minutes 45 seconds after the last renewal), and another machine takes a lease only 15
  seconds after it ran out, so the two never overlap even with clocks a few seconds apart. The cost is a slower
  hand-over: a holder that dies (its PC off or asleep) is replaced up to 15 minutes and 15 seconds after its last
  renewal, not 3 minutes and 15 seconds. A timed job still runs: a daily job stays due for the whole day after its
  time, and is marked done only by the machine that claimed it, so a holder lost just before 04:00 delays the run
  by up to that long, it does not lose it. The times are the defaults of `firestoreLease`'s `ttlMs` and `renewMs`
  options; the lease is one object for all the apps a host runs, so they cannot differ per app.
- **No stealing.** A live lease is never taken, by either machine.
- **The mini PC is preferred** (`lease preferred on`, on the mini PC only). When the user's PC holds the lease, the
  mini PC writes an ask into the document (`wantedBy`) and renews it every 5 minutes, and an ask counts for 15
  minutes. The user's PC sees the ask at its next renewal (up to 5 minutes later), stops the app's leased services
  (each `stop` is waited for, up to a minute), and then frees the lease, keeping the ask; the mini PC, which looks
  every 20 seconds while it asks, takes it. While a fresh ask is there, the user's PC does not take a free lease
  either. So the user's PC runs the jobs only while the mini PC is off, asleep or cut off.
- **Switched off, let go.** When the user switches an app's last leased service off on a machine (or removes the
  app from the shared lease, or stops the service), that machine frees the lease at once instead of letting it run
  out.
- **Local services are never leased**; they start as soon as they are on, with or without Firestore.

**Each run once.** A leased timed job claims its run first: one document per run,
`jobs/<app>/<service>.<job>/<slot>`, where the slot is the day (`2026-11-20`) for `daily` and the interval's start
(`2026-11-20T060000.000Z`) for `every`. The document is created once, so a run is never made twice: not after a
hand-over, not when both machines wake past 04:00. It is written `running`, then `done` or `failed`. A failed run may
be claimed once more (by the next machine that holds the lease, or the next interval's check), two attempts in all; a
`daily` run, which the host retries through the day with a backoff (DK.SERVICE.DAILY-RETRY, "A daily job that fails"),
may have up to 24 (`claimRun`'s option `maxAttempts`). A run that is still `running` (its machine crashed or went to
sleep in it) is never made again, since it may have done its work, with one exception: the machine that wrote it, when
it knows the run failed (the write of its end failed too, on the same quota error), claims it again with `again`.

**Fail closed.** With Firestore unreachable (no network, a refused sign-in, a missing database), a leased service
does not start, and a running one keeps running only until its hold runs out (less the 15 seconds), then stops.
Nothing runs on a guess. The log says so once, and once more when Firestore can be reached again; the lease is
tried again every 20 seconds.

**The health route** shows it (no project, no key, no path):

```json
"lease": { "mode": "firestore", "preferred": true, "apps": { "lego-tracker": {
  "holds": true, "holder": { "id": "5f0c1a2e-...", "name": "MINI-PC" }, "expiresAt": "2026-11-20T06:03:00.000Z", "role": "holder" } } },
"app": { "name": "lego-tracker", "holdsLease": true, "holder": { "id": "5f0c1a2e-...", "name": "MINI-PC" },
  "expiresAt": "2026-11-20T06:03:00.000Z", "role": "holder" }
```

This machine's `role` is one of:

- `holder`: it holds the lease and runs the app's leased services;
- `standby`: another machine holds it (`holder` and `expiresAt` say which and until when), or it is free and about
  to be taken;
- `asking`: the preferred machine has asked the holder for it back;
- `handing-back`: this machine is stopping its services to hand the lease to the preferred one;
- `unreachable`: Firestore cannot be reached, so nothing leased runs here (fail closed);
- `unconfigured`: the app has a leased service on but no Firebase project set here (`lease app add`);
- `off`: no leased service of the app is on here.

#### How Node signs in: a service account key in the profile

The service signs in to the app's own Firebase project as a **service account** made for this alone, with the
role Cloud Datastore User (`roles/datastore.user`): it reads and writes Firestore documents and can do nothing else in
the project. Its JSON key lives in the user's profile, `%LOCALAPPDATA%\desktop-kit\service\lease\keys\<app>.json`,
never in a repository, a package or a log: `lease app add` copies the key there, a key file inside a repository is
refused, and nothing prints or logs the key or a token (an error says only what Google or Firestore answered). The
key signs a short-lived token (an hour, Firestore's scope only), which is kept in memory only. No SDK and no new dependency: the
token is signed with `node:crypto` and Firestore is reached over its REST API.

Why not the user's own Google sign-in: its refresh token would reach everything the user can reach, would have to be
stored the same way, and is cut off by the user's password changes and Google's session policy, so the jobs would
stop without warning. A service account can do only Firestore in the app's project, and it can be revoked alone.

**The security rules need no change.** A service account signs in through Google Cloud's IAM, which Firestore's
security rules do not apply to; the rules apply to the app's web clients only. The web app's rules may keep denying
`leases/` and `jobs/` to every client (a rule that matches nothing already does).

**Setting it up** (once per app; lego-tracker as the example):

1. In the Google Cloud console for the app's Firebase project (the same project id), IAM and admin, Service
   accounts: create `desktop-kit-lease`, grant it Cloud Datastore User, then Keys, Add key, JSON. The key is
   downloaded once. If the organisation forbids key creation (`iam.disableServiceAccountKeyCreation`), the project's
   owner lifts it for this project.
2. On the mini PC, with the key file copied over (a USB stick, not a mail or a chat):

```powershell
node bin/desktop-kit-service.mjs lease app add lego-tracker <the downloaded key.json>
node bin/desktop-kit-service.mjs lease preferred on
```

3. On the user's PC, the same, without `preferred`:

```powershell
node bin/desktop-kit-service.mjs lease app add lego-tracker <the downloaded key.json>
```

4. Delete the downloaded key file on both machines (`lease app add` says so): the copy in the profile is the one in
   use. A running service follows each change at once.

`lease app add` takes the project from the key; `--project <id>` overrides it, and `--database <id>` names a database
other than `(default)`. Run again without the key file, it keeps the copy and changes only those. `lease app remove
<app>` takes the app out and deletes its key copy; `lease preferred off` makes a machine not preferred. A new key is
put in with `lease app add` again, after which the old one is deleted in the console. A lost or leaked key is deleted
in the console at once: that stops it everywhere.

**What it costs.** Per app, each machine reads the lease once a minute and the holder writes it once a minute: about
3,000 reads and 1,500 writes a day. A claimed run costs two reads and two writes, so an hourly job adds about 50 of
each. This is well inside Firestore's free quota (50,000 reads and 20,000 writes a day).

## A new app (`desktop-kit create`)

From APPS.TEMPLATE. The user: "any future application made as a proper application". Every new app of the user's
own starts from `template/`, the layout SmakMal already has:

- the web app at the root, Vite and React with react-router, on its Vercel site, with its server routes in `api/`
  (`lib/api.ts`, shared with the dev server `server.ts`);
- the PWA from pwa-kit (`pwa.config.ts`, `src/sw.ts`): installed from Chrome as an app window on the PC and on the
  phone's home screen, updating itself, with pwa-kit's navigation (a bar under 600 px, a rail from 600, the expanded
  rail from 1200) and quick actions;
- Firestore and Google sign-in through `desktop-kit/sync`, with the rules template (`firestore.rules`) and a small
  example collection (notes);
- the local service's modules in `service/`: a leased daily job and a local service whose key comes from an
  environment variable the user sets;
- a fixed loopback port of its own (below, "Ports"), and secrets read at run time, never built into the page.

On a PC the app follows "The standard: the Chrome app matches the desktop app" (below): `npm run app` opens it in a
1400 x 900 window in the desktop layout. The stack is the user's pick for the starter after APPS.CHROME.PLAN (a PWA
on pwa-kit plus the local service), so it has no Electron of its own.

From this folder, once the kit is built:

```powershell
node bin/desktop-kit.mjs create brick-notes C:\git_personal\brick-notes
```

Where the kit is a dependency, `npx --no desktop-kit create <name> [folder]` runs the same bin (`--no` keeps npx
from installing anything). The options: `--title "<title>"` (by default from the name), `--port <port>` (by default
the next free one below), `--pwa-kit <dir>` (pwa-kit's checkout; by default `PWA_KIT_DIR`, else `pwa-kit` beside
this folder) and `--no-kits`. The name is lower case letters, digits and hyphens, at most 42, and the folder is made
if missing and refused unless empty.

It copies `template/` with `__APP_NAME__`, `__APP_TITLE__`, `__APP_PORT__` and `__APP_ENV__` filled in, in the files
and their names (`gitignore` becomes `.gitignore` and `env.example` becomes `.env.example`: npm pack drops the one
and this repository's `.gitignore` keeps out the other). Then the kits step packs this kit and pwa-kit into the
app's `vendor/` (the app's `scripts/kits-refresh.mjs`) and points its `package.json` at the tarballs. **Temporary:**
until DK.RELEASE tags the kits, the app pins them as `file:vendor/...` tarballs; after it, the tags. It prints the
next steps; the new app's README holds the person's setup (the Firebase project, the Vercel project and its
variables, the sign-in domains, the first install, the local service on each PC).

The kit's tests make an app from the template (`test/create.test.ts`); `template/` itself is kept out of the kit's
type check and `npm test`, since its code needs the app's own packages.

## Ports

Each app has a fixed port on 127.0.0.1 for its dev server and preview, so its origin (the browser's storage, the
installed app, the local service's origins) never moves. `desktop-kit create` gives a new app the next free port from
47341 in steps of 10, reading this table, and prints the row to add here.

| App | Port |
| --- | --- |
| Brick Tracker | 47321 |
| SmakMal | 47331 |
| desktop-kit service | 47380 |

## Building and testing

ESM and CommonJS builds with their types, by tsup, for Node 22.

```sh
npm install
npm run build       # dist/
npm run dev         # rebuilds on every change, while an app links the kit
npm test            # builds first, then runs the tests (vitest)
npm run typecheck
npm run test:browser # the scraper in the installed Edge, against pages served on 127.0.0.1
```

The tests also load the built package by its name from CommonJS and from ESM,
so a broken export map fails them. `npm test` starts no browser; the browser
tests (`test/browser/`) start the installed Edge headless through Playwright's
pipe, never through a debugging port.

## Linking it from an app

**While it is developed**, the app's desktop package depends on the sibling
folder, and `npm run build` (or `npm run dev`) here keeps `dist/` current:

```json
"desktop-kit": "file:../../desktop-kit"
```

That is the path from `lego-tracker/desktop` (and from a `smakmal/desktop`
package); from budget-tracker, whose root package is the desktop app, it is
`file:../desktop-kit`. npm links the folder, so a rebuild here is seen at once.

**From a release**, the app pins the GitHub release tag's tarball, as
lego-tracker pins shop-teacher:

```json
"desktop-kit": "https://github.com/zgyorkei/desktop-kit/archive/refs/tags/v0.2.0.tar.gz"
```

The tarball needs no git and no SSH key, and the lockfile pins its checksum.
`dist/` is not committed on `main` (`.gitignore`), and a tag's source archive
holds only what is committed, so a release carries the build the way
shop-teacher does: the release commit (on a `release/vX.Y.Z` branch cut from
`main`) adds `dist/` with `git add -f dist`, and the tag points at that commit.
`main` never gets the `dist/` commit. v0.1.0 was cut before this and has no
`dist/`, so an app pins v0.2.0 or later.

To cut a release: bump `version` in `package.json` and `package-lock.json` on
`main`; on `release/vX.Y.Z` run `npm run build`, `npm run typecheck` and
`npm test`, then `git add -f dist`, commit, and `git tag -a vX.Y.Z`. Pushing
the branch and the tag is the owner's step.

## Secrets

Never committed: `.env` files, `oauth-client.json`, `app-config.json` and
`google-session.bin` are in `.gitignore`. An app keeps its own.

## The standard: the Chrome app matches the desktop app

The user, 2026-11-23: "do the same for lego tracker and smakmal, and this should be standard for all future developments for my own applications". On a PC, each of the user's own Chrome apps acts exactly like its desktop app, in looks and in function. The desktop layout shows in a PC-sized window; the phone keeps its own layout.

What a browser cannot do runs in the local service and its tray. Any key the service needs comes from an environment variable the user sets, never from an OS key store. Links to other sites open in a Chrome tab.

Every new app, and every change to an app, for the user's own applications is checked against this standard. Where a desktop feature has no Chrome counterpart yet, the work writes a parity page like the BrickBudget one (CHROME-BT-PARITY-2026-11-23.html, in the orchestrator's reports folder), and every gap becomes a work item after the item it extends.
