---
id: dkit.decisions
title: Decisions log of desktop-kit
status: live
summary: The user's decisions on desktop-kit, each with the user's own words verbatim, the decision in one line, where it applies and its status.
---

# Decisions log of desktop-kit

Each entry holds the user's words verbatim (a quote is the user's own, never an agent's paraphrase), the decision in one line, where it applies (a document section or a code path) and its status (live, or superseded by another entry). The id is D-DKIT-nnnn; a document's own old key (W126.13, D19) is kept as an alias in the heading, so aao docs get D19 still reads the section. The log is made by aao docs decisions --extract desktop-kit --write, which only adds entries and never removes a quote from its document; aao docs check fails when the log holds fewer quotes than its last committed version.

## D-DKIT-0001: APPS.CHROME.PLAN: SmakMal, Brick Tracker and BrickBudget as Chrome apps (D-DKIT-0001)

- Date: 2026-11-20
- The user: "I want my apps moved to chrome app as well"
- Decision: APPS.CHROME.PLAN: SmakMal, Brick Tracker and BrickBudget as Chrome apps
- Applies to: docs/research/APPS.CHROME.md#appschromeplan-smakmal-brick-tracker-and-brickbudget-as-chrome-apps
- Status: live

## D-DKIT-0002: The standard: the Chrome app matches the desktop app (D-DKIT-0002)

- Date: 2026-11-23
- The user: "do the same for lego tracker and smakmal, and this should be standard for all future developments for my own applications"
- Decision: The desktop pieces the personal apps share, in one library, so each piece is written and fixed once.
- Applies to: README.md#the-standard-the-chrome-app-matches-the-desktop-app
- Status: live

## D-DKIT-0003: A new app (`desktop-kit create`) (D-DKIT-0003)

- Date: not recorded
- The user: "any future application made as a proper application"
- Decision: From APPS.TEMPLATE.
- Applies to: README.md#a-new-app-desktop-kit-create
- Status: live

## D-DKIT-0004: Decision (Q2, the user: "mini pc and my own pc"): one lease, one machine at a time (D-DKIT-0004)

- Date: not recorded
- The user: "mini pc and my own pc"
- Decision: The local service runs on the mini PC and on the user's own PC.
- Applies to: docs/research/APPS.CHROME.md#decision-q2-the-user-mini-pc-and-my-own-pc-one-lease-one-machine-at-a-time
- Status: live

## D-DKIT-0005: The sync standard for the desktop apps (D-DKIT-0005)

- Date: not recorded
- The user: "desktop kit: every project has its own firebase so sync doesn't rely on the desktop app running (like lego-tracker), budget-tracker and smakmal follow same method (sync to firestore, local backup)"
- Decision: The sync standard for the desktop apps
- Applies to: docs/sync-plan.md#the-sync-standard-for-the-desktop-apps
- Status: live

## D-DKIT-0006: The tray's Exit truly closes an app (DK.TRAY.EXIT) (D-DKIT-0006)

