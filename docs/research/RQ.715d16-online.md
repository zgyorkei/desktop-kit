# RQ.715d16 - Desktop route for React + Vite + Firebase apps (online research)

Retrieved 2026-11-16. Online sources only. Every fact carries a source number from section (e). "unverified" = no fetched page supports it. Sources older than 12 months (before 2025-11-16) are flagged OLD in section (e). electron.build pages are the "next (v27)" docs, which state v27 is not yet released [9][10][11].

Columns: **EL** Electron + electron-builder/electron-updater; **TA** Tauri 2; **WA** Wails (v2 / v3); **NE** Neutralino.js; **NET** WebView2 host on .NET (WinUI 3 / WPF / WinForms); **FL** Flutter desktop; **RN** React Native for Windows + macOS; **EB** Electrobun (added: credible newcomer, v1 announced 2026-02-06, Windows x64 "Official", 13.1k stars [74][75]; single maintainer who does not promise to review issues or PRs [74]).

## (a) Matrix

| # | Criterion | EL | TA | WA | NE | NET | FL | RN | EB |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Reuse of React + Vite + Firebase JS SDK | Full: Vite build runs in bundled Chromium; Electron is not in Firebase's supported-environment tables [97] | Full: Vite output in WebView2 [26][29]; Firebase Auth in built app needs a workaround (8) [43] | Full web frontend; backend in Go [49] | Full web frontend; backend via extension processes [59] | Full UI in WebView2 (virtual host mapping gives an https origin) [62]; host in C# | None: Dart rewrite; FlutterFire on Windows "not intended for production" [68] | Partial: React logic only, UI rewritten; Firebase via JS fallback, Firestore = lite (no onSnapshot) [73] | Full web frontend; Bun main process [74] |
| 2 | Measured idle RAM / size (Windows x64 Release, CI, no measurement date [78]) | ~279 MB in use, build ~373 MB, start ~195 ms [78]; Electron ^45.1.0 in the run's manifest [79] | ~312 MB, build ~3 MB, start ~650 ms [78]; Tauri CLI ^2.12.4 [79] | ~330 MB, ~11 MB, ~572 ms [78]; version not stated | ~502 MB, ~2 MB [78]; version not stated | No measured benchmark found (unverified) | ~377 MB, ~25 MB, ~2008 ms [78] | None found | macOS (implied): 418 MB bundle (bundled CEF), 208 MB idle, 773 ms; versions not stated [81] |
| 3 | Native integration | Tray, Notification (Win: Start Menu shortcut + AppUserModelID needed [7]); app.setLoginItemSettings (Win/mac) [4]; setAsDefaultProtocolClient + second-instance/open-url [4][5]; requestSingleInstanceLock [4]; Node fs | Core tray (Cargo feature tray-icon) [33]; plugins: notification (Win: installed apps only) [32], autostart [36], deep-link (Win: registered at install, runtime register()) [31], single-instance (register first) [35], fs [30] | v3: app.SystemTray.New(), notifications, single instance, custom URL protocols, file associations [49][50][52][53]; autostart not in changelog [50]; v2 docs not reachable (unverified) | os.setTray, os.showNotification [58]; autostart, single instance, protocols not documented on that page [58] | Full Win32/.NET access; WinUI has no built-in tray (community libraries; unverified) | Via plugins (unverified) | unverified | Tray API exists [76]; Windows deep links unverified |
| 4 | Long-running background work | Main process is Node; app keeps running if window-all-closed is handled [4]; utilityProcess = Node child process [6] | Rust core; ExitRequestApi.prevent_exit keeps app alive [42]; Node only as a sidecar exe (pkg) [24][25] | v3 Go services with lifecycle hooks; headless tray [49][52] | Extensions are separate processes over WebSocket; not killed on exit, must stop themselves [59] | Worker Service + AddWindowsService; sc.exe create needs admin [65] | unverified | unverified | Bun main process [74] |
| 5 | Auto-update without Authenticode | electron-updater 6.8.12 (stable) [17]: unsigned build installs updates without verification [10]. v27 / updater 7 (alpha): rejected unless win.verifyUpdateCodeSignature:false; Ed25519 manifest key required by default (npx electron-builder create-update-key) [10]. Win: NSIS only [9]. macOS: Squirrel.Mac needs a signed app [8][9] | Updater plugin; its signature "cannot be disabled"; key from tauri signer generate; TAURI_SIGNING_PRIVATE_KEY at build [23]; Windows: app quits before install, installMode passive default [23] | v3 built-in updater: ed25519 / ed25519ph / ecdsa-p256 or digest-only; helper swaps the exe; .msi not supported [51] | Neutralino.updater checkForUpdates/install; no signature or checksum check documented [57] | Velopack: signing via vpk pack; mac requires signing + notarisation; update verification not documented on that page [66] | None built-in (unverified) | None built-in (unverified) | bsdiff patches, self-hosted [74][75]; integrity unverified |
| 6 | Defender / SmartScreen / ASR (unsigned) | NSIS default per-user (oneClick true, perMachine false) [15]; same OS rules as all columns (see 6 below) | NSIS default currentUser, %LOCALAPPDATA%, no admin [26]; Tauri notes Smart App Control blocks unknown unsigned apps even if not browser-downloaded [27] | Same OS rules; in-place exe swap = new unsigned exe each update [51] | Same OS rules | Same OS rules | Same OS rules | MSIX path: unsigned install via -AllowUnsigned (Microsoft page failed to load; unverified) | Same OS rules |
| 7 | macOS without notarisation | No automatic ad-hoc signing; "-" is opt-in [12]; mac signing only on macOS [16]; unsigned: notifications emit failed [7], login items unreliable [4], no Squirrel.Mac updates [8] | signingIdentity "-" = ad-hoc; ARM needs a signature; users still whitelist [28]; needs an Apple device [28]; no meaningful cross-compilation [40]; tauri-action on macos-latest builds both arches [39] | macOS signing requires a Mac; ad-hoc via --identity "-" [54]; notifications need a packaged, signed app [53] | unverified | No macOS route (WebView2 host is Windows-only [61]) | macOS supported; FlutterFire macOS "beta" [68] | react-native-macos 0.83.0 [72] | macOS 14+ official [74]; signing not described [75] |
| 8 | Firebase Auth / Google sign-in | Google blocks sign-in in embedded browsers incl. Electron since 2021-01-04; pattern: system browser, id_token back via app protocol, signInWithCredential [93] | Built-app origin tauri://localhost (mac/Linux), https://tauri.localhost (Win, per maintainer) [43]; http://tauri.localhost by default, useHttpsScheme switches and moves storage [34]; tauri://localhost not accepted by Firebase; initializeAuth() reported fix [43]; tauri-plugin-oauth (loopback) [47], tauri-plugin-google-auth (browser + loopback, PKCE, client secret) [46] | Same system-browser pattern (unverified for Wails) | Same (unverified) | Same; WebView2 not named in Google's 2021 list, which names Android WebView and WKWebView [92] | FlutterFire Windows dev-only [68] | rnfirebase Other-platform auth partial [73] | Same (unverified) |
| 9 | Build toolchain on Windows | Node; electron-builder downloads toolsets (nsis, winCodeSign, sevenZip) [14]; NSIS payload is 7z [15]; v27 removes ELECTRON_BUILDER_7ZIP_PATH (set = build fails), use toolsets.sevenZip with bin/7za.exe [10][14] | rustup + MSVC toolchain, C++ Build Tools "Desktop development with C++", WebView2 (preinstalled Win10 1803+), VBSCRIPT only for MSI [29] | Go 1.26+ for v3 [49] | unverified | .NET 10 LTS or .NET 11 STS SDK [64] | Flutter 3.50.0 [67]; VS C++ (unverified) | VS + workloads (unverified); C# not supported in New Architecture [71] | Bun; Odin on Win needs VS Build Tools; no cross-compilation [76] |
| 10 | Maturity | 45.3.3, 2026-11-14 [2]; 45.0.0 stable 2026-10-20; 8-week cadence, latest 3 majors supported [1][3]; 123.9k stars [19]; electron-builder 26.18.1 (2026-10-26), v27 alpha.14 (2026-10-29) [17], maintained "during free time" [18] | 2.12.5, 2026-10-21 [20]; v3.0.0-alpha.6 2026-11-06 incl. tauri-runtime-cef [21]; Commons Conservancy programme, 112.9k stars [45] | v3.0.0 stable 2026-10-26, v3.1.0 2026-11-01, v2.17.1 2026-11-01 [48]; weekly minors [49]; 37.1k stars [55] | v6.10.0, 2026-10-06; minors every ~2 months [56]; 8.7k stars [60] | .NET 11 STS 2026-11-10; .NET 10 LTS to 2028-11-14 [64] | 3.50.0, 2026-11-11 [67] | RNW 0.85.0, 2026-10-20 [70]; New Arch default since 0.80 [71] | v1 2026-02-06 [75]; v2 out (date not stated) [76] |
| 11 | Migration from Electron | None | ipcMain/contextBridge to #[tauri::command] + invoke, emit/listen, channels [38]; permissions via capabilities [37]; Node main code to Rust or Node sidecar [25] | Main process to Go services [49] | Node code to an extension process [59] | Host rewritten in C# | Full rewrite | UI rewrite | Main process stays TypeScript (Bun; Node compatibility unverified) [74] |

