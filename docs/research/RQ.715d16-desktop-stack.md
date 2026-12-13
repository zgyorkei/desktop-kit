# RQ.715d16 - Proper desktop applications for SmakMal, BrickBudget, Brick Tracker and every later app

Asked by M (agent-44) for APPS.PLAN. Written by John of the Lone Gunmen, 2026-11-16. The two halves are kept beside
this note: [RQ.715d16-local.md](RQ.715d16-local.md) (the four repositories, file:line) and
[RQ.715d16-online.md](RQ.715d16-online.md) (the stack comparison, a full matrix and 102 dated sources). Source
numbers [n] below are that file's, plus [103]. "Checked" marks the sources John reopened for the claims made here.

Scope (the user's picks): Windows now, macOS prepared; private installs; unsigned (no code signing, by decision); one
codebase with the web version, websites on Vercel.

## The answer

**Stay on Electron and make desktop-kit its own successor, in place. Try Tauri 2 only for a new app whose backend
needs no Node, and build it off this machine (CI).**

| Rank | Stack | For |
|---|---|---|
| 1 | Electron 45 + electron-builder 26 on an evolved desktop-kit | the three apps, and the template for new ones |
| 2 | Tauri 2 | a new app with no Node work behind its window, after a spike built on CI passes |
| 3 | Wails v3 | watch only: stable since 2026-10-26 [48] |
| - | Neutralino, .NET WebView2 host, Flutter, React Native, Electrobun | not recommended: no update integrity [57]; no macOS [61]; UI rewrite and Firebase gaps on desktop [68][73]; one maintainer [74] |

The online half ranked Tauri 2 first for new apps. The local facts below reverse that for this user's apps:

1. **The shell is not what is missing.** No app has a desktop auto-update. BrickBudget has no installer at all: it
   runs from its repository's `release` folder. Only SmakMal uses desktop-kit; the other two still carry their own
   copies (local: Headline facts). All of this can be fixed in Electron in days, with no rewrite.
2. **The Node code in the main process is what carries the weight.** This covers:
   - Playwright scraping: Brick Tracker ships its own Chromium, 436 MB; BrickBudget drives the installed Chrome or Edge.
   - SmakMal's Express `/api` and its Claude Code child process.
   - Gemini calls and git publishing.

   Tauri has no Node in its backend. Each of these becomes a sidecar `.exe` built with pkg, or is rewritten in Rust
   [25] (checked).
3. **No memory gain on Windows.** An empty app in Release uses about 279 MB with Electron and about 312 MB with Tauri
   [78] (checked; the benchmark gives no date and no versions). Tauri's real gain is size: about 3 MB against 373 MB
   [78]. Brick Tracker's 818 MB, though, is mostly its scraper's Chromium, which stays in any stack. Today, measured
   in the tray: Brick Tracker uses 488 MB working set and BrickBudget 496 MB.
4. **This machine audits every fresh unsigned executable.**
   - Microsoft Defender's rule that blocks executables without enough prevalence, age or trusted-list standing (ASR
     rule 01443614) runs in Audit mode here, and every audit is reported to IT (memory `no-av-triggers`).
   - A Tauri build compiles and runs new executables on every build: Cargo build scripts (standard Cargo behaviour,
     unverified here) and the app itself in `tauri dev`.
   - Electron's dev loop runs the `electron.exe` from npm. None of the recorded audits came from it.
   - In any stack, each new release is a new hash that has to build reputation again [84] (checked).
5. **Firebase sign-in already works in Electron.**
   - How it works today: Google's consent page opens in the system browser, the code returns to a loopback port
     protected by PKCE, and `signInWithCredential` signs in. The page is served on a fixed `http://localhost` origin
     (desktop-kit/README.md:35-40, 111-115).
   - In a built Tauri app the origin is `tauri://localhost` or `tauri.localhost`, and Firebase refuses it with
     `auth/unauthorized-domain` [43] (checked). Two forum replies (2024-05-03, 2024-10-07) report a fix with
     `initializeAuth()`. A reply of 2024-03-06 reports a separate `auth/requests-from-referer` block.
   - Tauri's Localhost plugin would keep `http://localhost`, but its own page warns of "considerable security risks"
     [103] (checked).
