# RQ.715d16.LOCAL - how the personal apps are built and run today (read 2026-11-16)

Read only. Repositories: C:/git_personal/{smakmal, budget-tracker, lego-tracker, desktop-kit}. HEADs: smakmal a019ff3, budget-tracker ef0911b, lego-tracker 2a824e6, desktop-kit af09e14 (DK.SYNC committed; nothing uncommitted in desktop-kit; smakmal has two untracked research notes).

## Headline facts

- **All three desktop apps are Electron 45**, Windows only, unsigned, per-user, with **no desktop auto-update** in any of them (no electron-updater, no feed; grep over desktop/electron sources and READMEs finds none).
- **Only SmakMal consumes desktop-kit** (`google-signin`, `shell`, `packaging`: smakmal/desktop/src/main.ts:4-5, smakmal/desktop/package.json devDeps `desktop-kit@file:../../desktop-kit`). lego-tracker and budget-tracker still carry their own copies (desktop-kit/docs/sync-plan.md:45).
- **The kit itself is Electron-shaped**: `electron >=45` optional peer (desktop-kit/package.json peerDependencies); `shell` = loopback server + BrowserWindow + IPC; `packaging` = electron-builder NSIS. The browser-safe parts (`sync`, `sync/jobs`, `sync/migrate`, `drive`) are shell-agnostic (desktop-kit/README.md:21-24, 346-347).
- **The sync standard was approved 2026-11-15**: Firestore is the store of record written directly by every device; nothing waits for a desktop; each PC keeps a daily backup; background services are optional jobs through Firestore (desktop-kit/docs/sync-plan.md:3-32, 95-101). This removes most of the reasons a desktop shell must be "heavy".
- **Node is load-bearing in the desktop main process** in all three apps (Express API, Playwright scraping, child processes): any non-Node shell (Tauri, Wails, .NET, Flutter) needs a Node sidecar or a rewrite of these parts.

## Per app

### SmakMal (C:/git_personal/smakmal)
| | Fact | Source |
|---|---|---|
| Web | React 19, Vite 6, react-router 7, i18next, Tailwind 4, Firebase 12 | package.json deps |
| Web hosting | Vercel; `api/index.ts` serverless + `server.ts` for dev, shared `lib/server-api.ts` | README.md:16-17 |
| PWA | full PWA: worker, update bar ("A new version is ready"), share target, push reminders on Vercel's 15-min schedule | README.md:115-178; src/components/UpdateBar.tsx:6; git a019ff3 |
| Desktop | `desktop/` package `smakmal` 0.1.0, Electron 45.0.0, electron-builder 26.18.0 | desktop/package.json |
| Page | web built for desktop into desktop/web, served on `http://localhost:47331` (fixed port keys Firebase session and Firestore cache) | README.md:186-187; desktop/src/main.ts:28 |
| Local API | Express `/api` in the main process; AI calls via Claude Code (`claude -p` child process), the Anthropic SDK profile, then the website's `/api` | desktop/src/api.ts:1-7, 45-47; lib/ai/claudeCode.ts:110; README.md:40-61, 193-196 |
| Sign-in | system browser + loopback PKCE (desktop-kit/google-signin), ID token to Firebase `signInWithCredential` | README.md:188-190; desktop/src/main.ts:59-60 |
| Data | Firestore with `persistentLocalCache`, no local backup yet | README.md:191-192; desktop-kit/docs/sync-plan.md:42-44 |
| Background | optional reminder timer every 15 min while running | desktop/src/reminders.ts:42; README.md:207-210 |
| Shell | plain window: no tray, no start with Windows, close quits; single instance | README.md:197; desktop/src/main.ts:118 |
| Packaging | desktop-kit buildInstaller: NSIS one-click per user, installed 7-Zip 26.03+, web and package secret guards | README.md:221, 226-229 |
| Size | installer 107 MB; installed 362 MB (%LOCALAPPDATA%\Programs\SmakMal) | measured 2026-11-16 |
| IPC | 5 channels: auth:google, settings:open, setup:load, setup:pickOAuthClient, setup:save | desktop/src/preload.ts:7-11; setupPreload.ts:5-8 |

