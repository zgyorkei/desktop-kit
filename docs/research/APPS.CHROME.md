# APPS.CHROME.PLAN: SmakMal, Brick Tracker and BrickBudget as Chrome apps

Status: research and plan only. No app code was changed, no app was packaged, no browser was started, and nothing was pushed. The new items in `APPS.CHROME.plan.json` are NOT in the store; M adds them once the user okays this plan.

Request (the user, 2026-11-20 about 15:00 in M's chat): "I want my apps moved to chrome app as well". It followed the question "why is there an electron updater? we are moving to chrome app".

Precedent: SKB v1 already installs as a Chrome app (SKB.V1.CHROME-APP). Its `appBrowser()` in `src/windowLaunch.ts` returns Chrome first and Edge when Chrome is absent; `src/show.ts` (line 101) uses `appBrowser()?.exe`; windows open with `--app=<url>` and `--window-size`, and an installed app with `--profile-directory` and `--app-id`. Never a debugging port. Note: this code is in commit a32a92d on branch `item/SKB.V1.CHROME-APP`, not on the main HEAD of `C:\git_accenture\ai-agent-orchestrator`.

Sources read (read only, no fetch): `C:\git_personal\smakmal` (desktop/, public/sw.js, src/sw/sw.ts, vercel.json), `C:\git_personal\lego-tracker` (desktop/, lib/), `C:\git_personal\budget-tracker` (electron/, src/services/, src/web/, public/sw.js), `C:\git_personal\desktop-kit` (the shared library, as the item's notes describe it: sign-in, shell, packaging, store, sync, update, scraper), `C:\git_personal\pwa-kit` (manifest/, install/, sw/, update/, push/ with push/server/, nav/, share/), and the item store (`items.json`).

---

## 1. What the Electron apps do that the web or PWA does not

### SmakMal (desktop/, the Electron counterpart of SM.DESKTOP, done)

- A plain window, no tray, no start with Windows; closing quits.
- A local server inside the app (`desktop/src/main.ts`, `api.ts`) serves the web app and answers `/api`. The AI calls go to the website's `/api` (Gemini, SM.SEC-KEY) by proxy. When a local Claude login is present on the PC, the local server answers `/api` itself with the Claude route (SM.CLAUDE-LOCAL, IDEA-46e020).
- Google sign-in with the 'Desktop app' OAuth client file (loopback PKCE, desktop-kit google-signin). The setup window asks for the website address and the client file. The client file is a secret and is never packaged.
- Local copy: Firestore's persistent on-disk cache, turned on for the desktop build only.
- Reminders (`reminders.ts`): the reminders run on Vercel Schedules (`vercel.json` `schedules.reminders`, beta since 2026-11-05), not on the PC.

What the browser cannot do here: nothing essential. The only desktop-only pieces are the local Claude route (it needs the local credential file on that PC) and the on-disk cache, which the browser replaces with IndexedDB.

### Brick Tracker (lego-tracker, desktop/)

- A tray icon, start at sign-in (login item), a 1400 x 900 window that hides to the tray on close (`desktop/src/main.ts`).
- The 04:00 refresh (`desktop/src/App.tsx`, around line 776): the desktop runs the shop scraper (`desktop/src/scraper/engine.ts`, Playwright over its pipe, installed Edge or Chrome, or the staged Chromium that `scripts/prepare-chromium.mjs` provides, because Amazon answered 503 to the installed Chrome). This is the timed job a browser cannot run.
- Local files (`desktop/src/store/files.ts`, the local-first store from DK.STORE) and the Drive mailbox (`desktop/src/drive/*`). The user picked "Drop Drive, keep PC-only" (DK.SYNC.AUDIT, 2026-11-15), so the Drive mailbox goes and Firestore stays the shared store.
- Sign-in as above (desktop-kit google-signin).

What the browser cannot do: the scraper and the 04:00 timed job. Everything else (the lists, the sign-in, offline reading from the Firestore cache) works in a Chrome app.

### BrickBudget (budget-tracker, electron/)

- A tray menu and start at sign-in (`electron/main.cjs`, `electron/background.cjs`), with automatic price checks in the background.
- Lookups and the price checks scrape shops (`electron/productLookup.cjs`, `shopSearch.cjs`, `arukereso.cjs`) with playwright-core on the installed Chrome or Edge.
- The desktop is the data owner: `src/services/webSync.ts` syncs through Google Drive, with the desktop as the writer. The user's pick for BrickBudget's sync is "Its existing project" (DK.SYNC.AUDIT): Firestore in its own Firebase project (BT.SYNC.ON-KIT).
- The movie check (`src/services/movies.ts`, TMDB): a plain API call, no browser. Can run on a schedule anywhere.
- Deal notifications (`src/services/dealNotifications.ts`) and the magazine tracker (BT.MAG.NOTIFY, not written yet).
- Move and undo: BT.MOVE.WEB (commit 87fcc14, pushed) on the web and desktop (`src/web/webMove.ts`, `src/components/MoveUndo.tsx`, `expenseMove.ts`). The rebuild after the push (BT.REBUILD-UNDO) is queued.
- Desktop AI: `electron/aiGemini.cjs` only makes a small Gemini call to teach shop readings. `electron/cpuLoad.cjs` and `registryPublisher.cjs` are desktop housekeeping.

Conflict found: the SmakMal and Brick Tracker reads found no REBUILD-UNDO or BT.MOVE tag in their repositories. The Move and undo feature exists only in BrickBudget. Recorded here as found in BrickBudget only.

What the browser cannot do: the shop scraping, the background price checks and the tray. The movie check and the deal alerts can run from the cloud or a scheduled job.

---

## 2. How each works as a Chrome app

### The building blocks

| Capability | In pwa-kit today | In a Chrome app (installed PWA) | Note |
|---|---|---|---|
| Manifest (display standalone, icons, id) | yes (`manifest/`) | yes | Chrome installs the site as an app window. |
| Service worker (precache, offline) | yes (`sw/`) | yes | Updates by a new deploy, picked up by `update/`. |
| Web Push and notification clicks | yes (`push/`, `push/server` sendPush, VAPID aes128gcm, 404/410 treated as gone) | yes on Windows Chrome | Needs the app installed for the badge and click behaviour. |
| Badging (`navigator.setAppBadge`) | NO (not in pwa-kit) | yes on Windows and Android Chrome for installed apps | A count on the icon: new films, deals, magazines. iPhone home-screen icons: no. |
| Shortcuts (quick actions) | planned (PWA.ACTIONS-ASK) | yes on Android and Chrome for Windows | iPhone and iPad: none (say so in the install steps). |
| Share target | yes (`share/`), SmakMal works | yes on Android | iPhone and iPad cannot share into a PWA. |
| File System Access | NO | Chromium only, needs a user gesture and a permission each session | Use it only for an optional local backup folder; otherwise a file download. |
| Window controls overlay | NO | yes (Chromium) | Cosmetic. Not needed for the move. |
| launch_handler, file_handlers, protocol_handlers | NO | Chromium only | Not needed. |
| Periodic sync | NO | Chromium only and throttled | Not reliable; the timed jobs go elsewhere (section 3). |
| Launch with a window of its own | SKB's `appBrowser()`: `--app=<url>` or `--app-id` | same | Chrome first, Edge if Chrome is missing. |

### Per app

**SmakMal.** The web app is the app. Sign-in, the kitchen, the meal plan and the reminders already run from the website (Vercel) and Firestore. As a Chrome app it needs: the pwa-kit base (SM.PWA.ON-KIT), the install through the Chrome launcher, and the Gemini `/api` on Vercel (unchanged). The one piece a browser cannot run is the local Claude route (SM.CLAUDE-LOCAL, the local credential file). Options: (a) keep Gemini on Vercel for the Chrome app (the mini PC already works this way, decision 3 of 2026-11-17); (b) a small local Node service on the PC answers `/api` with the Claude route, started at sign-in (section 3). Recommendation: (a) now; (b) only if the user wants Claude's quality on the PC.

**Brick Tracker.** Lists, sign-in and offline reading move to the Chrome app as they are. The 04:00 refresh and the shop scraper need a local process (section 3). Recommendation: the local Node service runs the refresh and the scraper (desktop-kit/scraper), and the Chrome app talks to it on localhost for the refresh button and the status. The phone keeps reading Firestore.

**BrickBudget.** The phone page already is a PWA (BT.PWA.ACTIONS, BT.PWA.SHARE). The Chrome app on the PC takes the same page. Split the jobs: the movie check and the deal alerts can run from Vercel (a scheduled function plus Web Push, TMDB and the deal data are plain HTTP); price checks, lookups and shop scraping need the local service. Icon counts (new films, deals, magazines) use the Badging API on the installed app (BT.NOTIFY.DESIGN picks the look). Web Push from the desktop (BT.NOTIFY.PUSH-BASE) becomes Web Push sent from whichever process runs the check.

---

## 3. Where the Chrome apps are served from, install, update, data

### Where they are served from

- Each app's site on Vercel (SmakMal today, Brick Tracker and BrickBudget phone pages today). The Chrome app opens the same https address, so there is nothing to ship for the UI. Recommended.
- Localhost is only needed for the local service (the scraper, the 04:00 refresh, the Claude route), never for the UI.

### The local service (the thing a browser cannot be)

- A small Node program, not a packaged exe (Node and Chrome are signed; a freshly packaged exe is not, and the unsigned-installer rule applies). Started at sign-in the way SKB's broker starts (Task Scheduler or a Startup entry that runs `node`), listening on 127.0.0.1 only.
- Hosts: the scraper (desktop-kit/scraper, Playwright over its pipe, installed Edge or Chrome, or the staged Chromium), the timed jobs (04:00 refresh, price checks), and the Web Push sends that the checks need (pwa-kit push/server).
- The per-machine on/off switch (DK.SERVICES-SWITCH) decides on which machine it runs.

### Options for the timed jobs and scraping

| Option | Works for | Trade-off |
|---|---|---|
| A small local Node service started at sign-in (recommended) | scraping, timed jobs, Claude route on that PC | Only while that machine is on and signed in. |
| Vercel functions and cron | the movie check, deal alerts, reminders, plain API jobs | No browser for shop scraping; shops block datacenter IPs; time limits. |
| The mini PC (always on) | everything the local service does, for the phone | Needs the mini PC running the same local service from a git tag (no installer). The user's stated goal in DK.BUNDLE. |

Recommendation: the mini PC runs the local service (always on; the phone gets its pushes and data from it and from Firestore); Vercel keeps the cloud jobs (reminders, movie check, deal alerts) and the Chrome apps' UI; the user's PC runs the same service only when he wants the PC's own scraping and Claude route. No installer is needed for the mini PC: it gets the service from the git tag.

### How they install

- Chrome first; Edge when Chrome is not there (as SKB's `appBrowser()`). Installed with `--app=<url>` and an `--app-id` per app, so each app has its own window and taskbar icon. Never a debugging port.
- The first run is a normal install prompt from Chrome (the address bar install button), then the shortcut. The launcher only opens windows; it does not install anything into the machine.
- A shared launcher module (`appBrowser()` moved from SKB's code, shared through pwa-kit or desktop-kit) is the item CHROME.KIT.

### How they update

- No electron-updater. The Chrome apps are web pages: a deploy on Vercel is the update, and the service worker (pwa-kit `update/`) picks it up.
- The local service is updated by moving its git tag (or pulling) on the machine that runs it and restarting it; the item says how.
- APPS.UPDATE (desktop-kit/update, done) and its follow-up (FIX1) are no longer used by the three apps once they move (see section 4).

### How the data moves (Firestore stays)

- SmakMal: already Firestore. Electron's on-disk cache becomes the browser's IndexedDB cache (Firestore persistent cache in the Chrome app). Nothing to migrate.
- Brick Tracker: the local files (desktop-kit store, `files.ts`) are exported once and imported into Firestore from the Chrome app (first run: "import from this PC"). The Drive mailbox was dropped (DK.SYNC.AUDIT), so nothing to move from Drive. The local copy stays as a file backup.
- BrickBudget: the Drive-based desktop data-owner (`webSync.ts`) moves to its own Firestore project (BT.SYNC.ON-KIT, "no desktop app needed"). The Drive data is read once into Firestore; Drive is kept as a backup until the user says drop.
- Sign-in: the browser's normal Google sign-in (Firebase) replaces the loopback PKCE flow. The desktop google-signin part (DK.SIGNIN) is then unused by these apps (see section 4).

---

## 4. Every open item the move changes

Each row is a proposal. The user keeps, re-scopes or drops; the agent does not drop anything.

| Item | State | Proposal | Reason |
|---|---|---|---|
| APPS.SM (SmakMal desktop updates itself) | open | propose drop | A Chrome app has no updater; the site is the update. |
| APPS.LT (Brick Tracker as a proper app) | open | re-scope | Keep the 04:00 refresh and scraper as the local service's job; drop the updater and window parts. New text in the plan. |
| APPS.BT (BrickBudget as a proper app) | open | re-scope | Keep scraping and price checks as the local service; drop the updater and "the move off the release folder". |
| APPS.TEMPLATE (starter for new apps) | open | re-scope | The starter becomes a PWA plus optional local service, not Electron. Ask the user before building it. |
| APPS.SERVICES (utilityProcess per service) | open | re-scope | A Node child process started at sign-in replaces the utilityProcess; the per-machine switch stays. |
| APPS.MACOS (mac target, update notice) | open | propose drop | The Chrome app runs on macOS through Chrome with no mac target; the installer and the notice go. |
| APPS.RETIRE (desktop-kit's staged retirement) | open | keep, re-scope | This is where the Electron parts (shell, packaging, update, drive) get retired after the move. |
| LT.DESKTOP-KIT (Brick Tracker desktop onto desktop-kit) | open | propose drop | The desktop window and tray go with the Electron app. The scraper part moves to CHROME.LT.REFRESH. |
| BT.DESKTOP-KIT (BrickBudget Electron onto desktop-kit) | open | propose drop | Same reason. Its sign-in and shell are not needed in a Chrome app. |
| DK.RELEASE (first release on GitHub, tag v0.1.0) | open | re-scope | The release tag is still how the local service reaches the mini PC. Re-scope from "three apps switched to the tag" to "the local service pinned to a tag". |
| DK.SERVICES-SWITCH (per-machine on/off for services) | open | keep, re-scope | The switch now turns the local service on or off per machine. |
| DK.BUNDLE (one private installer for the three apps, for the mini PC) | open | propose drop | There is no installer to move. The mini PC takes the local service from the git tag (decision 3, 2026-11-17: no Claude credential on the mini PC). |
| SM.HEADER-390.DESKTOP (1440 px before/after check) | open | keep | A visual check; it applies to the web page the Chrome app shows. |
| BT.NOTIFY.PUSH-BASE (Web Push from the desktop app to the phone page; test push from the tray) | open | re-scope | Web Push sent from the local service or Vercel; the "test push from the tray" becomes a test button in the Chrome app. |
| BT.NOTIFY.MOVIES (push per new film; count on the desktop icon) | open | keep, re-scope | The count goes on the installed Chrome app's icon (Badging API), not a tray. |
| BT.NOTIFY.DEALS (push per deal; count on the phone icon) | open | keep | Unchanged in substance; the badge is the Chrome app's on the PC. |
| BT.NOTIFY.DESIGN (four HTML choices for the notifications) | open | keep, re-scope | Add the Chrome app's icon count to the choices. |
| BT.MAG.NOTIFY (desktop notification and tab count per magazine) | open | re-scope | A Web Push and the Chrome app's icon count, not a desktop notification. |
| BT.SYNC.ON-KIT (BrickBudget onto desktop-kit's sync; no desktop app needed) | open | keep | Fits the move: Firestore from the browser. |
| LT.SYNC.ON-KIT (Brick Tracker takes the sync module) | open | keep | Firestore, as the move needs. |
| SM.SYNC.ON-KIT (SmakMal onto the sync module and local backup) | queued | keep, re-scope | The "local backup" becomes the browser's Firestore cache, not an on-disk copy. |
| BT.REBUILD-UNDO (desktop rebuilt after the push so the undo works) | queued | propose drop | It rebuilds the Electron desktop that goes away. The move and undo work is in the web app, which the Chrome app is. |
| SM.PWA.ON-KIT (SmakMal's PWA onto pwa-kit) | queued | keep | The base of the SmakMal Chrome app. |
| LT.PWA.ON-KIT (Brick Tracker's PWA onto pwa-kit) | queued | keep | The base of the Brick Tracker Chrome app. |
| BT.PWA.ACTIONS (BrickBudget quick actions on the icon) | queued | keep | Quick actions work on the installed Chrome app on Android and Windows. |
| BT.PWA.SHARE (BrickBudget in the phone's share menu) | open | keep | Unchanged; the share target is in the web app. |
| SM.PWA.DEPLOY-TODAY (SmakMal PWA pushed and deployed on the user's go) | open | keep | Unchanged; the Chrome app is the same site. |
| SKB.WINAPPS-PLAN (plan the rework of all Windows apps once Skuggbyrån works) | open | re-scope | The three personal apps are answered by this plan; the plan item keeps the other Windows apps. The user decides whether the personal apps are included there too. |
| SKB.RETIRE-INSTALLERS (four standalone installers retired) | open | keep | Not affected: it is the Skuggbyrån family. |
| SKB.CHECK (Skuggbyrån as the one app built and checked) | open | keep | The Chrome launcher is shared with it (CHROME.KIT); keep its order. |
| APPS.SCRAPER.CLEANUP (afterAll EPERM in the scraper tests) | open | keep | The scraper stays (it runs in the local service). |
| IDEA-e0f268.DEPLOY (Azure deploy of the request desk) | open | keep | Not affected. |
| DK.SYNC.AUDIT, LT.REBUILD-SOURCES, APPS.TAURI-SPIKE | NOT FOUND in the store | none | Named in the item's notes or the plan, not in the store; nothing to change. |

Done items that the move leaves unused (for the user to decide, with APPS.RETIRE): DK.SIGNIN (google-signin, loopback PKCE), DK.SHELL (setup window, safe start), DK.PACKAGING (Windows installer, Squirrel stub), APPS.UPDATE (desktop-kit/update, FIX1 pending). DK.STORE and the scraper (APPS.SCRAPER, bac964d) stay: the local service uses the scraper, and the store's local file export feeds the data move.

---

## 5. Options and recommendation

Recommended shape:

1. Each app's UI is an installed Chrome app from its Vercel site (no UI is shipped).
2. The timed jobs and the scraper run in one small local Node service (desktop-kit/services, started at sign-in), on the always-on mini PC; the user's PC runs the same service when he wants it.
3. Cloud jobs (reminders, the movie check, deal alerts) stay on Vercel.
4. Electron (shell, packaging, update, Drive) is retired after the three Chrome apps pass the user's live check (APPS.RETIRE).

Alternatives considered:

- Keep the Electron apps and add the Chrome apps beside them: double maintenance, and the updater stays. Rejected by the user's words.
- Everything on Vercel: cannot scrape shops reliably. Rejected for the scraping jobs only.
- Everything on the user's PC: the phone and the mini PC cannot rely on it being on.

---

## 6. New items the move needs (in order)

The full text (self-contained prompts, repository, complexity, minutes, after, needs) is in `docs/research/APPS.CHROME.plan.json`. In short:

1. CHROME.KIT: a shared Chrome launcher (`appBrowser()` moved out of SKB's code: Chrome first, Edge when absent, `--app`/`--app-id`, never a debugging port).
2. CHROME.SM.INSTALL: SmakMal opens as a Chrome app.
3. CHROME.LT.INSTALL: Brick Tracker opens as a Chrome app.
4. CHROME.BT.INSTALL: BrickBudget opens as a Chrome app.
5. CHROME.SERVICE: the local Node service started at sign-in (desktop-kit services), with the switch.
6. CHROME.LT.REFRESH: Brick Tracker's 04:00 refresh and scraper run in the local service.
7. CHROME.BT.JOBS: BrickBudget's price checks and lookups in the local service; movie check and deal alerts on Vercel.
8. CHROME.SM.CLAUDE: the SmakMal Claude route in the local service on the PC (only if the user wants it).
9. CHROME.DATA: the one-time moves (Brick Tracker files to Firestore; BrickBudget Drive data to its Firestore project).
10. CHROME.BADGE: the icon counts (Badging API) for films, deals and magazines.
11. CHROME.RETIRE: the Electron builds and their updater removed, after the user's go.
12. CHROME.LIVE-CHECK: the user's own check of each Chrome app (sign in, the data shows, a scrape or a refresh runs on the mini PC).

---

## 7. Questions for the user

Answered in `APPS.CHROME.html` (numbered, with options and a comment box each). Summary: serving model; where the local service runs; Electron retirement; the install browser order; the update part (APPS.UPDATE) drop; the order of the three apps; whether the personal apps are in SKB.WINAPPS-PLAN.

---

## 8. Security and rules kept

- No credential is written anywhere in this plan. The Claude credential stays off the mini PC (decision 3, 2026-11-17). Gemini keys stay on the website's `/api`.
- No installer bundles a Claude credential file or a Gemini key.
- The user's email is not sent to any outside service.
- Browsers for scraping are started by Playwright over its pipe only; no `--remote-debugging-port`, no `connectOverCDP`, no `_electron.launch()`.
- No `.ps1`, `.sh`, `.bat` or `.cmd` files.
- The item changed no app code and packaged nothing.
