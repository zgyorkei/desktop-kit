# The sync standard for the desktop apps

**Status: approved, 2026-11-15** (DK.SYNC.AUDIT). The user's picks:
- **D1-A**: Firestore first.
- **D2-C**: SmakMal keeps sharing its project.
- **D3-A**: BrickBudget uses its existing project.
- **D4-A**: LEGO Tracker drops the Drive mailbox and keeps "On this PC only".

Sections 3 and 4 are written for these picks. `sync-plan.html` beside this file is the same plan as a page.

The user's words: "desktop kit: every project has its own firebase so sync doesn't rely on the desktop app running
(like lego-tracker), budget-tracker and smakmal follow same method (sync to firestore, local backup)".

## 1. In short

- **SmakMal already works this way.** The phone and the website read and write Firestore directly, with Firestore's
  offline copy on disk, and nothing needs the desktop. What it lacks is a local backup, and it shares its Firebase
  project with acn-ultra-balaton.
- **LEGO Tracker works this way only in its Firebase mode.** Your installed app uses that mode: storage `both`, with
  Drive on. The app also has a Google Drive mailbox and an "On this PC only" mode, and in both of those the phone waits
  for the desktop or cannot reach the data at all. Its website keeps Firestore's copy in memory only, so a change made
  offline is lost if the page reloads.
- **BrickBudget does not use Firestore at all.** The data lives in the desktop app's own browser storage. The phone
  reads a copy that the desktop publishes to Google Drive. Each phone edit is a request that waits for the desktop's
  next round: every 2 minutes, and only while the desktop runs, is signed in and shares.
- **BT.RECURRING-WAIT has the same cause** (section 6). It was fixed in 0266472, but the design that produced it
  remains until BrickBudget moves.
