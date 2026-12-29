# DK.TRAY.EXIT: Chrome app parity for Exit

Each Chrome app's new tray Exit set against the Exit or Quit of its retired desktop app, with the gaps that stay. The
user, 2026-12-28: "the chrome apps should have an exit (close) option that truly closes them, not just to the
tray". The own-apps rule says each Chrome app acts like its desktop app, so this page sets each app's new tray **Exit**
(desktop-kit's tray, DK.TRAY.EXIT) against the Exit or Quit of the Electron desktop app it replaced. The Electron apps
were removed in the CHROME.RETIRE commits of 6 December 2026; the facts below were read from the commits before them
(`git show <commit>^:<path>`), and from the apps' code today. Nothing here was run against a live app except the host's
window close, which was run on this PC with a throwaway Chrome profile (see the last section).

What Exit does today (desktop-kit README, "Exit (DK.TRAY.EXIT)", and docs/DECISIONS.md D-DKIT-0006): the app's icon is
removed, its timed jobs and services are stopped, every open page gets the `exit` event (and may try to close its own
window), and the tray host closes the app's windows with UI Automation (`WindowPattern.Close`). The app is back when a
window of it opens. The service and the host keep running for the other apps.

**Whose close is the way.** The page's `window.close()` is a fast path, not the way: with a real Chrome (159, started by
Playwright over a pipe, in pwa-kit's `docs/parity/PWA.SERVICE.EXIT-parity.md`, "What Chrome lets the page do
(measured)") a script closes an app window only while the window has one history entry (as launched) or when the page
opened it. A window that has moved (`history.pushState`, a navigation: nearly every session) refuses it with "Scripts
may close only the windows that were opened by them.", and no in-page way round it works. So the host's UI Automation
close is the one that closes the window in a real session. An installed app's window (Chrome's Install) is the same kind
of window as `--app`'s; one was not tried.

## Brick Tracker (lego-tracker)

Desktop model: `desktop/src/main.ts` before commit b166d78. Tray: Open, Settings, Start with Windows, Quit. The window's
X hides it to the tray; Quit sets a quitting flag and calls `app.quit()` with no confirmation. `before-quit` stops the
Drive worker, flushes the local store (`localStore.flushSync()`) and closes the scraper (not awaited). It does not wait
for a running refresh. One instance.

