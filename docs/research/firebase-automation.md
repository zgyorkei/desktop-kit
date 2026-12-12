# Firebase and Google Cloud automation for the personal apps

## Summary

**The trigger.** SmakMal could not load the day's intake or log a coffee because the repo's `firestore.rules` were ahead of the live rules in Firebase. Nothing publishes rules, so the rules were pasted into the console by hand. The same is true for every app in the inventory below: the repositories hold rules and index files, and no tool, no CI job and no desktop-kit code ever publishes them or checks that the live copy matches.

**What the inventory found.**

- 5 Google Cloud projects hold the 6 Firestore databases of the personal apps. Three project ids were read from the repositories, one (`weddig-baby`) is read in a doc of the wedding repo (`docs/baby-guests-import.md`) but the live value in the app's environment was not opened, so it stays an inference, and one sits in a git-ignored `.env` that I did not open (rawe_ceek).
- 3 of the 6 databases are in two AI Studio generated projects (`gen-lang-client-0703223976` holds two databases, `gen-lang-client-0093247413` holds one). All three are named databases whose ids are `ai-studio-<uuid>`. A fourth database, BrickBudget's `(default)`, sits in an auto-named `project-4487989f-6cd2-44af-a40`. The wedding data is documented to sit in `weddig-baby`, a typo of a baby-named project.
- 6 repositories have a `firestore.rules` file that no tool publishes. 2 have a `firestore.indexes.json`. SmakMal and wedding have a `firebase.json`; the wedding `firestore.rules` and `firebase.json` are on its `origin/main` (merged 2026-12-05), and wedding's `firebase.json` holds only a rules entry and emulator ports. Only Brick Tracker has CI, and it does not deploy.
- Services used (Part 1, "Services used by each app"): all 6 apps use Firestore and Google sign-in through Firebase Auth (wedding adds an e-mail link, in its baby section only). None uses Firebase Hosting, Cloud Storage for Firebase or Cloud Functions: the storage bucket is a config key and nothing more, and there is no `storage.rules`, `functions/` folder or `.firebaserc`. Five apps are on Vercel; acn-ultra-balaton's host is unclear. Other Google APIs in use: Gemini, Drive, Sheets, Slides.
- Project ids and database ids cannot be renamed, so "cleanup" means a naming layer on top (display names, labels, one manifest) plus a few optional moves.

**Recommendation: option D, a mix.** Build the standing automation as option B: a desktop-kit command plus a local service job that publishes every app's rules and indexes from one manifest, and checks the live rules against the repo once a day with a tray warning when they differ. Use the Firebase CLI or a small runbook for the rare one-off setup (a new project or database), and keep Terraform in reserve. Per-repo CI (option A) is rejected for most apps: there is no CI today, and Workload Identity Federation with `firebase-tools` has a recent regression history. Cost is $0 a month.

**Cleanup in one line.** Do the free, safe things first (display names, labels, a manifest, delete protection, backups, the drift check). Move a database only where value beats risk: probably SmakMal, only if the AI Studio agent keeps overwriting its rules; skip the others.

**What I did not do.** Nothing live: no login, no API call, no deploy, nothing created or changed. Everything below comes from the repositories (read only) and from public documentation. Where a live read would settle a question, it is a step for you in the section "Steps for you".

**Correction of 2026-12-12 (DK.FIREBASE-AUTO.RESEARCH.FIX1).** The first version read the wedding repo from a stale local clone and called its rules and `firebase.json` unmerged; they are on `origin/main`. Part 1 now also states which services each app uses, Part 2 now covers `firebase deploy --only storage`, `--only hosting` and the `--non-interactive` flag, and two lines about blok.ai and shop-teacher keys were brought up to date (both now read keys from environment variables on `origin/main`). Everything is still read only: the repositories were read through their local `origin/main` refs with no fetch, and the documentation pages on 2026-12-12.

**Page contents.** Part 1 inventory, Part 2 what can be automated, Part 3 sign-in routes, Part 4 options and the recommendation, Part 5 cleanup plan, then follow-up items, steps for you, open doubts, incidental findings and sources.

## Part 1. Inventory from the repositories

Only names appear here: project ids, database ids and environment variable names. No key, token, web `apiKey`, `appId` or `messagingSenderId` was copied. Confidence: "read" means the value is in a repository file I read; "documented" means a desktop-kit doc or fixture names it; "inferred" means I deduced it; "not opened" means it is in a git-ignored file I deliberately did not open.

Each repository was read through its local `origin/main` ref (no fetch), never through a working tree, at these commits: smakmal `28168af`, lego-tracker `29ca494`, budget-tracker `f7d2ead`, wedding `23c10e4` (pushed 2026-12-05), rawe_ceek `d686597`, acn-ultra-balaton `e1fcc08`, blok.ai `5cf1f6d`, shop-teacher `d2509ce`, cv_lego `2c43308`, desktop-kit `9d6ef19`, and pwa-kit `origin/master` `42f7868`. The wedding tip had moved on to `6074abc` (2026-12-12) when this was corrected; where a later commit adds something that matters, the text says so.

### Project to app to database

- `gen-lang-client-0703223976` (AI Studio generated, shared by two apps; read)
  - named database `ai-studio-3518b938-0ba5-4035-9460-cd91511ca6ed`: SmakMal
  - named database `ai-studio-8873ad8d-7ac5-410a-ad64-d4545d929671`: acn-ultra-balaton
- `gen-lang-client-0093247413` (AI Studio generated; documented in `docs/sync-plan.md:38` and a test fixture)
  - named database `ai-studio-1194a9a5-a224-4199-91a2-12532db60a46`: lego-tracker (Brick Tracker)
- `project-4487989f-6cd2-44af-a40` (auto-named, likely scaffolded in AI Studio as "FinanceTracker"; read)
  - `(default)`: budget-tracker (BrickBudget)