## (b) Per-stack notes

### Electron + electron-builder / electron-updater
- Cadence: majors every 8 weeks, 3 supported; 45.0.0 stable 2026-10-20, 46 stable planned 2027-01-05 [1][3].
- Background: Node in the main process keeps the Firebase JS SDK usable without a second runtime; utilityProcess for isolated Node work [4][6]. Node.js is in Firebase's tables with partial Auth support (no popup/redirect) [97].
- Unsigned auto-update today (v26 / updater 6): a missing publisherName means updates install "without verifying them" [10]. v27 (alpha, [17]) fails closed: set win.verifyUpdateCodeSignature:false; the build also requires an Ed25519 key for latest*.yml unless updateManifest:false [10]. The Ed25519 key, like Tauri's, is update integrity, not Authenticode; the docs give no price [10].
- 7-Zip: v27 deletes ELECTRON_BUILDER_7ZIP_PATH and fails the build if it is set; toolsets.sevenZip takes a .tar.gz, .zip or file:// directory holding bin/7za.exe [10][14]. The installed 7-Zip ships 7z.exe, so whether it can be wired in as "7za.exe" is unverified. Risk for this machine's rule: stay on v26 until verified.
- Differential updates via blockmap, NSIS on Windows [9]. Auto-update targets: NSIS only on Windows [9].
- macOS unsigned: no auto-update (Squirrel.Mac) [8][9], notification events fail [7], login items need signing [4]. electron-builder does not ad-hoc sign by default [12].
- Electron's own code-signing page still says EV is needed (June 2023 rule) [8]; Microsoft now says EV no longer bypasses SmartScreen [86]. Treat [8] as outdated on that point.