| Feature | Desktop app | Chrome app with Exit |
| --- | --- | --- |
| Quit entry in the tray | Quit | Exit, last, after a separator (the app's own `quit` token is this Exit, no change in the app); offered once a page of the app has opened its event stream (DK.TRAY.EXIT.UNLINKED), since a window opening is its way back; its deployed page names the app `bricktracker`, which the tray now takes for `lego-tracker` (DK.TRAY.EXIT.GONE), so it links when its window next opens |
| Window X | hides to the tray | closes the window; the icon stays (a normal Chrome window close) |
| No confirmation | yes | yes |
| Window closed by Exit | yes | yes: the host's close pass (UI Automation) closes it, after the `exit` event gave the page a moment to close its own, which Chrome allows only for a window that has not moved |
| Icon removed, jobs stopped | the process ends | yes; services get the abort signal; they come back when a window opens |
| Stop the Drive worker | yes | the Drive sync runs in the page; the page's window closing ends it. **Gap 3** |
| Flush the local store | `flushSync()` | the Chrome app's data lives in the page (its storage, Firestore, the Drive backend) and in the services (backup, lookup, prices), not in an Electron main process; the backup service's `stop` clears its timers. Whether a write is lost when Exit cuts a running job off was not run on this PC. **Gap 3** |
| Close the scraper | yes | the scraper is now the prices service, which stops on the abort signal (`refresh.ts` throws "stopped" between sets); a run cut off this way was not exercised on this PC. **Gap 3** |
| Wait for a running refresh | no | no |
| Start with Windows | tray entry | the service's own "Start with Windows" entry, shared by all icons |

## BrickBudget (budget-tracker)

Desktop model: `electron/main.cjs`, `background.cjs`, `lifecycle.cjs` before commit 9c53607. Tray: Open, Check prices now,
Check automatically, a test notification, Keep running in background, Start with Windows, Quit BrickBudget. The X hides
to the tray. Quit blocks the close, sends `app:run-exit-tasks`, the page runs an **exit sync to Google Sheets** (overlay,
15 s timeout), then the app closes. No confirmation.

| Feature | Desktop app | Chrome app with Exit |
| --- | --- | --- |
| Quit entry in the tray | Quit BrickBudget | Exit (the default menu's, last); the app's own menu entries stay above it |
| Window X | hides to the tray | closes the window; the icon stays |
| Exit sync to the Google Sheet before closing | yes, with an overlay, up to 15 s | **yes, closed (DK.TRAY.EXIT.BT-SHEET-ON-EXIT).** On the tray's Exit the page runs its sheet copy at once (`flush` on the sheet copier, wired to pwa-kit's `onExit`), with the same overlay ("Syncing to Google Sheets…") and a 15 s ceiling. The page tells the service it is saving (`exiting: true`), and the host's close pass waits for it (15 s after the click at most), so the window is not closed under the copy. Still true: a copy that fails (no sign-in, no network) is not retried on Exit; it waits for the next open, as before. Before this item the copy ran 5 s after each saved change and the rest at the next open (`SHEET_COPY_DELAY_MS`), so a change younger than 5 s, or a copy that was retrying (60 s), was left. **Gap 1, closed** |
| Check prices now, check automatically | tray entries | the app's own tray entries (the page reports its menu); the jobs stop on Exit |
| Notifications | test notification entry | the page's own settings; not part of Exit |
| Window closed by Exit | yes | yes (window title "BrickBudget - LEGO Financial Tracker", matched on the part before " - " against the tray's name "BrickBudget") |

## SmakMål (smakmal)

Desktop model: `desktop/src/main.ts` before commit 2e058b6. No tray; the X quits. `before-quit` cancels a running sign-in
and stops the 15 minute reminder timer.

| Feature | Desktop app | Chrome app with Exit |
| --- | --- | --- |
| Quit | the X | the X closes the window; the icon stays; Exit is the new tray entry (the default menu's) |
| Reminder timer stops on quit | yes | the reminders are now the `sm-reminders` service job (every 15 minutes, leased); Exit stops it with the app's other services. Run by `test/serviceExitJobs.test.ts` (real host, tray and lease, fake clock, a stubbed fetch, no live route): no call after Exit though ticks are due, a call in flight is aborted, a call again on the next tick after a window opens (DK.TRAY.EXIT.SM-CHECK). It showed one fault, fixed: a run claimed just before Exit started the job with an aborted signal (the host now ends it as not done; `sm-reminders` also makes no call with an aborted signal). |
| Sign-in cancelled on quit | yes | the sign-in is in the page; closing the window ends it |
| Window closed by Exit | yes | yes (window title "SmakMål" is the tray's name) |

## Rawe Ceek (rawe_ceek)

No desktop app ever existed. Its Chrome app gets the same default menu; nothing to compare. Window title
"Rawe Ceek" is the tray's name. Its page had no event stream, so Exit would have stranded it (no way back): Exit is not
offered to an app whose page has never linked (DK.TRAY.EXIT.UNLINKED), so its menu has none until the page connects.
Its page connects now (pwa-kit's `connectService`, app `rawe-ceek`), but no window of it had opened since that deploy
(checked 2026-12-29), so it still had no Exit: one window opened links it. Until then its menu ends with a greyed
"Exit (open its window once first)" (DK.TRAY.EXIT.GONE).

## What stays different, as a work item each (queued after DK.TRAY.EXIT)

1. **DK.TRAY.EXIT.BT-SHEET-ON-EXIT: BrickBudget copies to the sheet before it closes. Done.** pwa-kit 0.9.0's
   `connectService` has `onExit` (a promise holds the window, 15 s at most, and the page tells the service
   `exiting: true`, then `exiting: false`); BrickBudget's page runs its sheet copier's `flush()` there, behind the same
   overlay; and the service's host close pass waits for the page's note (README "Exit (DK.TRAY.EXIT)", "A page that is
   saving first"), 15 s after the click at most. What was run: the service's side (`test/serviceTray.test.ts`, a fake
   tray host and a real HTTP route), the link's side (pwa-kit `test/service.test.ts`), and the copier and the page's
   wiring (budget-tracker `test/sheetCopy.test.ts`, `test/trayService.test.ts`). Not run: the real tray menu clicked
   with a real sheet, and an installed app (Chrome's Install).
2. **DK.TRAY.EXIT.TITLE: report the window title.** An app whose page title differs from its tray name is found by
   the host only if its page reports `title`. pwa-kit 0.6.0's `connectService` sends only `count`, `pending`,
   `actions`. `connectService` should send `document.title` (and again when it changes). All four apps match today by
   their static titles, so this guards a future title change (for example a page that sets its title to the open
   view's name).
3. **DK.TRAY.EXIT.LT-CHECK: Brick Tracker's exit is checked end to end.** Run Exit while the prices refresh and the
   daily backup run, then open the app again: the refresh's "stopped" run is recorded as stopped (not as an error
   that alerts), the backup leaves no half-written file, and the Drive sync in the page resumes. The desktop app
   stopped the Drive worker and flushed its store on quit; the Chrome app's counterparts were read, not run. That
   check did not look at the page's link to the tray: it missed that Brick Tracker's page opens `/tray/bricktracker`,
   not `/tray/lego-tracker` (see 5).
4. **DK.TRAY.EXIT.SM-CHECK: SmakMål's reminder stops on Exit. Done.** `test/serviceExitJobs.test.ts` (and three specs in
   smakmal's `test/smakmalReminders.test.ts`) show that `sm-reminders` sends nothing after Exit, that a call in flight
   is aborted, and that it sends again on the next tick after the app opens. Not done: the real tray menu was not
   clicked and the live route was not called (the cron secret is not used). One thing stays as it is: a run cut off by
   Exit whose job swallows the abort and returns is finished as done in the lease; Exit keeps the lease and the next
   tick is at most 15 minutes away, so it has no effect.
5. **DK.TRAY.EXIT.GONE: Exit vanished from Brick Tracker and Rawe Ceek. Done in desktop-kit.** The user, 2026-12-29:
   "the exit button from the chrome apps has vanished, it was there yesterday". The cause is DK.TRAY.EXIT.UNLINKED
   (2026-12-28 17:37) taking Exit from an app whose page has never linked; two apps had not. Brick Tracker's deployed
   page opens `/tray/bricktracker/events` (lego-tracker `src/lib/trayService.ts`, `TRAY_APP_NAME = 'bricktracker'`)
   while the tray's key is `lego-tracker`, so the route answered 404 and the page never linked; Rawe Ceek's page is right
   but no window of it had opened since it got `connectService`. BrickBudget and SmakMal had linked and kept Exit. The
   fix in desktop-kit: a page may name its app by the key or by the one app's tray name (README, "A page may name its
   app by the tray's key or its tray name"), so Brick Tracker links without a new deploy of its page, and an unlinked
   app's menu shows a greyed "Exit (open its window once first)". Not done, on purpose: offering Exit by a window found
   by its title before the page links. An exited app comes back only by its stream, so that would strand a page that
   cannot link. Left to a follow-up for the lego-tracker repository: its page should name `lego-tracker`.

## Chrome after the last window

Measured on this PC on 2026-12-28 with a throwaway Chrome profile (no debug port, own temp directory, removed
afterwards) and one app window of a local page: 10 to 14 `chrome.exe` processes with the window open, none within 9
seconds of the host closing that window; the whole PC had 22 before and after. So Chrome ends with its last window when
nothing keeps it. In the user's own profile, "Continue running background apps when Google Chrome is closed"
(chrome://settings/system) or an installed app or extension with background permission can keep it alive; a service
worker alone does not. The user's profile was not read and no Chrome setting was changed.