- `weddig-baby` (read in `docs/baby-guests-import.md` of the wedding repo, which names it as the console project and passes `--project weddig-baby`; it appears in no code file, `firebase.json` or `.firebaserc`. Inferred: that it is also the live `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, whose value is in Vercel env or `.env.local` and was not opened)
  - `(default)`: wedding (and its wedding-more worktree); the default database is inferred, because `getFirestore(app())` in `src/utils/firebaseClient.ts` names no database id
- one project whose id is in rawe_ceek's git-ignored `.env` (not opened)
  - `(default)` or a named database: rawe_ceek (`VITE_FIREBASE_DATABASE_ID` and `RAWE_CEEK_FIRESTORE_DATABASE` are optional)

### Per app

| App (repo) | Project id | Database | Rules, indexes, firebase.json | Env var names | Hosting, CI |
| --- | --- | --- | --- | --- | --- |
| SmakMal (`smakmal`) | `gen-lang-client-0703223976` | named `ai-studio-3518b938-...` | `firestore.rules` (2026-12-05), `firestore.indexes.json` (2026-11-24), `firebase.json`; nothing deploys them. No `.firebaserc`. `firebase-applet-config.json` is tracked (web config, values not copied here). | `FIREBASE_SERVICE_ACCOUNT` (inline JSON), `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID`, `GEMINI_API_KEY`, `VAPID_*`, `CRON_SECRET` | Vercel, no CI. Google sign-in only. Server uses Firestore REST with a service account JWT. |
| acn-ultra-balaton | `gen-lang-client-0703223976` (shared with SmakMal) | named `ai-studio-8873ad8d-...` | `firestore.rules` (2026-04-25), never deployed. No indexes file, no `firebase.json`. | Gemini key inlined by Vite `define` | Hosting unclear (AI Studio, Cloud Run or Vercel), no CI |
| Brick Tracker (`lego-tracker`) | `gen-lang-client-0093247413` | named `ai-studio-1194a9a5-...` | `firestore.rules` and `firestore.indexes.json` (both 2026-12-01). Deliberately NO `firebase.json` (`CLAUDE.md:594-599`). | `VITE_FIREBASE_*`, `BRICK_TRACKER_FIRESTORE_KEY_FILE` (path), `BRICK_TRACKER_FIRESTORE_DATABASE` | Vercel. CI runs typecheck, lint, test, build; no deploy. `firebase-applet-config.json` is git-ignored. |
| BrickBudget (`budget-tracker`) | `project-4487989f-6cd2-44af-a40` | `(default)` | `firestore.rules` (2026-11-30). No indexes file, no `firebase.json`. Config file tracked. | `FIREBASE_SERVICE_ACCOUNT` (inline), `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID` | Vercel, no CI. AI Studio leftovers remain (`GEMINI_API_KEY`, `APP_URL`, `@google/genai`). |
| wedding (and wedding-more) | `weddig-baby` (read in `docs/baby-guests-import.md`; the live value is inferred) | `(default)` (inferred) | `firestore.rules` (254 lines, last commit 2026-12-02) and `firebase.json` (last commit 2026-11-26) are on `origin/main`, pushed 2026-12-05 (`item/BABY.CVE.NEXT15`, tip `aec8acb`, is an ancestor). `firebase.json` has a single-object `firestore` entry with `rules` only (no database id, no `indexes` key) and emulator ports (auth 9099, firestore 8080). No `firestore.indexes.json`, and none is needed: the one ordered query (`src/utils/babyExtrasDb.ts:77`, `orderBy` plus `limit`) uses an automatic single-field index. No `.firebaserc`. Nothing publishes the rules. Emulator ids are `demo-wedding*`. | `NEXT_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_APP_ID`, `_STORAGE_BUCKET`, `_MESSAGING_SENDER_ID` (web config, read by `src/utils/firebaseClient.ts`); on the later tip `6074abc` also `FIREBASE_SERVICE_ACCOUNT_JSON` (inline JSON) and `FIREBASE_PROJECT_ID`; `GOOGLE_APPLICATION_CREDENTIALS` (key file path, used by the import script only) | Vercel, no CI, no `vercel.json`. README is the stock NextAuth example. |
| rawe_ceek | not opened | optional named, else `(default)` | `firestore.rules` (2026-11-27) with `OWNER_UID_PLACEHOLDER`, so the published copy differs from the repo by design | `RAWE_CEEK_FIREBASE_KEY_FILE` (path), `VITE_FIREBASE_DATABASE_ID`, `RAWE_CEEK_FIRESTORE_DATABASE`; service account `rawe-ceek-writer` with `roles/datastore.user` | Vercel, no CI |

### Services used by each app

Which Firebase and Google Cloud services each app uses, read from the files named in each cell. "None found" means I looked for it in the named place and it is not there; no app has a `storage.rules`, a `functions/` folder or a `.firebaserc`, and neither `firebase.json` (SmakMal's, wedding's) has a `hosting` or `storage` key. Names only: no key, web `apiKey`, `appId` or `messagingSenderId` was copied.

| App (commit) | Firestore | Auth and providers | Hosting | Storage | Functions | Other Google APIs |
| --- | --- | --- | --- | --- | --- | --- |
| SmakMal (`28168af`) | Yes, named database `ai-studio-3518b938-...`; web SDK, and server REST in `lib/reminders/firestore.ts` | Firebase Auth, Google only (`src/AuthContext.tsx`); the server checks ID tokens against the securetoken keys (`lib/auth.ts`) | Vercel (`vercel.json`: function `api/index.ts`, a cron every 15 minutes to `/api/reminders/run`). Firebase Hosting: none found | None found: `storageBucket` is a key in `firebase-applet-config.json` only and no code imports `firebase/storage` | None found (no `functions/`; Vercel functions instead) | Gemini through `@google/genai` (`lib/server-api.ts`); the OAuth token endpoint with scope `datastore`; Web Push with VAPID through `web-push` (not the FCM API) |
| acn-ultra-balaton (`e1fcc08`) | Yes, named database `ai-studio-8873ad8d-...` (`src/lib/firebase.ts:7`, `server.ts:21`) | Firebase Auth, Google (`TaxiApp.tsx:188`) | Unclear: `TaxiApp.tsx:396` links an `acn-ultra-balaton.vercel.app` address, `.env.example` mentions a Cloud Run injected URL, `api/*.js` look like Vercel functions; no `vercel.json`. Firebase Hosting: none found | None found: `storageBucket` is a key in `firebase-applet-config.json` only | None found (`api/race-data.js` and `api/weather.js` are the app's own HTTP handlers) | Gemini through `@google/genai`, key inlined by Vite `define` (`vite.config.ts:11`) |
| Brick Tracker (`29ca494`) | Yes, named database `ai-studio-1194a9a5-...`; client SDK, and server REST with a key file | Firebase Auth, Google (`GoogleAuthProvider`) | Vercel (`vercel.json`). Firebase Hosting: none found | None found: the bucket name appears only in `firebase-applet-config.example.json` and tests | None found | Google Drive v3 with the `drive.appdata` scope (`lib/drive/client.ts`, `lib/sessionProtocol.ts`); Gemini (`lib/server-api.ts:8`); the OAuth token endpoint for the Firestore key file |
| BrickBudget (`f7d2ead`) | Yes, `(default)` | Firebase Auth, Google | Vercel (`vercel.json`). Firebase Hosting: none found | None found: `storageBucket` is a key in the tracked `firebase-applet-config.json` only | None found | Drive v3 (`drive.file`), Sheets v4, Slides v1 (`src/services/googleWorkspace.ts`, `guideUpload.ts`, `sheetSync.ts`, `webDrive.ts`); Gemini (`@google/genai`); `fcm.googleapis.com` appears only as a web-push endpoint in tests |
| wedding (`23c10e4`) | Yes, `(default)` (inferred), through the web SDK (`getFirestore(app())`); `firebase-admin` only in `scripts/guests-import.mjs` | Firebase Auth e-mail link (`sendSignInLinkToEmail`, `signInWithEmailLink`) and a Google popup, both in the baby section only (`BabyAuthProvider.tsx:186,208,223`). The main site uses NextAuth with Auth0, not Firebase | Vercel, no `vercel.json`. Firebase Hosting: none found | Not used. `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` is a web-config key only: `src/utils/firebaseClient.ts` imports `firebase/app`, `firebase/auth` and `firebase/firestore`, and no `firebase/storage` import exists | None found (the later tip `6074abc` signs custom tokens on the server with `FIREBASE_SERVICE_ACCOUNT_JSON`, still no `functions/`) | None found beyond Google Maps iframe embeds. Not Google: Upstash Redis and, on the later tip, SMTP for e-mail codes |
| rawe_ceek (`d686597`) | Yes, `(default)` unless `RAWE_CEEK_FIRESTORE_DATABASE` or `VITE_FIREBASE_DATABASE_ID` names one; client SDK, and a service REST sync (`service/sync/firestore.mjs`) | Firebase Auth, Google popup (`src/lib/firebase.ts:45`) | Vercel (`vercel.json`). Firebase Hosting: none found | None found: `.env.example` has no storage variable | None found | Gemini REST, optional (`RAWE_CEEK_GEMINI_API_KEY`, `service/sync/ai.mjs`) |

### Repositories with no Firestore database

| Repo | What it has | Services used |
| --- | --- | --- |
| pwa-kit (`origin/master` `42f7868`) | REST push-subscription store library. Reads `FIREBASE_SERVICE_ACCOUNT` (inline), `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID`. Version drift: 0.6.0 in the checkout, 0.7.0 vendored by SmakMal. | Firestore through REST with the OAuth token endpoint and scope `datastore` (`src/push/server/firestore.ts`, `src/session/server/index.ts`). Auth sign-in, Hosting, Storage, Functions: none found |
| blok.ai (`5cf1f6d`) | Electron app. The Gemini key comes from `GEMINI_API_KEY` and the Google Maps key from `GOOGLE_MAPS_API_KEY`; since commit `4d5a7ef` (2026-12-06, on `origin/main`) no OS credential store is used (header of `electron/settings.cjs`). Azure Pipelines builds only. AI Studio leftovers. | Drive (`www.googleapis.com`), Maps and Street View (`maps.googleapis.com`, `tile.googleapis.com`), Gemini (`@google/genai`). No Firebase SDK: Firestore, Auth, Hosting, Storage, Functions none found |
| shop-teacher (`d2509ce`) | Gemini REST only. The key comes from `GEMINI_API_KEY` only: `item/SHOP-TEACHER.ENV-KEY` (2.0.0) was merged to `origin/main` on 2026-12-05 and the OS keyring (`@napi-rs/keyring`) is gone. | Gemini REST (`generativelanguage.googleapis.com`) only. No Firebase, no `vercel.json` |
| cv_lego (`2c43308`) | Gemini through `@google/genai`. Main inlines the key into the client bundle (`vite.config.ts:11`); the fix is unmerged on `fix/gemini-server` (a14b6d7). Vercel. | Gemini; Vercel (`vercel.json`); Google Fonts. No Firebase: none found |
| portfolio | Not a git repo, no Firebase. | None found (no repository to read) |
| desktop-kit (`9d6ef19`) | The tool itself. Lease store and backup over Firestore REST (see below). | Firestore through REST with a service account JWT, scope `datastore`. Auth, Hosting, Storage, Functions: none found |

### What desktop-kit does with Firebase today

All facts verified at HEAD `2550f62`.

- The lease store talks to Firestore REST with a service account JWT, role `roles/datastore.user`, scope `datastore` (`lease-firestore.ts`; TTL 180 s, renew 60 s at `:21-27`). `lease app add <app> [<key.json>] [--project <id>] [--database <id>]` (`cli.ts:52`, `leaseAppCommand` at `:438-500`) copies the key to `<home>/lease/keys/<app>.json` with mode 0o600, and `assertKeyFileOutsideRepository` (`firestore-rest.ts:55-59`) refuses a key inside a repo. There is no `lease list` verb.
- The per-machine manifest is `service.json` `lease.firestore.apps` (`profile.ts:41`), mapping an app to `{projectId, keyFile, databaseId?}`. There is no repo-level manifest that maps an app to its rules file.
- `startServiceBackup` (`backup.ts:150-273`) writes document data only: no rules, no indexes. It cannot reach the tray.
- No kit code calls firebaserules, firebase-tools or any deploy API. Rules are published by hand, as `README.md:518-557` (step at `:557`), `template/README.md:62` and `docs/sync-plan.md:157` all say. `template/firestore.rules` differs from the README template.
- The service framework already has what a publisher needs: `defineService({name, app, kind: 'leased' | 'local', start(ctx)})` (`define.ts:106-118`), `ctx.every` (`host.ts:297-341`), `ctx.daily` (`host.ts:342-390`) and `ctx.tray.notify(title, text)` (`tray.ts:502`: Windows only, 6 s balloon, 255-character body). No kit code calls `notify` today, and a job that throws is only logged.

### Flags

- **Shared:** `gen-lang-client-0703223976` holds two apps, so they share one Firebase Auth user pool, one set of authorized domains and one OAuth client.
- **Generated:** two `gen-lang-client-*` projects and `project-4487989f-6cd2-44af-a40`. AI Studio's agent can overwrite console rule edits on later iterations, and deleting an AI Studio app does not delete its project or database.
- **Odd:** `weddig-baby` is a typo and a baby-named project holding the wedding guest list. rawe_ceek's project is unknown to this inventory.
- **Undeployed rules:** SmakMal, acn-ultra-balaton, Brick Tracker, BrickBudget, rawe_ceek and wedding (its `firestore.rules` and `firebase.json` are on `origin/main` since 2026-12-05, but nothing deploys them). Index files exist for SmakMal and Brick Tracker only; wedding needs none.
- **No Storage rules, Hosting or Functions anywhere:** no app has a `storage.rules`, a `functions/` folder or a `.firebaserc`, and none uses Firebase Hosting (five are on Vercel). The storage and hosting rows in Part 2 therefore matter only for a project set up later.
- **Security finding in an undeployed file:** acn-ultra-balaton's `raceData` rule is world-writable (`firestore.rules:54-64`) and has a possible `&&`/`||` precedence issue at `:111-123`. Details in the appendix.

## Part 2. What can be automated and how

Roles marked "inferred" are my reading of the permission lists, not a documented recipe; the section "Steps for you" says how to confirm them. Versions are those found on 2026-12-08: Firebase CLI 15.38.1 (2026-12-03), Terraform google provider 8.12.0 (2026-11-17).

### Publishing rules and indexes, and checking for drift

| Task | How | Narrowest role | Sources |
| --- | --- | --- | --- |
| Publish Firestore rules (default or named database) | CLI: `firebase deploy --only firestore:rules`, or `firestore:<db>:rules`. Since 15.38.0 (2026-12-02) the `:rules` and `:indexes` forms deploy only the named resource. REST: POST a ruleset, then POST or PATCH the release (a patch honours only `rulesetName`). | `roles/firebaserules.admin` (documented as the publish role) | [Manage and deploy rules](https://firebase.google.com/docs/rules/manage-deploy), [Rules REST](https://firebase.google.com/docs/reference/rules/rest), [CLI release notes](https://firebase.google.com/support/release-notes/cli) |
| Dry run | `firebase deploy --dry-run` (noted in 15.37.0) | same as deploy | [CLI release notes](https://firebase.google.com/support/release-notes/cli) |
| Several databases from one `firebase.json` | `firestore` is an array of `{database, rules, indexes}`; `--project`, `--config`, `--force` are available | same | [Manage and deploy rules](https://firebase.google.com/docs/rules/manage-deploy), [CLI README](https://github.com/firebase/firebase-tools/blob/master/README.md) |
| Publish indexes | CLI `firestore:<db>:indexes`, or Firestore Admin API `collectionGroups/*/indexes` | `roles/datastore.indexAdmin` (permissions `datastore.schemas.*`; inferred as the narrowest) | [Firestore IAM](https://docs.cloud.google.com/firestore/native/docs/security/iam), [Firestore REST](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases), [index file reference](https://firebase.google.com/docs/reference/firestore/indexes) |
| Read live rules (drift check) | REST only: GET the release (`projects/{p}/releases/cloud.firestore` for `(default)`, `cloud.firestore/<db>` for a named database), then GET the `rulesetName` it points to for the source, then compare normalised content. `rulesets.list` has no source and `fingerprint` is not a content hash to rely on. The CLI has no command that reads live rules. | `roles/firebaserules.viewer`, scope `firebase.readonly` | [Rules REST](https://firebase.google.com/docs/reference/rules/rest), [roles for Firebase Rules](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaserules) |
| Roll back rules | Rulesets are immutable and a release points to one, so re-point the release to the previous ruleset name | `roles/firebaserules.admin` | [Rules REST](https://firebase.google.com/docs/reference/rules/rest) |
| Publish Cloud Storage rules | CLI: `firebase deploy --only storage` (the manage-deploy page shows it with the comment "Deploy your .rules file"). It reads the `storage` key of `firebase.json`, shown as a single object `{"rules": "storage.rules"}`; a multi-bucket array form is not documented (the array form on the CLI page is for Firestore). The rules in the project directory overwrite whatever is live. `firebase deploy --only hosting,storage` is the CLI page's own combined example. The Rules REST page says it covers Cloud Storage, but it does not state how a Storage release is named. No app has a `storage.rules` file or uses Storage today (pages read 2026-12-12). | `roles/firebaserules.admin` (inferred: no page names a role for Storage rules, and the IAM page lists only `firebaserules.*` permissions) | [Manage and deploy rules](https://firebase.google.com/docs/rules/manage-deploy), [CLI reference](https://firebase.google.com/docs/cli), [Storage Security Rules, get started](https://firebase.google.com/docs/storage/security/get-started), [Rules REST](https://firebase.google.com/docs/reference/rules/rest), [roles for Firebase Rules](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaserules) |
| Deploy Firebase Hosting | CLI: `firebase deploy --only hosting` deploys to the live channel of every Hosting site in `firebase.json`; `firebase deploy --only hosting:<target>` deploys one site, after `firebase target:apply hosting <target> <site-id>` (targets are stored in `.firebaserc`). The `hosting` key needs only `public`; with several sites it is an array of objects, each with a `target`. None of the six apps uses Firebase Hosting (they are on Vercel), so this row matters only for a new Firebase Hosting site (pages read 2026-12-12). | `roles/firebasehosting.admin` (inferred: the IAM page lists the permissions but no sentence about deploying) | [Hosting quickstart](https://firebase.google.com/docs/hosting/quickstart), [Hosting configuration](https://firebase.google.com/docs/hosting/full-config), [multiple sites](https://firebase.google.com/docs/hosting/multisites), [CLI reference](https://firebase.google.com/docs/cli), [roles for Firebase Hosting](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasehosting) |
| Unattended runs: `--non-interactive`, `--force`, `--project` | The CLI reference page does not list `--non-interactive` (its global flags are `--help` and `--debug`), and the CLI README is silent too. The behaviour is visible in the source: `src/command.ts` treats a missing terminal on stdin, and `--json`, as non-interactive, and `--interactive` overrides that; `src/prompt.ts` makes a question that has no default fail with "cannot be answered in non-interactive mode" unless `--force` (`-f`, "automatically accept all interactive prompts") is set. The CLI page says `-f` or `--force` is required to skip confirmation prompts in non-interactive mode. `--project <id>` (`-P`) overrides the active project for any command, and `--config <path>` names another `firebase.json`. For a publisher job: pass `--project` and `--non-interactive` on every call and `--force` wherever a prompt could appear. The place where `--non-interactive` itself is declared was not found in the source files I read, so confirm it with `firebase deploy --help` on the installed CLI before relying on it. | n/a | [CLI reference](https://firebase.google.com/docs/cli), [firebase-tools README](https://github.com/firebase/firebase-tools/blob/master/README.md), [command.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/command.ts), [prompt.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/prompt.ts) |

Limits and traps that matter for a publisher:

- 256 KiB per ruleset source, and a limit of 2500 rulesets per project (stated on the manage-deploy page); propagation takes minutes.
- The service agent `service-<PROJECTNUMBER>@firebase-rules.iam.gserviceaccount.com` holds `firebaserules.system`. Removing that role makes rules deny everything. Never touch it.
- `rulesets.test` runs against production data and can incur charges: a publisher must not call it.
- The Admin SDK's `securityRules()` supports only the default database, so it is not a fit for these named databases.

### Database lifecycle and data movement

| Task | How | Role | Sources |
| --- | --- | --- | --- |
| Create, list, get, update, delete databases | CLI `firestore:databases:create / list / get / update / delete`, or Firestore Admin `projects.databases` | `roles/datastore.owner` (or a custom role); inferred | [Manage databases](https://docs.cloud.google.com/firestore/native/docs/manage-databases), [Firestore REST](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases) |
| Delete protection | `deleteProtectionState` on the database | same | [Firestore REST](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases) |
| Export and import | `databases:exportDocuments` and `:importDocuments`, or `gcloud firestore export / import`; goes through a Cloud Storage bucket | `roles/datastore.importExportAdmin` plus Storage Admin on the bucket, in both projects | [Export and import](https://docs.cloud.google.com/firestore/native/docs/manage-data/export-import), [Move data](https://firebase.google.com/docs/firestore/manage-data/move-data), [gcloud export](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/export) |
| Clone | `databases:clone` (GA 2025-10-27); documented as same-project, cross-project not documented | `roles/datastore.owner`; inferred | [clone](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/clone), [gcloud clone](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/databases/clone) |
| Point-in-time recovery and backups | PITR keeps 7 days. Scheduled backups: one daily and one weekly schedule per database, kept up to 14 weeks. Restore creates a NEW database and the backup must come from the same project. Backups carry data and indexes, not rules or TTL policies. | backup roles, `roles/datastore.restoreAdmin` | [PITR](https://docs.cloud.google.com/firestore/docs/use-pitr), [Backups](https://docs.cloud.google.com/firestore/native/docs/backups), [restore](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/restore) |
| Database id rules | 4 to 63 characters, lowercase letters, digits and hyphens, starts with a letter, ends with a letter or digit, not UUID-like, not renamable; location is immutable; an id cannot be reused for about 5 minutes after deletion; `(default)` exists only in the Standard edition | n/a | [Manage databases](https://firebase.google.com/docs/firestore/manage-databases) |
| Billing prerequisites | The free tier is exactly one database per project (the first created, whatever its id). Extra databases, PITR, backups, clone and restore need Blaze. The 100-databases-per-project limit can be raised through support. | n/a | [Firestore pricing](https://firebase.google.com/docs/firestore/pricing), [quotas](https://firebase.google.com/docs/firestore/quotas) |

### Project lifecycle

| Task | How | Role | Sources |
| --- | --- | --- | --- |
| Create or delete a Google Cloud project | Resource Manager v3 `projects`. No organization is needed; the project id is permanent and never reusable. Delete has a 30-day undelete; billing is not reconnected on restore and some services take up to 36 hours to return. | `roles/resourcemanager.projectCreator` (creating); inferred | [Creating projects](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects), [Delete and restore](https://docs.cloud.google.com/resource-manager/docs/delete-restore-projects), [REST v3](https://docs.cloud.google.com/resource-manager/reference/rest/v3/projects) |
| Turn an existing project into a Firebase project | Management API v1beta1 `projects/{id}:addFirebase`. Irreversible, needs no billing. Accepting the Firebase terms is console only, once per Google account. | `roles/firebase.admin` or a custom role; inferred | [addFirebase](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects/addFirebase), [use Firebase with an existing project](https://firebase.google.com/docs/projects/use-firebase-with-existing-cloud-project) |
| Web apps and their config | `webApps` create, list, `getConfig`; `getAdminSdkConfig`; `availableProjects.list`. `defaultLocation.finalize` and `availableLocations` are decommissioned (404). | `roles/firebase.developAdmin`; inferred | [Management REST](https://firebase.google.com/docs/reference/firebase-management/rest), [setup workflow](https://firebase.google.com/docs/projects/api/workflow_set-up-and-manage-project) |
| Enable APIs | Service Usage `services:enable` and `batchEnable` (max 20 per call). The exact API list for a Firebase app is partly inferred. | `roles/serviceusage.serviceUsageAdmin` | [Service Usage REST](https://docs.cloud.google.com/service-usage/docs/reference/rest) |
| Link billing | Cloud Billing `projects.updateBillingInfo`. Creating a self-serve billing account is console only. | `roles/billing.user` on the account plus project billing manager; inferred | [modify project billing](https://docs.cloud.google.com/billing/docs/how-to/modify-project), [updateBillingInfo](https://docs.cloud.google.com/billing/docs/reference/rest/v1/projects/updateBillingInfo), [create a billing account](https://docs.cloud.google.com/billing/docs/how-to/create-billing-account) |
| Service accounts and keys | IAM API create and delete of accounts and keys, max 10 keys per account. The org policy `iam.disableServiceAccountKeyCreation` is enforced by default for organizations created on or after 2024-05-03, and it blocks key creation. | `roles/iam.serviceAccountAdmin`, `roles/iam.serviceAccountKeyAdmin` | [Create service accounts](https://docs.cloud.google.com/iam/docs/service-accounts-create), [keys](https://docs.cloud.google.com/iam/docs/keys-create-delete), [restrict service accounts](https://docs.cloud.google.com/organization-policy/restrict-service-accounts), [secure by default](https://docs.cloud.google.com/resource-manager/docs/secure-by-default-organizations) |

### Firebase Auth

| Task | How | Role | Sources |
| --- | --- | --- | --- |
| Read and change Auth config, including `authorizedDomains` | Identity Toolkit `projects/{id}/config` PATCH with an update mask (`firebaseauth.configs.update`) | `roles/firebaseauth.admin`; inferred | [Config v2](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config), [REST reference](https://docs.cloud.google.com/identity-platform/docs/reference/rest) |
| Enable the Google sign-in provider | `defaultSupportedIdpConfigs?idpId=google.com`. It needs an existing OAuth client id and secret, so the first client still needs the console. | same | [defaultSupportedIdpConfigs](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects.defaultSupportedIdpConfigs), [configure OAuth over REST](https://firebase.google.com/docs/auth/configure-oauth-rest-api) |
| Initialise Auth | `identityPlatform:initializeAuth`; billing is needed | same | [initializeAuth](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects.identityPlatform/initializeAuth) |
| Export and import users | CLI `auth:export` and `auth:import`; REST `accounts:batchGet` and `batchCreate` (the Admin SDK imports 1000 users per call). UIDs are preserved. Password users need the project's scrypt hash parameters. | `roles/firebaseauth.admin` | [Import users](https://firebase.google.com/docs/auth/admin/import-users), [batchGet](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/batchGet), [batchCreate](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/batchCreate), [migrate users](https://docs.cloud.google.com/identity-platform/docs/migrate-users-between-projects-tenants) |

### Hosting, App Check, infrastructure as code

| Task | How | Sources |
| --- | --- | --- |
| App Check enforcement | REST API `firebaseappcheck.googleapis.com/v1` `projects.services`; the guide pages describe only the console, so do not read them as "console only" | [Enable enforcement](https://firebase.google.com/docs/app-check/enable-enforcement), [App Check REST](https://firebase.google.com/docs/reference/appcheck/rest) |
| Hosting sites and custom domains | `firebasehosting.googleapis.com/v1beta1` including `customDomains`. The DNS records themselves stay manual. None of these apps use Firebase Hosting (they are on Vercel, and no `firebase.json` has a `hosting` key); for the CLI deploy see the publishing table above. | [Hosting REST](https://firebase.google.com/docs/reference/hosting/rest), [custom domain](https://firebase.google.com/docs/hosting/custom-domain), [api-deploy](https://firebase.google.com/docs/hosting/api-deploy) |
| Terraform | GA in the `google` provider: `google_firestore_database` (deletion policy defaults to ABANDON; import by `projects/{{project}}/databases/{{name}}`; import blocks need Terraform 1.5+), `google_firestore_index`, `google_firebaserules_ruleset` and `google_firebaserules_release`, `google_identity_platform_config`, `google_project_service`, `google_billing_project_info`. Beta only (`google-beta`): `google_firebase_project`, `google_firebase_web_app`, `google_firebase_hosting_site`. The `google_project` docs assume an Organization. `google_identity_platform_config` stores the api key and similar values in plain text in state, so state must live in a protected bucket (GCS backend gives locking and versioning). | [google provider docs](https://registry.terraform.io/providers/hashicorp/google/latest/docs), [google-beta docs](https://registry.terraform.io/providers/hashicorp/google-beta/latest/docs), [backends](https://developer.hashicorp.com/terraform/language/backend), [GCS backend](https://developer.hashicorp.com/terraform/language/backend/gcs) |
| Licence and alternatives | Terraform is under BUSL 1.1 (IBM is the licensor); OpenTofu is the Linux Foundation fork. Pulumi Free is $0 for one user; `pulumi-gcp` is based on google-beta; Pulumi's own backends include GCS. | [Terraform LICENSE](https://raw.githubusercontent.com/hashicorp/terraform/main/LICENSE), [OpenTofu FAQ](https://opentofu.org/faq/), [Pulumi pricing](https://www.pulumi.com/pricing/), [Pulumi state](https://www.pulumi.com/docs/iac/concepts/state-and-backends/) |

### What still needs the console

- Accepting the Firebase terms of service (once per Google account).
- Creating a self-serve billing account (linking a project to an existing one is scriptable).
- The OAuth consent screen / Google Auth Platform branding, and creating the first web OAuth client for Google sign-in. The IAP brands API was shut down on 2026-03-19 and I found no replacement for generic web OAuth clients ([IAP programmatic clients](https://docs.cloud.google.com/iap/docs/programmatic-oauth-clients), [support answer](https://support.google.com/cloud/answer/15544987)). This is unverified for the config APIs, see the doubts.
- The first credential: every route, including impersonation, starts from one credential a human created.
- DNS records for custom domains.

## Part 3. Sign-in routes against the machine's secret rules

The rules that matter: never write a credential anywhere (note, ledger, prompt, document, reply, commit); never write or run code that calls DPAPI, the Windows Credential Manager or the Keychain, or that decrypts another program's stored secrets; never spawn PowerShell with an execution-policy bypass; a secret comes from an environment variable the user sets, or from the SKB desktop app's own store.

| Route | Verdict | Why, and what to watch |
| --- | --- | --- |
| Service account key file, path in an environment variable, our code signs an RS256 JWT and calls `oauth2.googleapis.com/token` (the jwt-bearer grant) | **Allowed.** This is what desktop-kit does today. | The key sits outside any repo (`assertKeyFileOutsideRepository`), mode 0600, and only its path is in an env var. `signedAssertion` takes a scope but `serviceAccountToken` (`firestore-rest.ts:92-122`) does not pass one, so a publisher needs a new scope option. The org policy on key creation may block the key. Sources: [service account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account), [best practices for keys](https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys). |
| `GOOGLE_APPLICATION_CREDENTIALS` pointing at a key file | **Allowed.** Same as the first route, seen by Google libraries and by `firebase-tools`. | `firebase-tools` ranks it below its own cached login: the order is `--token` or `FIREBASE_TOKEN`, then a cached `firebase login`, then `GOOGLE_APPLICATION_CREDENTIALS`, then ADC. So a CLI subprocess started by a job may silently use your personal login instead of the narrow service account. See [requireAuth.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/requireAuth.ts) and the [CLI README](https://github.com/firebase/firebase-tools/blob/master/README.md). |
| `gcloud auth login` or `firebase login`, run by you in a terminal, then you run the CLI | **Allowed.** The CLI manages its own store; we never touch it. | Good for the one-off cleanup steps. Wrong for an unattended job: the login expires, and it carries your full permissions. Sources: [gcloud authorizing](https://docs.cloud.google.com/sdk/docs/authorizing), [firebase CLI auth](https://firebase.google.com/docs/cli/auth). |
| Our code reads gcloud's store (`%APPDATA%\gcloud`) or the ADC file (`%APPDATA%\gcloud\application_default_credentials.json`) | **Not allowed.** | It is another program's stored secret. The ADC file is plain JSON holding a refresh token. File names inside the gcloud store appear only in a 2020 third-party blog, and whether DPAPI is used is unknown. Source: [ADC](https://docs.cloud.google.com/docs/authentication/application-default-credentials), [Netskope write-up](https://threatlabs.netskope.com/blog/2020/08/gcp-oauth-token-hijacking-in-google-cloud-part-1). |
| Our code reads `firebase-tools`' token store (inferred path `%USERPROFILE%\.config\configstore\firebase-tools.json`, plain JSON) | **Not allowed.** | The path is inferred from the configstore library source and appears on no doc page. See [configstore.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/configstore.ts). |
| Our code runs `gcloud auth print-access-token` | **Grey area, avoid.** | The CLI does the reading and we decrypt nothing, but unattended code would obtain a secret from another program's store rather than from an environment variable you set, which the machine's rule says not to do. It also rides your interactive login, so it fails when the login lapses and it has your full permissions. Source: [print-access-token](https://docs.cloud.google.com/sdk/gcloud/reference/auth/print-access-token). |
| `gcloud auth activate-service-account --key-file` | **Allowed** if you run it | It puts the key into gcloud's own store; no gain over the first route. Source: [activate-service-account](https://docs.cloud.google.com/sdk/gcloud/reference/auth/activate-service-account). |
| `FIREBASE_TOKEN` from `firebase login:ci` | **Allowed technically (an env var you set), do not use.** | `login:ci` and `FIREBASE_TOKEN` are deprecated, and the token is a long-lived refresh token with your full permissions. |
| `gcloud auth application-default login` | **Allowed if you run it, not needed.** | It creates the plaintext ADC file that our code must not read. desktop-kit uses plain REST with a JWT, not a Google client library, so it would not use ADC anyway. Source: [ADC local setup](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment). |
| Service account impersonation | **Allowed, extra step** | Short-lived tokens, but it always needs a first credential (a key or a login). Sources: [impersonation](https://docs.cloud.google.com/iam/docs/service-account-impersonation), [short-lived credentials](https://docs.cloud.google.com/iam/docs/create-short-lived-credentials-direct). |
| GitHub Actions with Workload Identity Federation (no key stored anywhere) | **Allowed, and the cleanest for CI**, with caveats | Needs `id-token: write` and an attribute condition on the provider. The `google-github-actions/auth` README warns that the result is not supported by the Firebase Admin SDK. Using `firebase-tools` with WIF broke in June 2026 (a Node keep-alive regression; fixed in firebase-tools 15.22.3, or in Node 24.18.0 and 22.23.1; issues 10716 and 10726). `FirebaseExtended/action-hosting-deploy` accepts only a service account JSON key. WIF pricing is not stated on any page; the IAM page says only that the IAM API is free. Sources: [auth action](https://github.com/google-github-actions/auth), [WIF with pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [GitHub OIDC for GCP](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform), [issue 10716](https://github.com/firebase/firebase-tools/issues/10716), [issue 10726](https://github.com/firebase/firebase-tools/issues/10726), [hosting deploy action](https://github.com/FirebaseExtended/action-hosting-deploy). |
| Vercel environment variables holding the service account JSON inline | **Allowed.** The apps already do this. | A key file path does not work in a Vercel Function unless the file is bundled, so inline JSON is the usual form (64 KB total limit, 5 KB on Edge). Mark it Secret (the renamed "Sensitive": write-only, cannot be pulled back). Changes apply only to new deployments. Sources: [env variables](https://vercel.com/docs/environment-variables), [sensitive variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables). |
| Vercel OIDC to Google Cloud through WIF (no key in Vercel) | **Allowed, optional later** | Works on all Vercel plans, with `@vercel/oidc` and an `ExternalAccountClient`. It would remove the inline JSON from Vercel but needs code changes in each app. Sources: [Vercel OIDC for GCP](https://vercel.com/docs/oidc/gcp), [Vercel OIDC](https://vercel.com/docs/oidc). |

Plain answer for this work: **the allowed route for desktop-kit's publisher is the first one** (one service account per project, narrow role, key file outside the repo, its path in an environment variable you set). For one-off setup you run the CLIs yourself under your own login. Nothing in this research asks anyone to read another program's credential files.

## Part 4. Options

Effort is counted in work items of complexity 1 to 5; the numbers are my estimate.

| | A. Per-repo CI on merge | B. desktop-kit publisher, one manifest, drift check | C. One Terraform repo | D. Mix (recommended) |
| --- | --- | --- | --- | --- |
| What it automates | Rules and indexes deploy when a repo merges to its default branch | Rules and indexes published from every app's repo on demand and on a schedule; daily live-versus-repo drift check with a tray warning; rollback by re-pointing the release | The whole setup as code: projects' services, databases, indexes, rules, Auth config, billing link | B for the standing job; the Firebase CLI or a short runbook for rare setup; CI only if a repo already has it and you want deploy on merge |
| What it does not | Drift (a console edit or an AI Studio overwrite goes unseen); setup of projects and databases; apps without CI | Project and database creation; Auth setup | Needs the app repos' rules files pulled in (copy or submodule), so rules leave the app repo; no tray warning unless wrapped | Full infrastructure as code |
| What you do once | Per project: a service account or a WIF pool and provider, and repo variables; 6 repos; add `firebase.json` and `.firebaserc` to each (SmakMal and wedding already have a `firebase.json`, none has a `.firebaserc`), including Brick Tracker, which forbids `firebase.json` today | Per project: one service account with `roles/firebaserules.admin` and `roles/datastore.indexAdmin` (or a custom role), one key file outside any repo, one environment variable per key holding its path; then add each app to the manifest | Create a state bucket, a service account or login, install Terraform or OpenTofu, import every existing database | Same as B for the job; the cleanup runbook steps in Part 5 are yours |
| Cost | $0 on GitHub Free within the $12 a month compute credit (about 2000 standard Linux minutes, my arithmetic) | $0; the Rules API lists no price (only `rulesets.test` can bill, and the job does not call it) | State bucket pennies; Blaze for databases beyond the free one | $0 |
| Risks | Today only Brick Tracker has CI, so CI must be built first; WIF with `firebase-tools` regressed in June 2026; Brick Tracker's `CLAUDE.md` rule; only SmakMal and wedding have a `firebase.json` and none has a `.firebaserc`, so every repo needs a project binding first; the AI Studio agent may deploy different rules over the CI result | Keys on disk (outside the repo, 0600); key creation may be blocked by org policy; the tray balloon is Windows only, 6 s, 255 characters; a thrown job is only logged, so the job must catch and notify; the machine must be on; publishing from the wrong branch or from a stale local clone unless the job checks | Heavy for 5 small projects; BUSL licence (OpenTofu avoids it); beta-only Firebase resources; state holds secrets in plain text; Terraform manages one view of rules while the AI Studio agent changes another | The sum of B's risks; the runbook is manual |
| Effort | about 7 items, complexity 2 each | about 5 items (publisher library, command, drift job, scope option, manifest and docs), complexity 2 to 4 | about 10 items, complexity 2 to 4 | about 6 items |
| Fits the own-apps rule | No: a hosted CI service does the work | Yes: what a browser cannot do runs in desktop-kit's local service and tray, and the key comes from an environment variable you set | Partly: runs from your machine, but outside desktop-kit | Yes |
| Catches the SmakMal failure | Only if the merge actually ran and nobody pasted other rules | Yes: the drift check would have flagged the stale live rules the same day | Only on the next `terraform plan` | Yes |

### Option A: per-repo CI on merge

Each repo gets `firebase.json`, `.firebaserc` and a GitHub Actions workflow that authenticates with Workload Identity Federation and runs `firebase deploy --only firestore:<db>`. It is conventional and keeps rules next to the code. It does not match this fleet: five of six repos have no CI, the Firebase-with-WIF path regressed in June 2026, nothing detects drift, and it needs the `firebase.json` that Brick Tracker's `CLAUDE.md` deliberately forbids.

### Option B: a desktop-kit publisher and drift check

A new manifest (proposed: a `rules.apps` block next to `lease.firestore.apps` in `service.json`) maps each app to `{projectId, databaseId, repoPath, rulesFile, indexesFile, keyFileEnv}`, where `keyFileEnv` names the environment variable that holds the key file path. A command (proposed: `desktop-kit rules status | diff | publish | rollback <app>`) and a local service job (`kind: 'local'`, because a leased job is bound to one app's lease, `define.ts:109`) use `ctx.daily` to compare, and call `ctx.tray.notify` on drift. The job needs a wider token scope than `serviceAccountToken` offers today. Safety rules for the job: publish only from a clean checkout on the default branch; support a placeholder substitution for rawe_ceek's `OWNER_UID_PLACEHOLDER`; keep the previous ruleset name for one-command rollback; write a status file as well as a balloon, because a balloon lasts 6 seconds and a thrown job is only logged.

### Option C: one Terraform repository

Strongest for creating things and for reproducibility, weakest on fit. Six small apps change infrastructure a few times a year, and the cost is a state bucket, a licence question (BUSL, or OpenTofu), beta-only Firebase resources, secrets in state and an import of every existing database (`deletion_policy` defaults to ABANDON, which is the safe value). It also pulls the rules files out of the app repos.

### Option D: a mix

Option B as the standing automation. For the occasional new project or database, a short CLI runbook under your own login (Part 5 has the commands). Optional CI only where a repo already has it. Terraform stays on the shelf until you create projects often enough to want it.

### Recommendation: D

1. It fixes the actual failure. The drift check turns "the live rules are old" into a tray warning the same day, and the publisher removes the manual paste.
2. It matches how your apps work: no new hosted service, no key in GitHub, and the key comes from an environment variable you set.
3. It works for repos with no CI, for AI Studio generated projects whose agent may overwrite rules (the check will flag it), and for apps that never get a `firebase.json`.
4. The rare, risky steps (create, move, delete) stay manual, which is where a human check belongs.
5. It costs nothing recurring and can start with one app (SmakMal) before the rest.

## Part 5. Cleanup plan

### What cannot change

Project ids, database ids and database locations are permanent. Nothing here renames a project or database. "Cleanup" therefore means three layers: a naming layer on top of what exists, a few optional moves into well-named projects, and retirement of what is unused.

### Target layout and naming scheme (proposed, you decide)

- **One Google Cloud project per app**, with the app's database as `(default)`. Reason: Firebase Auth is per project, so a shared project means one shared user pool, one authorized-domain list and one OAuth client (this is already true for SmakMal and acn-ultra-balaton). It also keeps the free tier simple (exactly one database per project is free; extra ones need Blaze) and limits the blast radius of a key.
- **Project id:** `<app>-<suffix>` in lowercase, digits and hyphens, 6 to 30 characters, for example `smakmal-app` or `brick-tracker-app`. It is globally unique and permanent, and it appears in the `<id>.firebaseapp.com` sign-in domain, so choose something you are happy to show.
- **Display name:** `<App name> (prod)`. Display names can be changed any time, including the AI Studio Projects view for generated projects.
- **Labels on every project:** `owner=zoltan`, `kind=personal-app`, `app=<app>`.
- **Database id:** `(default)` when it is the only database. If you ever share a project, use the app name as the database id (`smakmal`, `lego-tracker`), not a UUID.
- **Service accounts:** `<app>-runtime` (role `roles/datastore.user`) for the app, and `rules-publisher` (publish roles) for desktop-kit, one pair per project.
- **One manifest** (the `rules.apps` block plus a short table in this repo's docs) listing every project, database, location, app, hosting and key variable name. It is the answer to "where is that database".

### Ranking: value against risk

| Move | Value | Risk | Verdict |
| --- | --- | --- | --- |
| Rename display names (AI Studio Projects view, console) for the two `gen-lang-client-*` projects and `project-4487989f-...` | Medium: they become findable | None | **Do** |
| Labels plus the manifest | High | None | **Do** |
| Delete protection on every database | High for SmakMal, Brick Tracker, wedding | None | **Do** |
| PITR or scheduled backups for databases with real data (needs Blaze) | High | Low; small cost | **Do** for SmakMal, Brick Tracker, wedding |
| Publisher and drift check (follow-up item) | High: fixes the trigger | Low; a bad ruleset can lock an app out, so test in the emulator and keep the previous ruleset for rollback | **Do** |
| Live inventory of the console (the "random projects") | High: it settles the unknowns | None | **Do first** |
| Delete empty or unused projects and databases that the live read finds | Medium | Low: 30-day undelete for projects; export first | **Do** after the read |
| Identify rawe_ceek's project and database | Medium | None | **Do** |
| Move SmakMal's database out of `gen-lang-client-0703223976` | Medium: separates it from acn-ultra-balaton and from the AI Studio agent that can overwrite its rules | Medium to high: live app, users sign in again, config and env changes, a short write freeze | **Worth it only if** the AI Studio agent keeps overwriting rules after the publisher exists. Otherwise skip. |
| Move acn-ultra-balaton | Low (looks like an event app) | Medium | **Skip**; retire the app instead if it is finished |
| Move Brick Tracker out of `gen-lang-client-0093247413` | Low: the project is dedicated to it already | Medium | **Skip**, rename the display name |
| Move BrickBudget out of `project-4487989f-...` | Low | Medium | **Skip**, rename the display name |
| Move wedding data out of `weddig-baby` | Low: the typo is mostly invisible if Google sign-in is not used | Medium to high: live guest list | **Skip**, certainly not before the wedding |

### Checklist

#### Phase 0: read before changing anything (no changes)

- [ ] Run the live reads in "Steps for you" and record the results in the manifest
- [ ] List every Google Cloud project in your account, including ones not in this inventory, and mark each as used, unused or unknown
- [ ] Confirm the wedding project id (`weddig-baby` is named in the wedding repo's docs, but the live value was not opened) and find rawe_ceek's project id
- [ ] For every project note: billing state (Spark or Blaze), database ids and locations, Auth user count, whether an organization exists
- [ ] Compare each live ruleset with its repo file and note which are stale (SmakMal first)

#### Phase 1: free and safe

- [ ] Rename display names for the generated and auto-named projects
- [ ] Add labels `owner`, `kind`, `app` to every project
- [ ] Turn on delete protection for every database with real data
- [ ] Turn on PITR or a daily backup schedule for SmakMal, Brick Tracker and wedding (requires Blaze, see the billing check)
- [ ] Write the manifest table (project, database, location, app, hosting, key variable name)

#### Phase 2: automation (follow-up items)

- [ ] Create one `rules-publisher` service account per project with the narrow roles, make one key file outside any repo, and set one environment variable per key holding its path (you do this; never paste a key anywhere)
- [ ] Build the desktop-kit publisher and the drift job, first for SmakMal only
- [ ] Run `status` for every app and publish the stale ones
- [ ] Add the remaining apps to the manifest one at a time

#### Phase 3: optional moves (only the ones you pick from the ranking)

- [ ] Run the move runbook below for one database at a time, SmakMal first if at all
- [ ] After a stable fortnight, retire the old project (final export, delete keys, delete protection off, delete)

#### Phase 4: retire what is unused

- [ ] Delete service account keys that nothing uses (also those left by AI Studio experiments)
- [ ] Delete projects and databases the live read marked unused, after an export
- [ ] Remove AI Studio leftovers from blok.ai and BrickBudget (`GEMINI_API_KEY`, `APP_URL`, `@google/genai` where unused)

### Runbook: moving one Firestore database and its Auth users

Use this only for a move you chose from the ranking. Placeholders in angle brackets are names you fill in; the commands never contain a secret.

**Cost and billing.** Managed export and import across projects needs the Blaze plan on both projects (per the move-data page), a Cloud Storage bucket, and these roles in BOTH projects: `roles/datastore.importExportAdmin` (or Owner) plus Storage Admin on the bucket. The Firestore service agent `service-<PROJECTNUMBER>@gcp-sa-firestore.iam.gserviceaccount.com` needs access to a bucket that lives in another project (the move-data page also mentions the App Engine default account, which conflicts; confirm on the first move). Cost is one read per exported document and one write per imported document plus storage. At the only verified unit prices (nam5: $0.06 per 100K reads, $0.18 per 100K writes, $0.18 per GB stored a month; Standard multi-region Cloud Storage $0.026 per GB-month) 10,000 documents cost under one cent to export and about two cents to import. Prices for other locations were not verified. For a few thousand documents on the free database, a copy script avoids Blaze entirely (see step 4b).

**Downtime.** Firestore has no live replication, so the move has a write freeze. The export is not a snapshot unless `--snapshot-time` is used (needs PITR, a whole minute, within 7 days). Plan for a freeze of a few minutes to an hour, at night.

#### Before you start

- [ ] Take a backup first: a managed export of the old database to a bucket, plus a PITR or backup schedule if the old project is on Blaze
- [ ] Export the Auth users (step 5) and keep the file outside any repo; it holds personal data (and password hashes if there are password users), so treat it as secret and delete it after the move
- [ ] Write down the old values of every environment variable and config you will change, in a file outside the repo (Vercel Secret values cannot be pulled back)
- [ ] Record the old live ruleset names (the rollback of rules)

#### Steps

- [ ] 1. Create the new project and, if it has to be Firebase-enabled, add Firebase to it (`addFirebase` is irreversible and needs no billing; the Firebase terms are accepted once per Google account, in the console). Link billing if the move needs Blaze.
- [ ] 2. Create the destination database in the same location class as the bucket, then create the indexes from `firestore.indexes.json` BEFORE the import (exports carry no indexes or rules):

```text
firebase firestore:databases:create "(default)" --location=<location> --project <new-project>
firebase deploy --only firestore:indexes --project <new-project>
```

- [ ] 3. Freeze writes in the app (maintenance mode or a short outage), then export:

```text
gcloud firestore export gs://<bucket>/<prefix> --project=<old-project> --database=<old-database>
```

- [ ] 4a. Import into the destination (it overwrites by document id, does not trigger Cloud Functions, and a cancelled import keeps partial updates):

```text
gcloud firestore import gs://<bucket>/<prefix>/<export-folder> --project=<new-project> --database="(default)"
```

- [ ] 4b. Or, for a small database, a copy script that reads every document of the old database over REST and writes it to the new one. It preserves types, but any `referenceValue` carries the old project and database path and must be rewritten. This avoids Blaze if both databases are within the free daily quota (50k reads, 20k writes).
- [ ] 5. Move Auth users. Enable the Google provider in the new project first (and authorize the app's domain), then:

```text
firebase auth:export <users-file> --project <old-project>
firebase auth:import <users-file> --project <new-project>
```

Users keep their UIDs, so the data that refers to them still matches. Password users need the old project's scrypt hash parameters (`--hash-algo=SCRYPT`, key, salt separator, rounds, memory cost; shown in the console or in the Auth config); apps with Google sign-in only do not need them. Users still sign in again after the move because the project's sign-in domain changes.

- [ ] 6. Publish the rules to the new project (desktop-kit publisher, or the CLI under your login).
- [ ] 7. Authorize the new project's `https://<new-project>.firebaseapp.com/__/auth/handler` redirect URI on its OAuth client, and add the app's Vercel domain to the authorized domains.
- [ ] 8. Change the app's configuration:
  - the web config (the tracked `firebase-applet-config.json` for SmakMal and BrickBudget, `VITE_FIREBASE_*` for Brick Tracker) now holds the new project's values
  - the server variables: `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID` and `FIREBASE_SERVICE_ACCOUNT` for SmakMal and BrickBudget; `BRICK_TRACKER_FIRESTORE_KEY_FILE` and `BRICK_TRACKER_FIRESTORE_DATABASE` for Brick Tracker
  - desktop-kit: the `lease.firestore.apps` entry names the project and database, so re-run `lease app add <app> <new-key-file> --project <new-project> --database <new-database>`
  - Vercel: `vercel env update <NAME> production` (or `add` and `remove`), then `vercel redeploy`, because environment changes apply only to new deployments. The REST route is `POST /v10/projects/{idOrName}/env`.
- [ ] 9. Unfreeze the app, then verify: sign in, load the day's data, write one record, run the drift check, check the Firestore usage graph.
- [ ] 10. Keep the old project untouched for at least a fortnight. Then run the retire step in Phase 3.

#### Rollback

- [ ] Put the old values back in the configuration and the Vercel variables and run `vercel redeploy`. The old database was not touched, so it still holds everything up to the freeze.
- [ ] Anything written to the new database after the cutover is lost unless you export it and import it back into the old database. Decide the cutoff before you start.
- [ ] If a published ruleset was wrong, re-point the release to the previous ruleset name.

**Unknowns that the first move must settle:** whether the destination database must exist and be empty before the import (create it first, as above); whether `referenceValue` fields are rewritten by a cross-project import (test with a document that has a reference); whether `databases:clone` works across projects (undocumented); which service agent needs the bucket.

## Follow-up items

| Title | Repository | Complexity | What it needs from you |
| --- | --- | --- | --- |
| Rules and index publisher with manifest, `rules` command and `rollback` | desktop-kit | 4 | One service account per project with `roles/firebaserules.admin` and `roles/datastore.indexAdmin` (or a custom role), a key file outside any repo, one environment variable per key holding its path; OK to add a scope option to `serviceAccountToken`; OK for a new `rules.apps` block in `service.json` |
| Daily drift check job with tray warning and status file | desktop-kit | 2 | Nothing more once the publisher exists; `services on` for it |
| Make each app's rules and index files publishable: standard file names, an indexes file for BrickBudget, a placeholder substitution for rawe_ceek, and for wedding a project binding (its `firestore.rules` and `firebase.json` are already on `origin/main`, so nothing needs merging; no indexes file is needed because its one ordered query uses an automatic index). No `firebase.json` is needed for Brick Tracker, so its `CLAUDE.md` rule stands. | smakmal, budget-tracker, rawe_ceek, wedding | 2 | Nothing for wedding's files; the live project ids of wedding and rawe_ceek (Step 7) |
| Cleanup, cheap wins: display names, labels, delete protection, PITR or backups, the manifest table | desktop-kit docs (and console steps) | 2 | Console clicks in each project; Blaze on the projects that get PITR |
| Move SmakMal's database to its own project (only if you choose it after the publisher exists) | smakmal | 4 | Blaze on both projects, console steps for the bucket and OAuth client, a maintenance window |
| Security fix: acn-ultra-balaton's world-writable `raceData` rule and the `&&` and `\|\|` precedence check | acn-ultra-balaton | 2 | Whether the app is still used |
| Security fix: stop inlining `GEMINI_API_KEY` into the client bundle (Vite `define`) | cv_lego (merge `fix/gemini-server`), acn-ultra-balaton | 3 | A new key (the old one is in a public bundle) |
| Stale docs: SmakMal `README.md:77` (says there is no `firebase.json`) and `:124` (names pwa-kit 0.4.0, vendor is 0.7.0); desktop-kit `README.md:1378-1383` says `dist/` is untracked but 72 files are tracked | smakmal, desktop-kit | 1 | Nothing |

## Steps for you (live reads)

Everything here only reads. Run each under your own login; do not paste output that contains tokens anywhere.

**Step 1.** Sign in yourself, once (these commands open your browser):

```powershell
gcloud auth login
```

```powershell
firebase login
```

**Step 2.** List every project, with number, name and labels:

```powershell
gcloud projects list --format="table(projectId,name,projectNumber,labels)"
```

**Step 3.** List the databases and locations of each project, one project at a time:

```powershell
gcloud firestore databases list --project=<project-id>
```

**Step 4.** Check whether you have an organization (an empty answer means none, so the key-creation policy is not enforced by default):

```powershell
gcloud organizations list
```

**Step 5.** Check billing per project:

```powershell
gcloud billing projects describe <project-id>
```

Steps 6 to 10:

6. Live rules versus repo: open each project's Firestore console, the Rules tab for the right database, and compare with the repo's `firestore.rules`. SmakMal first (database `ai-studio-3518b938-0ba5-4035-9460-cd91511ca6ed`). The CLI cannot read live rules; the REST route (release, then ruleset) is what the publisher will use.
7. Find the two project ids I could not read: the wedding project (Vercel env or `.env.local`; `weddig-baby` is read in the wedding repo's `docs/baby-guests-import.md`, so it is probably right, but the live value was not opened) and rawe_ceek's (its git-ignored `.env`).
8. Count Auth users per project in the console (Authentication, Users) so the move runbook can be sized.
9. Later, once you decide to build the publisher (this step is not a read, it changes a test project): check whether the publisher roles are enough. Create the service account in one test project, grant `roles/firebaserules.admin` and `roles/datastore.indexAdmin`, and try the publish; the narrowest set is inferred, not documented.
10. Check whether the old AI Studio apps still exist in AI Studio and which of them still need their database.

## Open doubts

| Doubt | Why it is open | How to settle it |
| --- | --- | --- |
| Narrowest role set for publishing rules and indexes | Inferred from permission lists; the docs name `firebaserules.admin` and `datastore.indexAdmin` as the closest, and `firebase.developAdmin` as a broad alternative | Step 9 above, or a custom role with `rulesets.create`, `rulesets.get`, `releases.create`, `releases.update`, `releases.get`, `releases.list` |
| WIF with `firebase-tools` | Broke in June 2026; fixed in 15.22.3 or Node 24.18.0 or 22.23.1 | Not needed for the recommendation; test only if CI is chosen later |
| Where gcloud and `firebase-tools` keep credentials on Windows, and whether DPAPI is used | Only a 2020 third-party blog names gcloud files; the `firebase-tools` path is inferred from library source | Not needed: our code reads neither |
| Auth config APIs before the Identity Platform upgrade | Not documented | Try on a test project, or do Auth setup in the console |
| Creating the first Google sign-in OAuth client by API | The IAP brands API was shut down on 2026-03-19; no replacement found | Do it in the console |
| Details of export and import across projects (destination must exist or be empty, `referenceValue` rewriting, bucket location rule, which service agent) | The pages conflict or are silent | The first move settles them; test with a throwaway database |
| Cross-project `databases:clone` | Documented as same-project | Try with a throwaway project |
| Named databases on the Spark plan | Inferred that Blaze is needed; yet three named databases exist in generated projects | Step 5 shows the billing state of those projects |
| Whether your Google account has an organization | Decides if key creation is blocked by default | Step 4 |
| Unit prices outside nam5 | Only nam5 prices were verified | Check the pricing page for the location, or the Billing report after the first move |
| The wedding and rawe_ceek project ids | The wedding id is read in a doc but its live value was not opened; rawe_ceek's is in a git-ignored file that was not opened | Step 7 |
| The `--non-interactive` flag, and the roles that deploy Storage rules and Hosting | The flag is on no docs page and its declaration was not found in the source files read; no page names a deploy role for Storage rules or Hosting, so `roles/firebaserules.admin` and `roles/firebasehosting.admin` are inferred | `firebase deploy --help` on the installed CLI (local, read only) for the flag; the roles by a test project, as in Step 9 |
| Hosting of acn-ultra-balaton | Ambiguous in the repo | Ask or look at the Vercel and Cloud Run consoles |

## Incidental findings (outside the main scope)

- blok.ai (commit `4d5a7ef`, 2026-12-06) and shop-teacher (`item/SHOP-TEACHER.ENV-KEY`, `d2509ce`, 2026-12-05) now take their keys from environment variables only on `origin/main`; the OS credential store and keyring they used before (`electron/settings.cjs`, `@napi-rs/keyring`) are gone, so the earlier conflict with the machine's no-Credential-Manager rule no longer exists there. The earlier statement that the Gemini key was shared across blok.ai, BrickBudget and Brick Tracker through the Credential Manager is not supported: I found no credential-store code in Brick Tracker or BrickBudget.
- cv_lego (main) and acn-ultra-balaton inline `GEMINI_API_KEY` into the client bundle through Vite `define` (`vite.config.ts:11`). cv_lego's fix is unmerged on `fix/gemini-server`.
- acn-ultra-balaton's `raceData` rule is world-writable (`firestore.rules:54-64`) with a possible `&&`/`||` precedence issue at `:111-123`.
- desktop-kit's `dist/` is tracked on main (72 files) despite `README.md:1378-1383`.
- SmakMal `README.md:77` is stale (it says there is no `firebase.json`) and `README.md:124` still names `vendor/pwa-kit-0.4.0.tgz`.
- pwa-kit version drift: 0.6.0 in the checkout against 0.7.0 vendored by SmakMal.
- Brick Tracker deliberately has no `firebase.json` (`CLAUDE.md:594-599`); a change needs your OK.
- The wedding README is the stock NextAuth example; `weddig-baby` is a typo, and it is the name its `docs/baby-guests-import.md` uses.
- rawe_ceek has an uncommitted README edit at `:148`.
- `docs/research/RQ.dfdbfc-local.md:228` records one line of SmakMal's config printed once (an empty `measurementId` only).
- `template/firestore.rules` differs from the README template.

## Sources

The authority of each: Google and Firebase documentation pages are primary; GitHub raw files and issues are primary for the CLI's behaviour; the Netskope blog, community threads and support answers are lower authority and are marked in the text.

### Firebase CLI and Rules

- [Firebase CLI reference](https://firebase.google.com/docs/cli)
- [CLI authentication](https://firebase.google.com/docs/cli/auth)
- [Manage and deploy Firebase Security Rules](https://firebase.google.com/docs/rules/manage-deploy)
- [Firebase CLI release notes](https://firebase.google.com/support/release-notes/cli)
- [Firestore index file reference](https://firebase.google.com/docs/reference/firestore/indexes)
- [firebase-tools README](https://github.com/firebase/firebase-tools/blob/master/README.md)
- [firebase-tools issue 3926](https://github.com/firebase/firebase-tools/issues/3926)
- [firebase-tools issue 10716](https://github.com/firebase/firebase-tools/issues/10716)
- [firebase-tools issue 10726](https://github.com/firebase/firebase-tools/issues/10726)
- [requireAuth.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/requireAuth.ts), [configstore.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/configstore.ts), [auth.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/auth.ts)
- [Rules REST API](https://firebase.google.com/docs/reference/rules/rest)
- [Roles and permissions: Firebase Rules](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaserules)
- [Firebase IAM permissions](https://firebase.google.com/docs/projects/iam/permissions)
- [Predefined Firebase roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product)
- [Roles and permissions: Firebase](https://docs.cloud.google.com/iam/docs/roles-permissions/firebase), [Firebase Hosting](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasehosting)
- [Storage Security Rules: get started](https://firebase.google.com/docs/storage/security/get-started), [command.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/command.ts), [prompt.ts](https://raw.githubusercontent.com/firebase/firebase-tools/master/src/prompt.ts) (the last two show how the CLI behaves without a terminal; the `--non-interactive` flag itself is on no docs page)

### Firestore

- [Firestore REST: projects.databases](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases), [clone](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/clone), [restore](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/restore), [exportDocuments](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/exportDocuments), [importDocuments](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases/importDocuments), [Value](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/Value)
- [Manage databases](https://docs.cloud.google.com/firestore/native/docs/manage-databases), [Firebase's page](https://firebase.google.com/docs/firestore/manage-databases)
- [Export and import](https://docs.cloud.google.com/firestore/native/docs/manage-data/export-import), [Firebase's page](https://firebase.google.com/docs/firestore/manage-data/export-import), [Move data between projects](https://firebase.google.com/docs/firestore/manage-data/move-data)
- [Backups](https://docs.cloud.google.com/firestore/native/docs/backups), [PITR](https://docs.cloud.google.com/firestore/docs/use-pitr), [Firebase's PITR page](https://firebase.google.com/docs/firestore/use-pitr)
- [Firestore IAM](https://docs.cloud.google.com/firestore/native/docs/security/iam), [release notes](https://docs.cloud.google.com/firestore/docs/release-notes)
- [gcloud firestore export](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/export), [import](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/import), [databases clone](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/databases/clone), [databases update](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/databases/update)
- [Firestore pricing](https://firebase.google.com/docs/firestore/pricing), [billing example](https://firebase.google.com/docs/firestore/billing-example), [quotas](https://firebase.google.com/docs/firestore/quotas), [Cloud Storage pricing](https://cloud.google.com/storage/pricing), [free tier features](https://docs.cloud.google.com/free/docs/free-cloud-features)

### Projects, billing, IAM

- [Firebase Management REST](https://firebase.google.com/docs/reference/firebase-management/rest), [addFirebase](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects/addFirebase), [defaultLocation.finalize](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects.defaultLocation/finalize)
- [Use Firebase with an existing Cloud project](https://firebase.google.com/docs/projects/use-firebase-with-existing-cloud-project), [set up and manage a project by API](https://firebase.google.com/docs/projects/api/workflow_set-up-and-manage-project), [learn more about projects](https://firebase.google.com/docs/projects/learn-more), [pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans), [AI Studio integration](https://firebase.google.com/docs/ai-assistance/ai-studio-integration)
- [Resource Manager: creating projects](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects), [delete and restore](https://docs.cloud.google.com/resource-manager/docs/delete-restore-projects), [REST v3](https://docs.cloud.google.com/resource-manager/reference/rest/v3/projects), [secure by default](https://docs.cloud.google.com/resource-manager/docs/secure-by-default-organizations), [restricting domains](https://docs.cloud.google.com/resource-manager/docs/organization-policy/restricting-domains)
- [Service Usage REST](https://docs.cloud.google.com/service-usage/docs/reference/rest)
- [Create service accounts](https://docs.cloud.google.com/iam/docs/service-accounts-create), [create and delete keys](https://docs.cloud.google.com/iam/docs/keys-create-delete), [best practices for keys](https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys), [restrict service accounts](https://docs.cloud.google.com/organization-policy/restrict-service-accounts), [IAM pricing](https://cloud.google.com/iam/pricing)
- [Modify project billing](https://docs.cloud.google.com/billing/docs/how-to/modify-project), [updateBillingInfo](https://docs.cloud.google.com/billing/docs/reference/rest/v1/projects/updateBillingInfo), [create a billing account](https://docs.cloud.google.com/billing/docs/how-to/create-billing-account)

### Firebase Auth and Identity Platform

- [Identity Platform REST](https://docs.cloud.google.com/identity-platform/docs/reference/rest), [Config v2](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config), [getConfig](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects/getConfig), [defaultSupportedIdpConfigs](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects.defaultSupportedIdpConfigs), [initializeAuth](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects.identityPlatform/initializeAuth)
- [accounts.batchGet](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/batchGet), [accounts.batchCreate](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/batchCreate), [migrate users between projects](https://docs.cloud.google.com/identity-platform/docs/migrate-users-between-projects-tenants), [migrating users](https://docs.cloud.google.com/identity-platform/docs/migrating-users), [product comparison](https://docs.cloud.google.com/identity-platform/docs/product-comparison), [access control](https://docs.cloud.google.com/identity-platform/docs/access-control)
- [Configure OAuth by REST](https://firebase.google.com/docs/auth/configure-oauth-rest-api), [configure providers with the CLI](https://firebase.google.com/docs/auth/configure-providers-cli), [import users](https://firebase.google.com/docs/auth/admin/import-users), [limits](https://firebase.google.com/docs/auth/limits), [redirect best practices](https://firebase.google.com/docs/auth/web/redirect-best-practices), [Google sign-in on the web](https://firebase.google.com/docs/auth/web/google-signin), [verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [manage sessions](https://firebase.google.com/docs/auth/admin/manage-sessions), [FAQ](https://firebase.google.com/docs/auth/faq-and-troubleshooting)
- [IAP programmatic OAuth clients](https://docs.cloud.google.com/iap/docs/programmatic-oauth-clients), [IAP custom OAuth configuration](https://docs.cloud.google.com/iap/docs/custom-oauth-configuration), [support answer on OAuth branding](https://support.google.com/cloud/answer/15544987)

### Credentials, CI and Vercel

- [gcloud authorizing](https://docs.cloud.google.com/sdk/docs/authorizing), [configurations](https://docs.cloud.google.com/sdk/docs/configurations), [auth login](https://docs.cloud.google.com/sdk/gcloud/reference/auth/login), [application-default login](https://docs.cloud.google.com/sdk/gcloud/reference/auth/application-default/login), [activate-service-account](https://docs.cloud.google.com/sdk/gcloud/reference/auth/activate-service-account), [print-access-token](https://docs.cloud.google.com/sdk/gcloud/reference/auth/print-access-token)
- [Application Default Credentials](https://docs.cloud.google.com/docs/authentication/application-default-credentials), [ADC local setup](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment), [token types](https://docs.cloud.google.com/docs/authentication/token-types), [protecting developer credentials](https://docs.cloud.google.com/docs/security/bps-for-protecting-developer-credentials), [mitigating gcloud OAuth token risk](https://docs.cloud.google.com/architecture/bps-for-mitigating-gcloud-oauth-tokens)
- [Impersonation](https://docs.cloud.google.com/iam/docs/service-account-impersonation), [short-lived credentials](https://docs.cloud.google.com/iam/docs/create-short-lived-credentials-direct), [WIF with deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
- [google-github-actions/auth](https://github.com/google-github-actions/auth), [its README](https://raw.githubusercontent.com/google-github-actions/auth/main/README.md), [FirebaseExtended/action-hosting-deploy](https://github.com/FirebaseExtended/action-hosting-deploy), [GitHub OIDC in Google Cloud](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform), [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- [Firebase Admin SDK setup](https://firebase.google.com/docs/admin/setup), [service account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account)
- [Vercel environment variables](https://vercel.com/docs/environment-variables), [sensitive variables](https://vercel.com/docs/environment-variables/sensitive-environment-variables), [OIDC](https://vercel.com/docs/oidc), [OIDC for GCP](https://vercel.com/docs/oidc/gcp), [OIDC for other services](https://vercel.com/docs/oidc/access-other-services), [function runtimes](https://vercel.com/docs/functions/runtimes), [vercel env](https://vercel.com/docs/cli/env), [vercel redeploy](https://vercel.com/docs/cli/redeploy), [managing deployments](https://vercel.com/docs/deployments/managing-deployments), [REST: create environment variables](https://vercel.com/docs/rest-api/reference/endpoints/projects/create-one-or-more-environment-variables)

### Hosting, App Check, infrastructure as code

- [Hosting REST](https://firebase.google.com/docs/reference/hosting/rest), [custom domains](https://firebase.google.com/docs/reference/hosting/rest/v1beta1/projects.sites.customDomains), [api-deploy](https://firebase.google.com/docs/hosting/api-deploy), [custom domain guide](https://firebase.google.com/docs/hosting/custom-domain), [GitHub integration](https://firebase.google.com/docs/hosting/github-integration)
- [Hosting quickstart](https://firebase.google.com/docs/hosting/quickstart), [Hosting configuration](https://firebase.google.com/docs/hosting/full-config), [multiple sites](https://firebase.google.com/docs/hosting/multisites)
- [App Check enforcement](https://firebase.google.com/docs/app-check/enable-enforcement), [App Check REST](https://firebase.google.com/docs/reference/appcheck/rest)
- [Terraform registry (provider versions)](https://registry.terraform.io/v1/providers/hashicorp/google), [Terraform backends](https://developer.hashicorp.com/terraform/language/backend), [Terraform LICENSE](https://raw.githubusercontent.com/hashicorp/terraform/main/LICENSE), [OpenTofu FAQ](https://opentofu.org/faq/), [Pulumi pricing](https://www.pulumi.com/pricing/), [Pulumi state and backends](https://www.pulumi.com/docs/iac/concepts/state-and-backends/)
- Lower authority: [Netskope: GCP OAuth token hijacking, 2020](https://threatlabs.netskope.com/blog/2020/08/gcp-oauth-token-hijacking-in-google-cloud-part-1), [AI Studio API key page](https://aistudio.google.com/docs/api-key)