### Tauri 2
- Updater: mandatory signature, cannot be disabled; keys via the CLI (tauri signer generate), public key in tauri.conf.json, private key in TAURI_SIGNING_PRIVATE_KEY [23]. The page does not name the algorithm [23]; minisign/ed25519 is the plugin's crate usage per a search snippet only (unverified). This is update integrity, separate from OS signing, and costs nothing but key custody [23].
- Installer: NSIS per-user to %LOCALAPPDATA% by default (no admin); MSI only on Windows; WebView2 bootstrapper by default (0 MB), offline ~127 MB, fixed ~180 MB [26].
- Native: tray in core [33]; plugins for notification, autostart, deep-link, single-instance, fs, updater, shell, store, window-state [30]. Deep links on Windows arrive as argv of a new process; single-instance's deep-link feature forwards them [31].
- Background: no Node in the backend; Node code becomes a pkg-built sidecar exe with target-triple naming and shell permissions [24][25]. A sidecar is one more unsigned executable (criterion 6).
- Remote content: capabilities can grant IPC to remote https origins ("remote.urls"), with warnings [37]. This enables a shell that loads the Vercel site (unverified as a pattern for this user).
- Memory on Windows is not lower than Electron in the only recent measured run (~312 vs ~279 MB) [78]; a 2022 thread found the same on Windows 10 and explains the shared-memory counting problem [44].
- v3 is in alpha with a CEF runtime crate [21]; v2 receives fixes (2.12.5, 2026-10-21) [20].
- Testing without --remote-debugging-port: WebdriverIO's embedded plugin hosts WebDriver inside the app, "no external driver is needed" [41]. WebView2's "attach" mode explicitly needs --remote-debugging-port [63]; avoid it.

### Wails (v2 / v3)
- v3.0.0 is stable since 2026-10-26 (after ~4 years of alpha/beta), v3.1.0 2026-11-01; mobile experimental; one security advisory "only partly fixed" [48][49].
- v3 adds tray, notifications with actions, single instance, custom URL protocols, file associations, and an updater with pluggable providers [49]. Updater signatures are optional (digest-only allowed); Ed25519 key is "the ONLY trust anchor" when used [51].
- Updates swap the exe in place (no installer; .msi unsupported) [51], so each update is a new unsigned exe on disk.
- v2.17.1 still released 2026-11-01 [48]; v2 docs returned HTTP 403, so v2 features are unverified.