- **The standard:** each app has its own Firebase project, except that SmakMal keeps sharing its project with
  acn-ultra-balaton (the user's pick, D2). Firestore is the store of record. Every device, the
  desktop included, reads and writes Firestore directly, and changes made offline are queued by Firestore itself.
  Every PC keeps a daily backup file. The desktop's background services (price scrapes, lookups, reminders) are
  optional helpers, never a precondition for editing.

## 2. How each app syncs today

| | BrickBudget (budget-tracker) | LEGO Tracker (lego-tracker) | SmakMal (smakmal) |
| --- | --- | --- | --- |
| Firebase / Google project | `project-4487989f-6cd2-44af-a40`. A Firebase web app exists, but Firebase Auth is used only when the desktop page runs in a plain browser. No Firestore. | `gen-lang-client-0093247413`, named database `ai-studio-1194a9a5-...`. Its own project. | `gen-lang-client-0703223976`, named database `ai-studio-3518b938-...`. **Shared with acn-ultra-balaton**, which has its own database in the same project. |
| Store of record | The desktop's localStorage (`%APPDATA%\BrickBudget\Local Storage\leveldb`, about 0.78 MB): `brickbudget_budgets_v2`, `_future_v2`, `_categories_v1`, `_group_versions_v1`, settings | Firebase mode: Firestore, plus the desktop's local-first copy (`%APPDATA%\Brick Tracker\data\<sub>\state.json`), synced both ways. Local mode: the local copy only. | Firestore only |
| Where the phone's writes go | One file per change (`change-<time>-<id>.json`) in the Drive folder "Changes from the web page" (`drive.file`) | Firebase mode: Firestore (`updateDoc`, changed fields plus server time). Drive mode: an `ops-*.json` batch in the Drive app-data folder. | Firestore (`updateDoc`, `onSnapshot` listeners) |
| What the phone needs the desktop for | **Every change**: it shows as "waiting" until the desktop applies it and publishes `budget.json`. Also creating a month, editing loans, and reading a shop link. | Firebase mode: only refreshes without Gemini and the 04:00 daily run (`desktopStatus` and `refreshRequests` handshake). Drive mode: every change. Local mode: no phone at all. | Nothing. AI calls go to Vercel `/api`, and reminders come from Vercel's schedule; the desktop is a backup timer only. |
| Offline edits | Phone: pending changes in localStorage (`brickbudget_web_pending_v1`), replayed on every render | Website: memory cache only (`src/lib/firebase.ts:25`, a deliberate choice, `src/data/firestoreSync.ts:45-48`), so an offline edit is lost on reload. Desktop: its local copy. | `persistentLocalCache` with multi-tab (`src/firebase.ts:12`) |
| Conflicts | Changes applied in the order they were made, with no version check, so the last write wins. Refused changes carry a reason (kept in memory only). | Firestore: last write wins per field. Desktop copy: its own unsent field wins. A server snapshot that would remove more than max(3, 10%) of the sets is held. | Field writes for items; the whole value is overwritten for `planData`, `itemsData` and preferences (last write wins on the whole plan or list) |
| Local backup | **None.** One copy inside the same localStorage before BT.CATEGORY.MIGRATE, a partial Drive copy, and a one-way Sheets export. | 7 daily `backup/state-<day>.bak`, atomic writes, an empty copy never saved over a full one, registries and planned list every 6 h | **None**: Firestore's offline copy only, removed at sign-out |
| desktop-kit | not used | not imported (still its own copy of the store and Drive mailbox) | `google-signin`, `shell`, `packaging` |

## 3. The standard (as picked)

### 3.1 Each app has its own Firebase project, its config read at run time
- One Firebase project per app, with Google as the only sign-in. The exception is SmakMal: it keeps sharing
  `gen-lang-client-0703223976` with acn-ultra-balaton (D2-C). Each has its own named database and rules there, so the
  kit treats a database id, not a project, as an app's store. The desktop signs in with desktop-kit's
  `google-signin` and passes the ID token to Firebase (`signInWithCredential`), as SmakMal and LEGO Tracker already do.
- The Firebase config is read at run time (the desktop's `app-config.json`, the website's build variables on Vercel),
  never baked into the desktop's packaged web build. This is the packaging guard as it stands.
- The installed phone app signs in by redirect through the site's own `/__/auth` path, rewritten to the project's
  `firebaseapp.com` in `vercel.json`, as SmakMal does. A popup is unreliable in a Home Screen app.

### 3.2 Firestore is the store of record; every device reads and writes it directly
- The phone, the website and the desktop all read and write Firestore through the SDK. No device applies another
  device's changes, and nothing waits for the desktop.
- **One document per thing a person edits**: an expense, an income, a wishlist item, a set, a kitchen item. An edit is
  one field-level `updateDoc` with `updatedAt: serverTimestamp()`, and the rules require `updatedAt == request.time`,
  as LEGO Tracker's do. Editable lists are never stored as arrays, or as maps that a delete could leave half-filled.
- **A change that touches several documents** (a fixed expense copied into later months, cooking that uses up several
  items) is one batched write from the device that makes it. Copies get ids derived from the change (BrickBudget's
  `fixedCopyId`), and amounts are changed with `increment()` or a transaction, never by reading a value and writing it
  back.

### 3.3 Offline edits
- `persistentLocalCache` with `persistentMultipleTabManager` on every device, the desktop included. Firestore keeps
  the changes made offline on disk and sends them when the device is online again.
- The page shows "N changes not sent yet", read from Firestore's pending writes. This replaces "N changes waiting for
  the desktop app" and goes to zero as soon as the device is online, whether or not the desktop runs.

### 3.4 Conflicts
- The last write wins per field, in the order the server receives them. Two devices editing different fields of one
  expense both keep their edit.
- An edit made offline to something deleted elsewhere fails with NOT_FOUND. The page names the change and what
  happened to it, and the reason survives a reload (it is kept on disk, not in memory).
- LEGO Tracker's mass-delete guard moves into the kit's backup writer: a copy that would drop more than max(3, 10%)
  of the items does not replace the day's backup until the user confirms.

### 3.5 Local backup on each machine
- Every PC where the desktop app is signed in keeps `%APPDATA%\<App>\accounts\<uid>\state.json`. It is a copy of that
  account's Firestore data, written by desktop-kit's `AccountStore` after a quiet second. It also keeps
  `backup/state-<day>.bak`, one per day, the newest 7. The rules for writing it are the store's: atomic, a broken file
  set aside rather than overwritten, no empty copy over a full one.
- It is a backup, not a working copy. Restoring is an explicit menu action, "Restore from a backup...". It shows the
  backup's counts, writes the current Firestore data to `backup/before-restore-<stamp>.json` first, then replaces the
  data.
- The phone and the website get "Download a copy" (JSON) in their settings. Firestore's offline copy is not a backup.
- A backup never holds a secret: push subscription keys and tokens are left out.

### 3.6 Background services talk through Firestore, and are optional
- Price scrapes, product lookups and SmakMal's backup reminder timer run on whichever desktop has them switched on
  (DK.SERVICES-SWITCH: on the always-on mini PC, off elsewhere).
- They use LEGO Tracker's handshake, made general. The desktop writes a heartbeat document. The phone writes a job
  request. A desktop claims the request in a transaction and writes the result into Firestore.
- When no desktop runs, the phone can still edit everything. Only the job waits, and the page shows it as "waiting for
  a PC with the service on".

### 3.7 What desktop-kit gets (DK.SYNC)

| Part | Runs in | Holds |
| --- | --- | --- |
| `desktop-kit/sync` | browser (phone, website, desktop page) | `openFirestore(config)`: the persistent offline copy, multi-tab, the named database. `pendingWrites()`: the "not sent yet" count. A batch writer (at most 400 writes per batch). Field-update and `serverTimestamp` helpers. A `deleted elsewhere` outcome kept on disk. `downloadCopy()`. |
| `desktop-kit/sync/jobs` | browser | The heartbeat and the job requests (claim, finish, cancel, in transactions), from LEGO Tracker's `useDesktopWorker`. The services switch is read here. |
| `desktop-kit/sync/desktop` | Electron main | The backup writer on `AccountStore`, fed from the page over `appIpc`. Restore, with the copy written first. The mass-delete hold. |
| `desktop-kit/sync/migrate` | both | `migrateOnce`: the copy as it was, a batched upload, a read-back check of counts and sums, and a `meta/migration` marker so a second PC never uploads again. A failed check deletes what it wrote and leaves the old path in place. |
| rules template | docs | Owner-only per-user rules, the `updatedAt == request.time` check, and the heartbeat and job rules, for each app to adapt |

`desktop-kit/drive` and `drive/desktop` (the Drive mailbox) are removed once LT.SYNC.ON-KIT has taken LEGO Tracker
off them (D4-A). No other app uses them.

## 4. Per app: what changes, the one-time move, the Firebase console

### 4.1 BrickBudget (budget-tracker): the largest change
**What changes**
- Its data moves into Firestore, in the project from D3:
  - `users/{uid}/months/{YYYY-MM}`: the month's own fields
  - `users/{uid}/entries/{id}`: one per income, fixed expense, variable expense, loan or pulled-in wishlist item, with
    its month and its `recurringId`
  - `users/{uid}/wishlist/{id}`
  - `users/{uid}/meta/{categories | groupVersions | settings}`
- BT.SYNC.ON-KIT sorts the other localStorage keys (feeds, movies, recipes): data the user made moves, caches the
  desktop can rebuild stay local.
- **The phone writes Firestore directly.** These are removed: the Drive folder "BrickBudget web", `budget.json`, the
  change files, `sendQueue`, `useWebSync`, `waitingRows`, the double apply, and the replay on every render.
- **New on the phone:** Firebase Auth with a kept session. This also replaces the one-hour Google token for data
  access; coordinate with BT.SIGNIN-LASTS, which is under way.
- **Fixed-expense propagation** becomes one batched write by the editing device, using `fixedCopyId`. `propagateLoans`
  gets derived ids too; today they are random (`recurringExpenses.ts:237`).
- **Reading a shop link** for a wishlist item added on the phone becomes a job (3.6). Creating a month and editing
  loans stay desktop-only, as a choice in the page rather than a technical limit.
- **Unchanged:** the Sheets export (one way, on close), which now reads from Firestore, and the gift registry page
  published by git.

**The one-time move** (on the desktop, the only machine that holds the data)
1. Empty the queue: the phone's waiting count is 0 (one last desktop round), or what still waits is listed and kept.
2. The copy as it was: every `brickbudget_*` key goes to `%APPDATA%\BrickBudget\backup\before-firestore-<stamp>.json`,
   together with the Drive folder's `budget.json` and any `change-*.json`. The copy is read back. If that fails, the
   move stops.
3. Upload with `migrateOnce`: the existing ids are kept, and the `meta/migration` record holds the counts and a hash
   of the source.
4. Check: the count and sum per month, and the number of wishlist items, read back from Firestore, must equal the
   copy. Otherwise what was written is deleted and the app stays on the old path.
5. Switch: the desktop runs on Firestore. The phone build is deployed **on the user's go**, and so is the desktop
   rebuild. The Drive folder is kept for 30 days, then the desktop asks whether to remove it.

**In the Firebase console** (with D3's recommendation)
1. Open https://console.firebase.google.com and select project `project-4487989f-6cd2-44af-a40`.
2. Build > Firestore Database > Create database: production mode, a European location (for example `europe-west3`,
   Frankfurt). The location cannot be changed later.
3. Build > Authentication > Sign-in method > Google > Enable.
4. Authentication > Settings > Authorized domains: add `brickbudget.gykovacszoltan.hu`.
5. Firestore > Rules: paste the `firestore.rules` that BT.SYNC.ON-KIT writes, then Publish.
6. In Vercel (the BrickBudget project): add the web app's config as the `VITE_WEB_FIREBASE_*` variables that
   BT.SYNC.ON-KIT names.

### 4.2 LEGO Tracker (lego-tracker)
**What changes** (with D1-A and D4-A)
- The website and phone keep their Firestore path, which is already the standard's. They switch to the persistent
  offline copy (today: memory only).
- The desktop stops being local-first. Its page reads and writes Firestore like the website, and its local copy
  becomes the kit's backup (same folder, same 7 daily backups).
- The Drive mailbox is removed, along with the Drive checkbox in setup.
- "On this PC only" stays as the choice for an install with no Firebase project. In that mode there is no phone, as
  today.
- `desktopStatus` and `refreshRequests` move onto `desktop-kit/sync/jobs` under their current names, so the rules do
  not change.
- The setup defaults are made to agree. Today a first run preselects "On this PC only", while a saved config without
  `storage` counts as `both`.
- **This is a behaviour change on the desktop.** LT.SYNC.ON-KIT's "behaviour unchanged" holds only with D1-B.

**The one-time move:** there is no data to move, because Firestore is already the store.
1. Send what is not sent yet: the desktop's unsent local edits are pushed first (`planPush` drained), and the
   switch waits until that is done.
2. The copy as it was: `state.json`, `history/` and a Firestore export go to `backup/before-kit-<stamp>/`.
3. The Drive app-data files are kept for 30 days, then removed.

**In the Firebase console:** nothing. The rules are unchanged.

### 4.3 SmakMal (smakmal)
**What changes:** the desktop gains the kit's backup and restore (3.5), and the phone and website get "Download a
copy". Everything else stays: the Firestore path, the rules and the offline copy. SmakMal moves onto the kit's
`openFirestore` and `pendingWrites`, which match what it does now.

**Its project:** it stays in `gen-lang-client-0703223976`, shared with acn-ultra-balaton (D2-C). Its database, rules,
OAuth client and Vercel settings do not change.

**The one-time move:** none. The first backup is written as soon as the desktop opens on the new version.

**In the Firebase console:** nothing.

## 5. Decisions for the user

Each decision's recommended option is marked. The user's pick follows each table.

**D1. Where each device's working copy lives**

| | Option | Gains | Costs |
| --- | --- | --- | --- |
| **A (recommended)** | **Firestore first**: Firestore with its offline copy is the working copy on every device; each PC writes a backup file | One sync path, the same code on the phone and the PC; nothing waits for the desktop; the least code to keep correct | LEGO Tracker's desktop loses its local-first engine; a wiped app profile downloads the data again |
| B | **The PC first** (LEGO Tracker's `both` mode, made the standard): each desktop keeps the working copy in `desktop-kit/store` and syncs it both ways with Firestore; the phone writes Firestore directly | LEGO Tracker unchanged; the PC works offline for any length of time from its own file | Two sync engines (push queue, unsent fields, mass-delete hold) to bring into BrickBudget and SmakMal; the most code |
| C | **A change log**: every device appends its changes to a log in Firestore and folds the log into its view; a periodic snapshot compacts it | Merges in a fixed order, full history, undo | Every app's data layer rewritten; reads grow with the log until it is compacted |
| D | **A server applies the changes** (Cloud Functions): devices write requests, a function checks and applies them | Keeps BrickBudget's validator and refusal reasons, on Google's servers instead of the desktop | The Blaze pay-as-you-go plan (a card) on each project, the Firebase CLI for every deploy, and the phone still waits, now for the function |

**Picked: A, Firestore first.**

**D2. SmakMal's own Firebase project.** SmakMal shares `gen-lang-client-0703223976` with acn-ultra-balaton. Each app
has its own database and rules there; what they share is the sign-in user list, the authorized domains and the
quotas.

| Option | Gains | Costs |
| --- | --- | --- |
| **A (recommended)** Keep the project as SmakMal's; acn-ultra-balaton moves out later | No move for SmakMal: household members, invites, push subscriptions and its OAuth client stay | The project is shared until acn-ultra-balaton moves (a separate item) |
| B Move SmakMal to a new project now | A clean project of its own at once | A new project gives every Google user a new uid, so `users/`, `members/` and `ownerId` must be re-keyed by email. Every household member signs in again, push subscriptions are made again, and the Vercel settings, the `vercel.json` rewrites and the desktop OAuth client all change. |
| C Keep sharing | No work | The standard's "its own project" does not hold for SmakMal |

**Picked: C, keep sharing.** SmakMal stays in `gen-lang-client-0703223976` with acn-ultra-balaton. No move is
planned, and no item is queued for one.

**D3. BrickBudget's Firebase project**

| Option | Gains | Costs |
| --- | --- | --- |
| **A (recommended)** Add Firestore to its existing project `project-4487989f-...` | It already has the Firebase web app, the desktop OAuth client and the phone's client id, so the desktop's sign-in works with Firebase without safelisting | The project keeps its generated name (the display name can be changed) |
| B A new Firebase project named for BrickBudget | A readable project id | A new web app, desktop OAuth client and consent screen; the phone's client id changes |

**Picked: A, its existing project.**

**D4. LEGO Tracker's Drive mailbox and "On this PC only" mode**

| Option | Gains | Costs |
| --- | --- | --- |
| **A (recommended)** Remove the Drive mailbox; keep "On this PC only" for an install with no Firebase | The mode that depends on the desktop is gone; someone without Firebase can still use the app | LEGO Tracker keeps two data paths (Firebase, and local with no phone) |
| B Remove both: Firebase is required | One data path in the app | An install with no Firebase project can no longer start |
| C Keep all three | No change | The Drive path still makes the phone wait for the desktop |

**Picked: A, remove the Drive mailbox and keep "On this PC only".**

## 6. BT.RECURRING-WAIT shares today's cause

The bug: an edited fixed recurring expense stays "waiting" on the phone. It was fixed in 0266472; the test is
`test/recurringWait.test.ts`. Its causes come from the design in which **the phone only proposes changes and the
desktop alone applies them**:
- One change is replayed on different data three times: in the phone's preview on every render, and in the desktop's
  two applies (`useWebSync.ts:153` and `:156`). Any id not derived from the change differs between them. Random copy
  ids made a later edit be refused as "deleted on the desktop".
- "Waiting" can only end when the desktop publishes a copy that names the change. That needs the desktop running,
  signed in and sharing. A change it never answers waits forever, and today "Forget it" is the way out.

Still open after the fix:
- the double apply
- `propagateLoans`'s random ids (dormant: the phone cannot edit loans)
- no test of the user's exact case (a recurring expense created on the desktop and edited on the phone, through
  `useWebSync`)
- refusal reasons kept in memory only

Under the standard all of these go away: the edit is one Firestore write, confirmed by Firestore, and nothing waits
for the desktop. BT.SYNC.ON-KIT checks the user's exact case on the phone.

## 7. Found on the way (not part of this plan; candidates for their own items)

- **SmakMal reminders:** `pushStore.ts:32` replaces the whole subscription document, which drops the sender's `sent`
  field. Changing a reminder switch can send a reminder a second time on the same day.
- **SmakMal cooking:** amounts are read and then written back, with no transaction or `increment()`
  (`cookStore.ts:50-54`). Two devices cooking at once can lose one deduction.
- **SmakMal plans and lists:** `planData` and `itemsData` are JSON strings overwritten whole, so the last write wins on
  the entire plan or list.
- **SmakMal docs:** `firebase-blueprint.json` is stale (missing containers, pushSubscriptions, ranOut,
  global_library). The research note RQ.26d317 still says the website uses a memory cache.
- **LEGO Tracker:** the README describes Firestore only, and the setup defaults disagree (4.2).
- **BrickBudget:** it has no file backup today. Its only full copy is the desktop's localStorage, so the move's first
  step (the copy as it was) is also its first real backup.

## 8. Effect on the queued items

- **DK.SYNC** takes "LEGO Tracker's working method as the reference". Under D1-A, that means:
  - LEGO Tracker's website path: direct Firestore, field updates, server time, its rules
  - its desktop job handshake
  - its store's backup rules

  It does not mean its Drive mailbox or its local-first engine. The parts are listed in 3.7.
- **LT.SYNC.ON-KIT**: its prompt says "behaviour unchanged", but that no longer holds. Under D1-A and D4-A:
  - the desktop becomes a Firestore client with a backup, after its unsent edits are pushed
  - the Drive mailbox and its setup checkbox go
  - the website keeps a persistent offline copy
  - the setup defaults are made to agree
- **BT.SYNC.ON-KIT** needs the console steps in 4.1, in project `project-4487989f-6cd2-44af-a40` (it is marked needs:
  environment). It touches the same phone sign-in as BT.SIGNIN-LASTS.
- **SM.SYNC.ON-KIT** stays in the shared project (D2-C). The rules are unchanged; the backup only reads.
