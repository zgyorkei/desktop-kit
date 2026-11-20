# APPS.CHROME.PLAN: SmakMal, Brick Tracker and BrickBudget as Chrome apps

Status: the plan, brought in line with the user's eight answers of 2026-11-20 20:03 by APPS.CHROME.ITEMS (sections 3, 4, 6 and 7 are the updated ones). The 13 items of section 6 are in the store. No app code was changed, no app was packaged, no browser was started.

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

### Decision (Q2, the user: "mini pc and my own pc"): one lease, one machine at a time

The local service runs on the mini PC and on the user's own PC. The risk is the same timed job (Brick Tracker's 04:00 refresh, BrickBudget's price checks) and the scraper running twice, once per machine. The decision:

- Services are of two kinds. A leased service (timed jobs, scrapers) runs only on the machine that holds the lease. A local service (SmakMal's Claude route) answers on its own PC only and is never leased.
- The lease is a Firestore document per app (leases/<app>: holder machine id, name, expiresAt), taken and renewed in a transaction. The holder renews every 60 s; the lease lasts 3 min. A machine that finds it free or expired takes it, so two machines starting together get one winner.
- The mini PC is the preferred holder. The user's PC takes the lease only when it is free (the mini PC off or its service off), runs the jobs meanwhile, and hands it back when the mini PC asks. It never steals a live lease. A machine's service can also be switched off per machine (the profile switch).
- Every timed job also claims its own run slot (jobs/<app>/<job>/<slot>, created once, in a transaction), so even a split second with two holders cannot run it twice. A failed job releases its slot once so the next machine may retry.
- Fail closed: if Firestore cannot be reached, leased services do not start and a running one stops when its lease runs out. The cost is a gap of up to 3 min when the mini PC is switched off, which is fine for 04:00 jobs and daily price checks.
- How the Node process signs in to Firestore (a service account file or the owner's refresh token, in the user's profile only) is settled in CHROME.LEASE and written in its README; never in a repository, package or log.
- Built by CHROME.SERVICE (kinds, switch) and CHROME.LEASE (lease, slots). The user's live check proves the hand-over (section 6, CHROME.LIVE-CHECK).

---

## 4. Every open item the move changes (per item: keep, re-scope or drop)

These are proposals for the user. APPS.CHROME.ITEMS did not drop or change any of these items; M asks the user. The answers behind the rows: Q5 (retire the Electron builds, CHROME.RETIRE), Q6 (APPS.UPDATE and DK.BUNDLE dropped: nothing new may depend on either), Q3 (the Claude route stays on the PC).

Dependency warning: LT.DESKTOP-KIT and BT.DESKTOP-KIT are blocked on the plan and sit in the `after` of DK.SERVICES-SWITCH, DK.RELEASE, LT.SYNC.ON-KIT, BT.SYNC.ON-KIT, APPS.LT and APPS.BT. None of the new CHROME items waits on any of them. If the user drops them, the `after` of the rows marked "cut its after" must be cut or those items stay stuck.

### The Electron chain the brief names

| Item | State | Verdict | New scope or reason |
|---|---|---|---|
| APPS.SM (SmakMal desktop updates itself) | open | drop | It is an electron-updater item (Q5, Q6); the site is the update. Replaced by CHROME.SM.INSTALL. |
| APPS.MACOS (mac target, update notice) | open | drop | The Chrome app runs on macOS in Chrome with no mac target and no notice. |
| APPS.TEMPLATE (starter for new apps) | open | re-scope | The starter becomes a PWA on pwa-kit plus an optional service for the local service (CHROME.SERVICE), not Electron; cut its after APPS.SERVICES. |
| APPS.SERVICES (utilityProcess per service) | open | drop | utilityProcess is Electron only; CHROME.SERVICE (a plain Node process, the per-machine switch, leased or local services) replaces it. |
| APPS.LT (Brick Tracker as a proper app) | open | drop | Its updater and window parts go; its scraper part is CHROME.LT.REFRESH, the app is CHROME.LT.INSTALL. |
| APPS.BT (BrickBudget as a proper app) | open | drop | Replaced by CHROME.BT.INSTALL and CHROME.BT.JOBS. |
| APPS.RETIRE (desktop-kit's staged retirement) | open | drop | Superseded by CHROME.RETIRE (Q5), which is blocked on the user's live check; its after (APPS.SM, APPS.LT, APPS.BT) would never finish. |
| LT.DESKTOP-KIT (Brick Tracker desktop onto desktop-kit) | open | drop | The Electron desktop goes (Q5). The scraper part is CHROME.LT.REFRESH. |
| BT.DESKTOP-KIT (BrickBudget Electron onto desktop-kit) | open | drop | Same reason. |
| BT.REBUILD-UNDO (desktop rebuilt so the undo works) | queued | drop, on one condition | It rebuilds the Electron desktop that goes away. Move and undo survives on the Chrome path: it lives in the web app (src/web/webMove.ts, MoveUndo.tsx, moveUndo.ts), CHROME.BT.INSTALL tests that this path has no electron or IPC call, CHROME.DATA carries the move history into Firestore, CHROME.RETIRE proves it before electron/ is deleted, and CHROME.LIVE-CHECK has the user do a Move and an Undo. |
| DK.SERVICES-SWITCH (per-machine switch) | open | drop | Carried by CHROME.SERVICE (its switch file in the user's profile), so the new items need not wait for it. If the user would rather keep it as a separate item, keep it and make CHROME.SERVICE wait for it. |
| DK.RELEASE (first release, tag v0.1.0) | open | re-scope | Tag desktop-kit so the mini PC takes the local service from the tag (no installer); the after becomes CHROME.SERVICE and CHROME.LEASE, not BT.DESKTOP-KIT; "three apps switched to the tag" goes. |
| SM.SYNC.ON-KIT (SmakMal onto the sync module and local backup) | queued | re-scope | The "local backup" is the browser's Firestore cache (CHROME.SM.INSTALL turns it on); keep only the sync module use that a browser can take. |
| LT.SYNC.ON-KIT (Brick Tracker takes the sync module) | open | re-scope | Same Firestore goal, cut its after LT.DESKTOP-KIT; no desktop window involved. |
| BT.SYNC.ON-KIT (BrickBudget onto the sync module, no desktop app needed) | open | re-scope | Same, cut its after BT.DESKTOP-KIT. CHROME.DATA does the one-time Drive import. |

### Other items the plan touched

| Item | State | Verdict | Reason |
|---|---|---|---|
| DK.BUNDLE | dropped | none | Dropped on Q6; nothing depends on it. |
| APPS.UPDATE | done | none | Done; nothing new depends on it; the three apps stop using it at CHROME.RETIRE. |
| SM.HEADER-390.DESKTOP | open | keep | A visual check of the page the Chrome app shows. |
| BT.NOTIFY.PUSH-BASE | open | re-scope | Web Push sent from the leased service or Vercel; "test push from the tray" becomes a button in the Chrome app. |
| BT.NOTIFY.MOVIES | open | keep, re-scope | The count goes on the installed Chrome app's icon (CHROME.BADGE). |
| BT.NOTIFY.DEALS | open | keep | Unchanged in substance. |
| BT.NOTIFY.DESIGN | open | keep, re-scope | Add the icon count to the four choices. |
| BT.MAG.NOTIFY and BT.MAG.NOTIFY.PHONE | open | re-scope | A Web Push and the icon count, not a desktop notification. |
| SM.PWA.ON-KIT, LT.PWA.ON-KIT | queued | keep | The base of the Chrome apps; the INSTALL items wait for them. |
| BT.PWA.ACTIONS, BT.PWA.SHARE | queued, open | keep | Work on the installed Chrome app. |
| SM.PWA.DEPLOY-TODAY | open | keep | The Chrome app is the same site. |
| SKB.WINAPPS-PLAN | open | re-scope | Q8: every app under C:\git_personal, now and later, is in it too (M notes it there). |
| SKB.RETIRE-INSTALLERS, SKB.CHECK | open | keep | Skuggbyran family; the launcher module is shared with it (CHROME.KIT). |
| APPS.SCRAPER (done), APPS.SCRAPER.CLEANUP | done, open | keep | The scraper runs inside the local service. |
| IDEA-e0f268.DEPLOY | open | keep | Not affected. |
| DK.SYNC.AUDIT, LT.REBUILD-SOURCES, APPS.TAURI-SPIKE | not found | none | Named in notes only. |

Done items the move leaves unused (CHROME.RETIRE removes them only after the live check): DK.SIGNIN, DK.SHELL, DK.PACKAGING, APPS.UPDATE. DK.STORE and the scraper stay.

---

## 5. Recommendation, as decided by the answers

1. Each app's UI is an installed Chrome app from its Vercel site (Q1).
2. The timed jobs and the scraper run in one small local Node service on the mini PC and on the user's PC, one holding the lease at a time (Q2, section 3).
3. SmakMal's Claude route stays on the PC through the local service, off on the mini PC (Q3).
4. Chrome first, Edge when Chrome is absent (Q4).
5. Cloud jobs (reminders, movie check, deal alerts) stay on Vercel.
6. Electron is retired by CHROME.RETIRE after the user's live check of all three (Q5).
7. The three apps start at once (Q7).

---

## 6. The items added (13, in the store)

Full self-contained prompts: `APPS.CHROME.plan.json`. Waves: the first wave runs together, as the user asked (Q7).

| Wave | Key | Repository | c | min | after |
|---|---|---|---|---|---|
| 1 | CHROME.KIT | pwa-kit | 2 | 60 | none |
| 1 | CHROME.SERVICE | desktop-kit | 4 | 150 | none |
| 2 | CHROME.SM.INSTALL | smakmal | 3 | 90 | CHROME.KIT, SM.PWA.ON-KIT |
| 2 | CHROME.LT.INSTALL | lego-tracker | 3 | 90 | CHROME.KIT, LT.PWA.ON-KIT |
| 2 | CHROME.BT.INSTALL | budget-tracker | 3 | 90 | CHROME.KIT, BT.PWA.ACTIONS |
| 2 | CHROME.LEASE | desktop-kit | 4 | 120 | CHROME.SERVICE |
| 3 | CHROME.LT.REFRESH | lego-tracker | 4 | 150 | SERVICE, LEASE, LT.INSTALL, APPS.SCRAPER |
| 3 | CHROME.BT.JOBS | budget-tracker | 4 | 180 | SERVICE, LEASE, BT.INSTALL, BT.NOTIFY.PUSH-BASE, MOVIES, DEALS |
| 3 | CHROME.SM.CLAUDE | smakmal | 3 | 90 | SERVICE, SM.INSTALL |
| 3 | CHROME.DATA | lego-tracker, budget-tracker | 4 | 150 | LT.INSTALL, BT.INSTALL |
| 3 | CHROME.BADGE | pwa-kit, budget-tracker | 2 | 45 | BT.INSTALL, BT.NOTIFY.DESIGN |
| 4 | CHROME.LIVE-CHECK | the user | 1 | 30 | all of the above; blockedBy the user, needs attention |
| 5 | CHROME.RETIRE | all four | 3 | 90 | CHROME.LIVE-CHECK; blockedBy the user's live check, needs attention |

Changes from the first draft: CHROME.LEASE added (Q2); CHROME.SERVICE no longer waits for APPS.SERVICES, DK.SERVICES-SWITCH or CHROME.KIT; CHROME.KIT no longer waits for SKB.V1.CHROME-APP (not a store key; the code is read from its branch); free-text `needs` lines replaced by real needs (only the two user items carry attention); CHROME.DATA no longer waits for the SYNC.ON-KIT items and carries Move and undo history; CHROME.RETIRE no longer waits for APPS.RETIRE; Move and undo checks added to CHROME.BT.INSTALL, CHROME.DATA, CHROME.RETIRE and CHROME.LIVE-CHECK.

---

## 7. The user's answers (2026-11-20 20:03)

| Q | Answer | Applied |
|---|---|---|
| 1 | Each app's Vercel site | Section 3, INSTALL items. |
| 2 | No option, comment "mini pc and my own pc" | Lease design, section 3; CHROME.LEASE. |
| 3 | Keep the Claude route on the PC via the local service | CHROME.SM.CLAUDE, a 'local' service, never leased. |
| 4 | Chrome first, Edge when Chrome is absent | CHROME.KIT. |
| 5 | Retire the Electron builds | CHROME.RETIRE, blocked on the user's live check. |
| 6 | Drop both (APPS.UPDATE, DK.BUNDLE) | Nothing new depends on either; section 4. |
| 7 | All three at once | The INSTALL items share one wave. |
| 8 | Include the personal apps in SKB.WINAPPS-PLAN; every app under C:\git_personal, now and later (M notes it there) | SKB.WINAPPS-PLAN row. |

---

## 8. Security and rules kept

- No credential is written anywhere in this plan. The Claude credential stays off the mini PC (decision 3, 2026-11-17). Gemini keys stay on the website's `/api`. The lease's Firestore sign-in lives in the user's profile, never in a repository, package or log.
- No installer bundles a Claude credential file or a Gemini key.
- Browsers for scraping are started by Playwright over its pipe only; no `--remote-debugging-port`, no `connectOverCDP`, no `_electron.launch()`.
- No `.ps1`, `.sh`, `.bat` or `.cmd` files. No app code was changed, nothing packaged.