### Neutralino.js
- Smallest build (~2 MB) but highest measured RAM of the web-view stacks (~502 MB) [78].
- Updater has no documented integrity check [57]; extensions must self-terminate [59]. Weak fit for unsigned distribution, where update integrity matters most.

### WebView2 host on .NET
- Windows-only UI; WebView2 Evergreen is part of Windows 11 [61]. Virtual host mapping gives an https origin for local files [62].
- Windows services via Worker Service, admin needed to install [65]. Velopack for updates; its page claims EV gives instant SmartScreen reputation [66], which contradicts Microsoft [86].
- Fixed Version runtime adds >250 MB [61].

### Flutter desktop
- Rewrite in Dart; FlutterFire Auth/Firestore on Windows are beta and "not intended for production" [68]. Excluded for this user.

### React Native for Windows + macOS
- RNW 0.85.0 (2026-10-20) [70]; New Architecture default for new apps since 0.80, not at feature parity [71]. Firebase on Windows/macOS runs the JS fallback; Firestore is the lite SDK without onSnapshot [73]. Excluded.

### Electrobun (extra)
- Bun main process, system webview or bundled CEF, bsdiff updates [74][75]. Measured (likely macOS, CEF bundled): 418 MB bundle, 208 MB idle [81]. Signing and update integrity not described [75]. Watch, do not adopt.
- Not added: Deno Desktop (Deno 2.9, 2026-06-25) is labelled "experimental" [77].

### Windows security (criterion 6, applies to every stack)
- SmartScreen: unsigned = "Windows protected your PC", user must choose "Run anyway"; enterprise policy can block it; unsigned reputation restarts at zero for every new version [86].
- Mark of the Web: code that downloads with WinINET/WinHTTP/System.NET or curl writes no MotW "by-design"; non-shell launches skip SmartScreen checks [88]. Inference (not stated by Microsoft): updates fetched by the app's own updater avoid the SmartScreen prompt; the first installer downloaded in a browser does not [88][89].
- Smart App Control blocks unknown unsigned code regardless of origin; there is no per-app allow, only Off [27][87]; it may supersede SmartScreen on Windows 11 [86].
- ASR "Block executable files from running unless they meet a prevalence, age, or trusted list criterion" (GUID 01443614-cd74-433a-b99e-2ecdc07bfc25): blocks .exe/.dll/.scr; needs cloud protection; events AsrUntrustedExecutableAudited/Blocked [82]. Admins cannot tune criteria; a new app version may be blocked until it builds reputation; Microsoft suggests exclusions or Audit mode for frequently updated apps [84]. It honours file/folder exclusions and file IoCs; user environment variables (such as %LOCALAPPDATA%) must not be used as wildcards in exclusions [83]. Neither doc says install location or MotW changes this rule (unverified either way).
- Related rules: "Use advanced protection against ransomware" also blocks files "that don't yet have a positive reputation" [82]; "Block untrusted and unsigned processes that run from USB" [82].
- Mitigations without signing: (1) per-user installs [15][26]; (2) in-app updates over HTTPS with update-level signatures (Tauri, electron-updater v27, Wails) [10][23][51]; (3) false-positive submission to Microsoft WDSI [85] and VirusTotal plus vendor reports [90]; (4) on a managed machine, only IT can add a per-rule exclusion or file IoC [83]; (5) release less often and keep the number of distinct executables small, since each new unsigned hash starts at zero [86].

## (c) Provisional ranking (this user)

1. **Tauri 2** - the route for new and future apps. Reuses the React + Vite code unchanged [26]; per-user NSIS without admin [26]; the only stack whose updater forces a free, non-Authenticode signature [23]; complete official plugin set (tray, autostart, deep link, single instance, notifications, fs) [30][33]; ~3 MB builds [78]; a credible macOS path later (ad-hoc "-" plus macOS CI) [28][39]; strong backing and cadence [20][45]. Costs: Rust + MSVC toolchain [29]; Node main-process code becomes Rust or a sidecar exe [25]; Firebase Auth needs initializeAuth plus a system-browser loopback flow [43][46][47]; no RAM advantage on Windows [78].
2. **Electron + electron-builder 26** - keep for the existing apps and for background work that needs Node and the Firebase JS SDK in-process [4][6]. Unsigned updates work on v26 [10]; v27 needs two explicit opt-ins and breaks ELECTRON_BUILDER_7ZIP_PATH [10][14]. No unsigned macOS auto-update [8].
3. **Wails v3** - fresh stable (2026-10-26) with tray, protocols, single instance and a built-in updater with optional Ed25519 [48][49][51]; the backend moves to Go. Rank may rise once v3 has a few months of stable releases.