6. **A later move stays open.** The sync standard approved on 2026-11-15 has every device write Firestore directly and
   makes the background services optional. So the parts of desktop-kit that run in the browser (`sync`, `sync/jobs`,
   `sync/migrate`) do not depend on the shell (desktop-kit/docs/sync-plan.md:3-32, 95-101).

**Where Tauri is better, and why it stays on the list:**
- Its update signature is mandatory and costs nothing; it is not Windows code signing [23] (checked).
- It installs per user into `%LOCALAPPDATA%` with no administrator by default [26] (checked).
- Builds are about 3 MB [78].
- macOS is reachable later: ad-hoc signing plus GitHub's macOS runners [28][39].

## How the leading three compare

| Criterion | Electron + electron-builder 26 | Tauri 2 | Wails v3 |
|---|---|---|---|
| Reuse of React + Vite + Firebase | full; already running | full in WebView2; Firebase Auth origin needs work [43] | full web code; backend in Go [49] |
| Node work in the main process | as it is | pkg sidecar or Rust [24][25] | Go rewrite |
| Idle memory / build size (Windows, empty app) | ~279 MB / ~373 MB [78] | ~312 MB / ~3 MB [78] | ~330 MB / ~11 MB [78] |
| Tray, start at logon, single instance, deep links, notifications | all built in [4][5][7] | core tray plus official plugins [30][31][32][33][35][36] | built in [49][52][53] |
| Long-running services | Node main process or `utilityProcess` [6] | `prevent_exit`, sidecars [42][24] | Go services [49] |
| Update without code signing | v26: installs unverified; v27: opt-out plus Ed25519 manifest [10] (checked) | signature required, free [23] (checked) | optional Ed25519 [51] |
| Build on this machine | no new toolchain; installed 7-Zip 26.03 via `ELECTRON_BUILDER_7ZIP_PATH` (v26) | Rust and MSVC build tools [29]; fresh executables while building | Go 1.26+ [49] |
| macOS without notarisation | no auto-update unsigned [8]; ad-hoc is opt-in [12] | ad-hoc `-`, Mac or macOS CI needed [28][39] | Mac needed [54] |
| Maturity | 45.3.3 on 2026-11-14; a major every 8 weeks, 3 supported [1][2] | 2.12.5 on 2026-10-21; v3 in alpha [20][21] | v3.0.0 on 2026-10-26 [48] |

## Unsigned updates and Windows security (any stack)

- **electron-builder 26** (stable): with no `publisherName`, updates "install without verifying them" [10] (checked).
- **electron-builder 27** (alpha.14, 2026-10-29 [17]): fails closed.
  - Two opt-ins are needed: `win.verifyUpdateCodeSignature: false`, and an Ed25519 key for `latest*.yml`
    (`electron-builder create-update-key`). The key only proves the update came from you; it is not Windows code
    signing [10] (checked).
  - It also **removes `ELECTRON_BUILDER_7ZIP_PATH`, and setting it fails the build.** The replacement,
    `toolsets.sevenZip`, takes a `.tar.gz`, a `.zip` or a `file://` folder holding `bin/7za.exe` [10][14] (checked).
    Whether the installed 7-Zip 26.03, which ships `7z.exe`, can be given there is unverified. Until it is, **stay on
    26.**
- **SmartScreen**: an unsigned installer shows "Windows protected your PC" and needs "Run anyway". Reputation starts
  at zero for every new version [86].
- **Updates the app downloads itself** carry no Mark of the Web, so they probably avoid the SmartScreen prompt. This is
  an inference from [88][89]; Microsoft does not say it.
- **The prevalence rule (ASR 01443614)** may block an updated app until the new version builds reputation. Its criteria
  cannot be configured; the remedies are exclusions or Audit mode, and only IT sets those [84] (checked).