### BrickBudget (C:/git_personal/budget-tracker)
| | Fact | Source |
|---|---|---|
| Web | React 19, Vite 8, Tailwind 4, Firebase 13, TypeScript 7; separate web companion build (`vite.web.config.ts`, `web:build`) | package.json |
| Desktop | root package is the Electron app, `main: electron/main.cjs`, Electron 45, CommonJS | package.json |
| Page | `loadFile(dist/index.html)` (file://) or the Vite dev server | electron/main.cjs:56-58 |
| Data | the desktop's localStorage is the store of record; phone edits go through Drive files and wait for the desktop; no file backup | desktop-kit/docs/sync-plan.md:23-25, 39-44 |
| Sign-in | own loopback PKCE, refresh token in safeStorage | electron/googleAuth.cjs:6-7, 62-69 |
| Background | tray app, hides on X, start at login hidden, daily price checks, notifications | electron/background.cjs:3, 62, 102, 134; README.md:42-56 |
| Node in main | Playwright (`playwright-core`, drives installed Chrome/Edge), shop scrapers, Gemini, registry publisher to git, PPTX, cpu load | electron/productLookup.cjs:4-17, 249; electron/main.cjs:7-15 |
| Packaging | `@electron/packager` folder + PowerShell zip; runs from repo `release/BrickBudget-win32-x64` (no installer); swap-in build | README.md:6-40; scripts/package-app.mjs:2-11 |
| Size | unpacked 388 MB, zip 160 MB | measured 2026-11-16 |
| Running cost | 4 processes, 496 MB working set, 318 MB private (in tray) | measured 2026-11-16 |
| IPC | 32 channels (ai, app, google, guide, product, registry, settings, source, system, teach) | electron/preload.cjs |

### Brick Tracker (C:/git_personal/lego-tracker)
| | Fact | Source |
|---|---|---|
| Web | React 19, Vite 6, Tailwind 4, Firebase 12; Express backend shared by `server.ts` and Vercel `api/index.ts` | README.md:121-125 |
| Desktop | `desktop/` package 0.2.0, Electron 45, electron-builder 26.18, own esbuild | desktop/package.json |
| Page | loopback `http://localhost:47321` | desktop/src/main.ts:27-28 |
| Data | Firebase mode + local-first copy synced both ways; Drive mailbox (to be dropped, D4-A); "On this PC only" mode | desktop-kit/docs/sync-plan.md:19-22, 39-41 |
| Background | tray always, start with Windows hidden, 4 AM daily refresh from a page timer (`backgroundThrottling: false`), desktop job handshake (`desktopStatus`, `refreshRequests`) | desktop/src/main.ts:29-30, 107-118, 135; installer/installer.nsh:4-5, 46; sync-plan.md:41 |
| Node in main | Playwright with its **bundled Chromium** shipped in the installer (Amazon served 503 to the installed Chrome) | desktop/src/main.ts:32-36; src/scraper/engine.ts:39-66; scripts/prepare-chromium.mjs:1-19 |
| Packaging | electron-builder NSIS per user, own 7-Zip 26.03+ locator, Run key written by installer | scripts/package.mjs:1-63, 124; installer/installer.nsh:46 |
| Size | installer 237 MB, installed 818 MB, of which the bundled Chromium 436 MB | measured 2026-11-16 |
| Running cost | 4 processes, 488 MB working set, 289 MB private (in tray) | measured 2026-11-16 |
| IPC | 32 channels (auth, config, drive, settings, setup, store, tray) | desktop/src/preload.ts; src/store/ipc.ts:20 |

## desktop-kit (C:/git_personal/desktop-kit) 0.1.0

ESM + CJS via tsup, Node 22 (package.json). Subpaths (README.md:12-24):

| Part | Electron-bound? | Portable to another shell? |
|---|---|---|
| `.` inElectron() | yes | trivial |
| `google-signin` (loopback PKCE, kept session) | no: takes `openExternal` and `safeStorage` as parameters (README.md:42-43) | yes, wherever Node runs (sidecar), or rewrite (Tauri has an OAuth/loopback plugin route) |
| `shell` (loopback server, window, appIpc, single instance, setup window, tray, dev start) | yes (Electron passed in) | replaced by the new shell's equivalents |
| `packaging` (electron-builder NSIS, 7-Zip guard, secret guards, Squirrel stub) | electron-builder | guards reusable; installer builder replaced |
| `store` (AccountStore, atomic files, daily backups, empty-copy guard) | Node fs | Node sidecar, or Rust port |
| `drive`, `drive/desktop` (mailbox) | browser + Node | to be removed (sync-plan D4-A) |
| `sync`, `sync/jobs`, `sync/migrate` | browser-safe | **unchanged in any webview shell** |
| `sync/desktop` (backup writer + IPC) | Electron main | Node sidecar or port |

Consumption: `file:../../desktop-kit` link while developed; DK.RELEASE (tag tarball) not done yet (README.md:559-583). Tests: 124 (git af09e14).

Sibling: **pwa-kit** (C:/git_personal/pwa-kit) holds the PWA parts (manifest, worker, update, install, offline, share, push, session); no app uses it yet (pwa-kit/README.md:1-30).

## Comparison

| Capability | SmakMal | BrickBudget | Brick Tracker | desktop-kit |
|---|---|---|---|---|
| Electron | 45.0.0 | ^45.0.0 | ^45.0.0 | peer >=45 |
| Page origin | loopback :47331 | file:// | loopback :47321 | loopback server |
| Firestore | yes, persistent cache | no (moving, BT.SYNC.ON-KIT) | yes + local copy | sync standard |
| Tray / start at login | no / no | yes / yes | yes / yes | opt-in |
| Background jobs | 15-min reminder call | daily price checks | 4 AM refresh, job handshake | sync/jobs |
| Playwright / browser | no | installed Chrome/Edge | bundled Chromium (436 MB) | none |
| Node in main | Express, Claude Code child | Playwright, scrapers, Gemini, git publish | Playwright, Express, store | store, google-signin |
| Installer | NSIS (kit) | none (zip/folder) | NSIS (own) | NSIS |
| Auto-update | none | none | none | none |
| Signing | none | none | none | refused by design (README.md:164-165) |
| IPC channels | 5 | 32 | 32 | appIpc |

## The migration surface (what a non-Electron shell must replace)

- **SmakMal**: 5 IPC channels; `safeStorage`, `shell.openExternal`, `dialog`; Express `/api` with the Claude Code child process and Anthropic SDK (Node). Smallest surface; the page is already Firestore-direct.
- **BrickBudget**: 32 IPC channels; Tray (20 refs), Notification, setLoginItemSettings, safeStorage (10), setAppUserModelId; Playwright + scrapers + Gemini + git publishing in Node. Largest surface, and its data model is moving to Firestore anyway (BT.SYNC.ON-KIT).
- **Brick Tracker**: 32 IPC channels (17 store:*, 4 drive:* to be dropped); Tray, setLoginItemSettings, safeStorage (7); Playwright with bundled Chromium; local store. Moving to Firestore + backup (LT.SYNC.ON-KIT) shrinks the store channels.

## Not established
- Idle CPU of the apps (only cumulative CPU seconds were readable); SmakMal's runtime memory (not running).
- Whether the mini PC runs all three apps or which one has services on (DK.SERVICES-SWITCH named in sync-plan.md:97, not yet built).