Not recommended: Neutralino (no update integrity [57]); .NET WebView2 host (no macOS [61]); Flutter and React Native (UI rewrite, Firebase desktop gaps [68][73]); Electrobun (single-maintainer risk [74]).

Stack-independent advice for the always-on mini PC: run sync, reminders and scheduled jobs as a separate process decoupled from the desktop shell. Installing a Windows service needs admin [65]. Running plain JavaScript on an already-installed node.exe avoids a new .exe, because the ASR rule targets .exe/.dll/.scr [82]. Whether node.exe carries a trusted signature is unverified.

## (d) Open questions / unknowns

1. Are the dev machine and the mini PC managed, and is the ASR prevalence rule in Audit or Block mode there? Is Smart App Control on? These decide whether unsigned builds run at all [82][84][87].
2. Rust builds compile and run build-script executables on the build machine (Cargo behaviour; doc.rust-lang.org could not be fetched, so unverified). On a machine whose ASR audits go to IT, consider building Tauri on CI or on the mini PC.
3. Does the Tauri NSIS bundler use 7-Zip, or download NSIS/WiX toolchains at build time? Unverified.
4. electron-builder v27: can the installed 7-Zip 26.03 serve as toolsets.sevenZip (which expects bin/7za.exe)? Unverified [14].
5. Firebase in a built Tauri app: the initializeAuth() fix rests on two forum replies [43]. Needs a spike: initializeAuth without popupRedirectResolver [96] plus system-browser loopback [91] plus signInWithCredential [95].
6. Windows RAM: the only recent measurement [78] has no date, no exact versions for Windows and no definition of "idle"; shared-memory accounting skews totals [44]. A 2026-10-23 "Dawloom" Windows 11 study (Tauri 142 MB vs Electron 149 MB private memory; installers 1.05 MB vs 106.1 MB) appeared only in a search snippet; its host page returned 410. Unverified.
7. No measured idle-CPU benchmark was found for any stack.
8. Does Microsoft Edge WebDriver's "launch" mode add --remote-debugging-port internally? Unverified; the "attach" mode requires it [63].
9. Unsigned or ad-hoc macOS: does Tauri's updater replace an ad-hoc app without new Gatekeeper prompts? Unverified. Ad-hoc signatures "cannot pass through Gatekeeper" [99]; users approve via Privacy & Security > Open Anyway [98][100].
10. Is electron.exe from npm Authenticode-signed, and does electron-builder's resource editing invalidate it? Unverified.
11. Wails v2 feature set (docs returned 403); Tauri autostart page [36] and config reference [34] are older than 12 months.
12. Is a Tauri shell that loads the deployed Vercel site with remote IPC capabilities [37] acceptable security-wise, since it removes frontend rebuilds of the exe? Design decision for the user.

## (e) Sources