- Date: 2026-12-28
- The user: "the chrome apps should have an exit (close) option that truly closes them, not just to the tray"
- Also the user, just before: "chrome is closed, only the apps are running that can't be quit"
- Decision: Every Chrome app's tray menu ends with Exit; it closes the app's windows, removes the icon, and stops the app's timed jobs and services until a window of the app opens again. It replaces the old Quit, which kept the icon with "(quit)".
- Taken under the item (the agent's choices, not the user's words; the user may reverse any): the exit is kept in tray.json, so a restart of the service or a sign-in keeps it; the service and the tray host run on unseen when no app has an icon left, and `tray status` names the exited apps; a window that refuses to close only warns in the log, the exit stands; only a page's event stream connecting (a window opening) brings an app back, not a report or a click; a running job is cut off by its abort signal; a leased app keeps its lease (its jobs are held, not handed to another PC); an app's old `quit` token and `ctx.tray.quit()` are this Exit.
- Taken under DK.TRAY.EXIT.UNLINKED (2026-12-28, the agent's choices after Rawe Ceek, whose page opens no event stream, was found exited with no way back; the user may reverse any): Exit is offered (the menu entry, `ctx.tray.exit()` and `quit()`) only to an app whose page has opened its event stream at least once, kept as `linked: true` in tray.json and never cleared, so an app that can never come back from Exit is never given it; an app already exited whose page never linked comes back when the service starts, and `tray unexit <app>` brings any exited app back at once (the running service through the control route `/control/tray-unexit`, a stopped one by tray.json); a report without a stream does not link an app. Left open: an app that linked once and later drops the stream can still be exited, and `tray unexit` is its way back.
- Taken under PWA.SERVICE.EXIT.DOC (2026-12-28, a correction of the wording, no change of behaviour; measured with a real Chrome, 159, by pwa-kit's PWA.SERVICE.EXIT): the page's own `window.close()` on the `exit` event is a fast path, not the way. Chrome lets a script close its window only while the window has one history entry (as launched) or when the page opened it; a window that has moved (`history.pushState`, a navigation: nearly every session) refuses with "Scripts may close only the windows that were opened by them.", and no in-page way round it works. So the host's UI Automation close (`WindowPattern.Close`) is what closes an app's window in a real session, and a window that refuses even that only warns after the last pass.
- Taken under DK.TRAY.EXIT.BT-SHEET-ON-EXIT (2026-12-28, the agent's choices, from the own-apps rule that a Chrome app acts like its desktop app, whose Quit held the close for an exit sync of 15 s at most; the user may reverse any): a page that must finish something before its window closes says so in its report (`exiting: true`, then `false`), and the host's close passes do not start while it is saving: they wait for the page's "done" (then 0.5 s), or 15 s after the click, or the last page stream ending; a page that sends no note keeps the 1.5 s. The note is not state (never kept in tray.json, no redraw), is heard only while the app has exited, and carries no page id, so one page's "done" ends the wait for all. The 15 s is the service's own ceiling: a page that stalls does not keep the window open longer.
- Also the user, 2026-12-29, after DK.TRAY.EXIT.UNLINKED: "the exit button from the chrome apps has vanished, it was there yesterday"
- Taken under DK.TRAY.EXIT.GONE (2026-12-29, the agent's choices; the user may reverse any): the Exit of an app that never linked stays off (the UNLINKED protection stands), but the tray now (1) takes the name a page uses in `/tray/<name>` and `/tray/<name>/events` as the key, or else the one app whose key or tray name is the same word (Brick Tracker's deployed page says `bricktracker`, the key is `lego-tracker`), so that page links without a new deploy; a name that fits two apps or none is still 404; the key always wins; the first use of such a name is logged; and (2) shows a greyed "Exit (open its window once first)" where Exit will be for an app not yet linked, so the missing entry is explained. Not taken: offering Exit by a window found by its title before the page links (an exited app comes back only by its stream, so a page that cannot link would be stranded).
- Applies to: README.md#exit-dktrayexit, README.md#exit-only-for-an-app-whose-page-has-linked-dktrayexitunlinked, README.md#a-page-may-name-its-app-by-the-trays-key-or-its-tray-name-dktrayexitgone, src/service/tray.ts, src/service/host.ts, src/service/cli.ts
- Status: live

## D-DKIT-0007: The service registers every installed app's modules from its manifest (DK.SERVICE.MANIFEST-SYNC) (D-DKIT-0007)

- Date: 2027-01-02
- The user: "for the desktop kit, I was thinking that it would be a unified service, that serves all chrome applications, their processes, even when they are not running explicitly / sort of like a listener service that is always on, sitting in the background, so using an app's services doesn't require the app to be running, but the desktop kit alone would suffice (so 1 desktop kit app, with always running and answering services)"
- Also the user, asked whether to queue this item: "yes, both"
- Decision: The one desktop-kit service reads the desktop-kit.app.json of each app installed on the machine and registers the modules and origins it lists by itself, so an app that adds a module needs no `services add` on any machine; the per-machine switch still wins.
- Taken under DK.SERVICE.MANIFEST-SYNC (2027-01-02, the agent's choices; the user may reverse any): the apps are found only from what the machine already knows (the apps and the apps folder in setup.json with the catalog's folder names, and the app root of every module already registered), never by scanning the disk, and a manifest under another id than the setup gives its folder is ignored; the sync runs at start, on `reload`, after `update` (which restarts the service), on a change of a manifest file (a watch, read after 500 ms of quiet) and every 60 s (the poll for a missed change and a module built since); the role is setup.json's, else inferred from the lease setting (solo, the preferred holder of the shared lease is mini, else pc); a module switched off by hand (`services off`, or found off when a sync takes over one registered by hand) is never switched on by a sync; a module gone from its manifest is switched off and marked gone, never deleted, and is switched on again when listed again unless off by hand; a listed module whose file is missing or does not load is pending with the manifest's build steps and fails nothing else; a manifest origin passes the checks of `origins add` one by one, is removed when its manifest drops it, is never allowed again once removed by hand, and a hand-added origin is never removed by a sync; a manifest with key-like text, broken JSON or a broken rule changes nothing of what it listed, with one warning; `services remove` of a listed module is registered again by the next sync, so `services off` is the way to keep it away.
- Applies to: README.md#the-modules-an-apps-manifest-lists, README.md#origins-and-chromes-prompt, src/service/manifestSync.ts, src/service/host.ts, src/service/profile.ts, src/service/cli.ts
- Status: live

## Left out

Quotes the extractor found that are not the user's own words (a template, an agent's example, a quote of someone else), kept so a re-run does not add them again.