- **Smart App Control** blocks unknown unsigned code wherever it came from, and its only remedy is turning it off [87].

## The migration path

### The successor kit: desktop-kit, evolved (not replaced)

Its parts are already the right ones (local: desktop-kit). Add:

1. **`desktop-kit/update`**: electron-updater on electron-builder 26.
   - NSIS only on Windows, with differential (blockmap) downloads [9].
   - The feed is a generic HTTPS folder on each app's own Vercel site, or GitHub Releases.
   - The app asks before it installs, and installs only on Quit, so the reputation hit lands when the user expects it.
   - Plan the v27 Ed25519 manifest once the 7-Zip question is answered. Do not ship a signed manifest and then drop it:
     installs that hold the key reject unsigned manifests [10] (checked).
2. **`desktop-kit/services`**: the optional background services in a `utilityProcess` [6], behind the services
   switch (DK.SERVICES-SWITCH, sync-plan.md:97). Firestore jobs come from `sync/jobs`.
3. **One scraper module**: Playwright with either the installed Edge or Chrome (BrickBudget's way,
   electron/productLookup.cjs:16-17) or the bundled Chromium (Brick Tracker's way, scraper/engine.ts:39-66). Each app
   picks per shop.
4. **DK.RELEASE**: pin the kit by release tag, not by `file:` link (README.md:572-583).

Keep the browser-safe parts free of any shell, as they are now. Write no shell abstraction until a second shell
exists.

### The template for new apps

A starter with the layout SmakMal already uses:
- Vite and React at the root, and `api/` for Vercel;
- `desktop/` on the kit's `shell`, `google-signin`, `packaging`, `update` and `sync/desktop`;
- the PWA from pwa-kit;
- Firestore from `desktop-kit/sync`;
- a fixed loopback port per app, and secrets read at run time (README.md:111-138).

### Per app, smallest first

| App | Steps | Size |
|---|---|---|
| SmakMal | already on the kit: add `update`, and the backup in SM.SYNC.ON-KIT | small |
| Brick Tracker | LT.SYNC.ON-KIT first (the Drive mailbox goes, Firestore plus a backup); then its own shell, store, google-signin and packaging give way to the kit's; then `update`; the scraper moves to the shared module | medium |
| BrickBudget | BT.SYNC.ON-KIT first (Firestore replaces the localStorage store of record); then the kit's NSIS installer replaces `@electron/packager` and the zip in the repository, `background.cjs` gives way to the kit's tray and start at logon, and `googleAuth.cjs` to `google-signin`; then `update`. 32 IPC channels to rewire | largest |

### desktop-kit's staged retirement (of its parts, not the kit)

1. `drive` and `drive/desktop` go after LT.SYNC.ON-KIT (decision D4-A, sync-plan.md:113-114).
2. The apps' own copies go as each app moves (lego-tracker `desktop/src/{store,drive,oauth,googleSession}`;
   budget-tracker `electron/{googleAuth,background,lifecycle}.cjs`).
3. If a Tauri spike succeeds: a separate shell part for Tauri (`desktop-kit/tauri`, or a kit of its own). The
   browser-safe parts carry over unchanged. The Electron parts stay as long as an app uses them.

### The Tauri spike (optional, its own item)

- One new, small app with no Node backend, built on a GitHub Actions Windows runner so that no fresh build executables
  run on this machine.
- What it must show:
  - Firebase sign-in in the **built** app (`initializeAuth`, or the Localhost plugin);
  - the updater with its signature;
  - the ASR audits on install and on update;
  - its memory beside the Electron version.

## Risks

- **The update channel is unprotected on 26.** electron-builder 26 installs unsigned updates unverified [10], so the
  feed's HTTPS is the only protection until the v27 Ed25519 manifest.
- **The 7-Zip rule is at risk in v27** [10][14].
- **Electron moves fast.** A major every 8 weeks and only the latest 3 supported [1]: 46 is planned for 2027-01-05.
  That means a regular kit upgrade.