| # | URL | Title | Date |
|---|---|---|---|
| 1 | https://releases.electronjs.org/schedule | Electron release schedule | retrieved 2026-11-16 |
| 2 | https://api.github.com/repos/electron/electron/releases | electron/electron releases (v45.3.3) | 2026-11-14 |
| 3 | https://www.electronjs.org/docs/latest/tutorial/electron-timelines | Electron Releases (timelines) | retrieved 2026-11-16 |
| 4 | https://www.electronjs.org/docs/latest/api/app | app API | retrieved 2026-11-16 |
| 5 | https://www.electronjs.org/docs/latest/tutorial/launch-app-from-url-in-another-app | Deep Links | retrieved 2026-11-16 |
| 6 | https://www.electronjs.org/docs/latest/api/utility-process | utilityProcess | retrieved 2026-11-16 |
| 7 | https://www.electronjs.org/docs/latest/tutorial/notifications | Notifications | retrieved 2026-11-16 |
| 8 | https://www.electronjs.org/docs/latest/tutorial/code-signing | Code Signing | retrieved 2026-11-16 |
| 9 | https://www.electron.build/docs/features/auto-update | Auto Update (v27 next) | retrieved 2026-11-16 |
| 10 | https://www.electron.build/docs/migration/v27-build-changes | v27 build changes | retrieved 2026-11-16 |
| 11 | https://www.electron.build/docs/features/code-signing/code-signing-win | Windows code signing (v27) | retrieved 2026-11-16 |
| 12 | https://www.electron.build/docs/features/code-signing/code-signing-mac | macOS code signing (v27) | retrieved 2026-11-16 |
| 13 | https://www.electron.build/docs/features/security | Code Signing & Security (v27) | retrieved 2026-11-16 |
| 14 | https://www.electron.build/docs/toolsets | Toolsets (v27) | retrieved 2026-11-16 |
| 15 | https://www.electron.build/docs/nsis | NSIS (v27) | retrieved 2026-11-16 |
| 16 | https://www.electron.build/docs/features/multi-platform-build | Multi Platform Build (v27) | retrieved 2026-11-16 |
| 17 | https://api.github.com/repos/electron-userland/electron-builder/releases | electron-builder releases (26.18.1, updater 6.8.12, 27.0.0-alpha.14) | 2026-10-26 / 2026-10-29 |
| 18 | https://github.com/electron-userland/electron-builder | electron-builder repository | retrieved 2026-11-16 |
| 19 | https://github.com/electron/electron | electron repository | retrieved 2026-11-16 |
| 20 | https://api.github.com/repos/tauri-apps/tauri/releases/tags/tauri-v2.12.5 | tauri v2.12.5 release | 2026-10-21 |
| 21 | https://github.com/tauri-apps/tauri/releases | Tauri releases (v3.0.0-alpha.6, tauri-runtime-cef) | 2026-11-06 |
| 22 | https://v2.tauri.app/release/ | Tauri release index | retrieved 2026-11-16 |
| 23 | https://v2.tauri.app/plugin/updater/ | Updater plugin | 2025-11-28 |
| 24 | https://v2.tauri.app/develop/sidecar/ | Embedding External Binaries | 2026-06-15 |
| 25 | https://v2.tauri.app/learn/sidecar-nodejs/ | Node.js as a sidecar | 2026-09-21 |
| 26 | https://v2.tauri.app/distribute/windows-installer/ | Windows Installer | 2026-11-05 |
| 27 | https://v2.tauri.app/distribute/sign/windows/ | Windows Code Signing | 2026-10-27 |
| 28 | https://v2.tauri.app/distribute/sign/macos/ | macOS Code Signing | 2026-05-17 |
| 29 | https://v2.tauri.app/start/prerequisites/ | Prerequisites | 2026-08-20 |
| 30 | https://v2.tauri.app/plugin/ | Features & Recipes (plugins) | 2026-11-05 |
| 31 | https://v2.tauri.app/plugin/deep-linking/ | Deep Linking | 2026-06-15 |
| 32 | https://v2.tauri.app/plugin/notification/ | Notifications | 2026-06-15 |
| 33 | https://v2.tauri.app/learn/system-tray/ | System Tray | 2026-04-20 |
| 34 | https://v2.tauri.app/reference/config/ | Configuration reference (useHttpsScheme) | 2023-07-23 OLD |
| 35 | https://v2.tauri.app/plugin/single-instance/ | Single Instance | 2026-08-28 |
| 36 | https://v2.tauri.app/plugin/autostart/ | Autostart | 2025-02-22 OLD |
| 37 | https://v2.tauri.app/security/capabilities/ | Capabilities | 2026-11-05 |
| 38 | https://v2.tauri.app/develop/calling-rust/ | Calling Rust from the Frontend | 2026-06-08 |
| 39 | https://v2.tauri.app/distribute/pipelines/github/ | GitHub (pipelines) | 2026-06-29 |
| 40 | https://v1.tauri.app/v1/guides/building/cross-platform | Cross-Platform Compilation (v1) | 2024-07-20 OLD |
| 41 | https://v2.tauri.app/develop/tests/webdriver/ | WebDriver | 2026-06-29 |
| 42 | https://docs.rs/tauri/latest/tauri/struct.ExitRequestApi.html | ExitRequestApi (tauri 2.12.5) | retrieved 2026-11-16 |
| 43 | https://github.com/tauri-apps/tauri/discussions/4805 | Firebase auth/unauthorized-domain in built app | 2022-07-31 to 2025-12-12 OLD (main replies 2022-2024) |
| 44 | https://github.com/tauri-apps/tauri/issues/5889 | Memory benchmark might be incorrect | 2022-12-21, closed 2024-05-17 OLD |
| 45 | https://github.com/tauri-apps/tauri | tauri repository | retrieved 2026-11-16 |
| 46 | https://docs.rs/crate/tauri-plugin-google-auth/0.5.0 | tauri-plugin-google-auth 0.5.0 | 2026-01-18 |
| 47 | https://github.com/FabianLars/tauri-plugin-oauth | tauri-plugin-oauth (v2 branch) | retrieved 2026-11-16 |
| 48 | https://api.github.com/repos/wailsapp/wails/releases | Wails releases (v3.0.0, v3.1.0, v2.17.1) | 2026-10-26 / 2026-11-01 |
| 49 | https://newreleases.io/project/github/wailsapp/wails/release/v3.0.0 | Wails v3.0.0 release notes | retrieved 2026-11-16 (release 2026-10-26 [48]) |
| 50 | https://docs-preview.wails.io/changelog/ | Wails v3 changelog | retrieved 2026-11-16 |
| 51 | https://docs-preview.wails.io/guides/updater/ | Wails v3 updater guide | retrieved 2026-11-16 |
| 52 | https://docs-preview.wails.io/features/menus/systray/ | Wails v3 System Tray | retrieved 2026-11-16 |
| 53 | https://docs-preview.wails.io/features/notifications/overview/ | Wails v3 Notifications | retrieved 2026-11-16 |
| 54 | https://docs-preview.wails.io/guides/build/signing/ | Wails v3 Signing | retrieved 2026-11-16 |
| 55 | https://github.com/wailsapp/wails | wails repository | retrieved 2026-11-16 |
| 56 | https://api.github.com/repos/neutralinojs/neutralinojs/releases | Neutralino releases (v6.10.0) | 2026-10-06 |
| 57 | https://neutralino.js.org/docs/api/updater/ | Neutralino.updater | retrieved 2026-11-16 |
| 58 | https://neutralino.js.org/docs/api/os/ | Neutralino.os | retrieved 2026-11-16 |
| 59 | https://neutralino.js.org/docs/how-to/extensions-overview/ | Extensions overview | retrieved 2026-11-16 |
| 60 | https://github.com/neutralinojs/neutralinojs | neutralinojs repository | retrieved 2026-11-16 |
| 61 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution | Distribute your app and the WebView2 Runtime | ms.date 2024-06-27, updated 2026-10-02 |
| 62 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/working-with-local-content | Using local content in WebView2 apps | ms.date 2025-02-21, updated 2026-09-02 |
| 63 | https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webdriver | Automate and test WebView2 apps with Microsoft Edge WebDriver | ms.date 2022-04-27 OLD, updated 2026-09-11 |
| 64 | https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core | .NET support policy | 2026-11-10 |
| 65 | https://learn.microsoft.com/en-us/dotnet/core/extensions/windows-service | Create Windows Service using BackgroundService | ms.date 2025-10-22, updated 2026-05-26 |
| 66 | https://docs.velopack.io/packaging/signing | Velopack Code Signing | retrieved 2026-11-16 |
| 67 | https://storage.googleapis.com/flutter_infra_release/releases/releases_windows.json | Flutter Windows releases (3.50.0) | 2026-11-11 |
| 68 | https://firebase.google.com/docs/flutter/setup | Add Firebase to your Flutter app | retrieved 2026-11-16 |
| 69 | https://microsoft.github.io/react-native-windows/ | React Native for Windows | retrieved 2026-11-16 |
| 70 | https://api.github.com/repos/microsoft/react-native-windows/releases | react-native-windows releases (0.85.0) | 2026-10-20 |
| 71 | https://microsoft.github.io/react-native-windows/docs/new-architecture | RNW New Architecture | retrieved 2026-11-16 |
| 72 | https://api.github.com/repos/microsoft/react-native-macos/releases | react-native-macos releases (0.83.0) | 2026-09-30 |
| 73 | https://rnfirebase.io/platforms | React Native Firebase: Platforms | retrieved 2026-11-16 |
| 74 | https://github.com/blackboardsh/electrobun | electrobun repository | retrieved 2026-11-16 |
| 75 | https://electrobun.dev/blog/electrobun-v1/ | Electrobun v1 | 2026-02-06 |
| 76 | https://docs.electrobun.dev/electrobun/guides/changelog/v2-x/ | Electrobun v2.x changelog | retrieved 2026-11-16 |
| 77 | https://deno.com/blog/v2.9 | Deno 2.9 | 2026-06-25 |
| 78 | https://github.com/Elanis/web-to-desktop-framework-comparison | Web to Desktop framework comparison (CI benchmark) | retrieved 2026-11-16; no measurement date |
| 79 | https://raw.githubusercontent.com/Elanis/web-to-desktop-framework-comparison/main/runner/benchmarks.json | benchmarks.json (versions) | retrieved 2026-11-16 |
| 80 | https://dev.to/gethopp/tauri-vs-electron-performance-bundle-size-and-the-real-trade-offs-1el4 | Tauri vs. Electron (Hopp, macOS, N=1) | 2025-07-07 OLD |
| 81 | https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/ | Tauri vs Electron vs Deno Desktop vs Electrobun | updated 2026-07-20 |
| 82 | https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction-rules-reference | ASR rules reference | ms.date 2026-09-09 |
| 83 | https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction-rules-overview | ASR rules overview | ms.date 2026-08-04 |
| 84 | https://learn.microsoft.com/en-us/defender-endpoint/attack-surface-reduction-faq | ASR FAQ | ms.date 2026-05-04 |
| 85 | https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/ | Microsoft Defender SmartScreen overview | ms.date 2026-04-23 |
| 86 | https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation | SmartScreen reputation for Windows app developers | ms.date 2026-05-04 |
| 87 | https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/overview | Smart App Control | ms.date 2026-09-30 |
| 88 | https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web/ | Downloads and the Mark-of-the-Web (E. Lawrence) | 2016-04-04, updated 2026-09-01 |
| 89 | https://textslashplain.com/2024/11/15/best-practices-for-smartscreen-apprep/ | Best Practices for SmartScreen AppRep | 2024-11-15, revised 2026-09-24 |
| 90 | https://nsis.sourceforge.io/NSIS_False_Positives | NSIS False Positives | 2023-07-31 OLD |
| 91 | https://developers.google.com/identity/protocols/oauth2/native-app | OAuth 2.0 for iOS & Desktop Apps | retrieved 2026-11-16 |
| 92 | https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html | Upcoming security changes ... embedded webviews | 2021-06-29 OLD |
| 93 | https://www.todesktop.com/docs/application/google-oauth-screen | ToDesktop: Google OAuth Screen | retrieved 2026-11-16 (no date) |
| 94 | https://firebase.google.com/docs/auth/web/redirect-best-practices | Best practices for signInWithRedirect | retrieved 2026-11-16 |
| 95 | https://firebase.google.com/docs/auth/web/google-signin | Authenticate Using Google with JavaScript | retrieved 2026-11-16 |
| 96 | https://firebase.google.com/docs/auth/web/custom-dependencies | Customize your Auth dependencies | retrieved 2026-11-16 |
| 97 | https://firebase.google.com/support/guides/environments_js-sdk | Supported environments for the Firebase JS SDK | retrieved 2026-11-16 |
| 98 | https://developer.apple.com/news/?id=saqachfa | Updates to runtime protection in macOS Sequoia | 2024-08-06 OLD |
| 99 | https://developer.apple.com/documentation/macos-release-notes/macos-big-sur-11_0_1-universal-apps-release-notes | macOS Big Sur 11.0.1 Universal Apps Release Notes | 2020 OLD (page undated) |
| 100 | https://support.apple.com/en-us/102445 | Safely open apps on your Mac | 2026-05-27 |
| 101 | https://docs.github.com/en/actions/reference/runners/github-hosted-runners | GitHub-hosted runners reference | retrieved 2026-11-16 |
| 102 | https://docs.github.com/en/billing/reference/actions-runner-pricing | Actions runner pricing | retrieved 2026-11-16 |

Notes on sources: [94] backs the Firebase statement that popup sign-in is an option when redirect fails and that the provider-SDK + signInWithCredential route works [94]; [13] confirms Windows NSIS updates are Authenticode-verified by default in v27 and fail closed without publisherName [13]; [11] states verifyUpdateCodeSignature:false means updates install "without verifying their signature" [11]; [22] lists tauri 2.12.3 on 2026-10-10 [22]; [69] lists RNW docs at 0.85 and Windows 10+ [69]. GitHub-runner labels: arm64 macos-latest / macos-15 / macos-26 (3-core M1), Intel macos-15-intel / macos-26-intel; public repos free; macOS $0.062/min [101][102].