- **Every new version starts without reputation, in any stack** [84][86]. On this machine each first run is an audit
  reported to IT. Release less often, and let the user start fresh builds (memory `no-av-triggers`).
- **macOS on Electron without signing has no auto-update** [8]. Tauri's route to macOS is better [28].
- **Installs stay large:** 107 MB to 818 MB measured, against about 3 MB for Tauri's shell [78].

## Open questions for the user

1. Do the personal PCs and the mini PC have Smart App Control on, or the prevalence rule (ASR) in Block mode? Either
   one decides whether unsigned builds run there at all [82][87]. This machine is in Audit mode (memory).
2. Where should the update feed live: each app's Vercel site, or GitHub Releases (a private repository needs a token
   on each PC)?
3. Is a Tauri spike wanted now, or only when the next new app is planned?

## What stays unknown

- Whether `toolsets.sevenZip` accepts the installed 7-Zip 26.03 [14].
- Whether `electron.exe` from npm is Authenticode-signed, and whether electron-builder's resource edit invalidates it.
- Idle CPU for any stack: no measured benchmark was found. SmakMal's memory: it was not running.
- Whether Tauri's NSIS bundler downloads NSIS at build time on Windows: its page does not say [26] (checked).
- Whether the Firebase `initializeAuth` fix holds in a built Tauri app today: two forum replies only [43].

## Sources

The decision-relevant ones, with dates. The full list of 102 is in [RQ.715d16-online.md](RQ.715d16-online.md),
section (e).

| # | Source | Date | Checked |
|---|---|---|---|
| 1 | https://releases.electronjs.org/schedule | retrieved 2026-11-16 | |
| 6 | https://www.electronjs.org/docs/latest/api/utility-process | retrieved 2026-11-16 | |
| 8 | https://www.electronjs.org/docs/latest/tutorial/code-signing | retrieved 2026-11-16 | |
| 9 | https://www.electron.build/docs/features/auto-update | retrieved 2026-11-16 (v27 docs) | |
| 10 | https://www.electron.build/docs/migration/v27-build-changes | retrieved 2026-11-16; v27 unreleased | yes |
| 14 | https://www.electron.build/docs/toolsets | retrieved 2026-11-16 | |
| 17 | https://api.github.com/repos/electron-userland/electron-builder/releases | 2026-10-26 / 2026-10-29 | |
| 23 | https://v2.tauri.app/plugin/updater/ | 2025-11-28 | yes |
| 25 | https://v2.tauri.app/learn/sidecar-nodejs/ | 2026-09-21 | yes |
| 26 | https://v2.tauri.app/distribute/windows-installer/ | 2026-11-05 | yes |
| 28 | https://v2.tauri.app/distribute/sign/macos/ | 2026-05-17 | |
| 43 | https://github.com/tauri-apps/tauri/discussions/4805 | 2022-07-31 to 2025-12-12 (OLD) | yes |
| 48 | https://api.github.com/repos/wailsapp/wails/releases | 2026-10-26 / 2026-11-01 | |
| 78 | https://github.com/Elanis/web-to-desktop-framework-comparison | retrieved 2026-11-16; no measurement date | yes |
| 84 | https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction-faq | ms.date 2026-05-04, updated 2026-08-14 | yes |
| 86 | https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation | ms.date 2026-05-04 | |
| 87 | https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/overview | ms.date 2026-09-30 | |
| 88 | https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web/ | 2016-04-04, updated 2026-09-01 | |
| 103 | https://v2.tauri.app/plugin/localhost/ | 2025-02-22 (OLD) | yes |

Local sources: the four repositories at smakmal a019ff3, budget-tracker ef0911b, lego-tracker 2a824e6 and desktop-kit
af09e14, read 2026-11-16, with file:line in [RQ.715d16-local.md](RQ.715d16-local.md). Sizes and memory were measured
on 2026-11-16. This machine's ASR mode: the user's memory `no-av-triggers` (2026-11-09).
