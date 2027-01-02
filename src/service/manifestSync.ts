import fs from 'node:fs';
import path from 'node:path';
import { ROLES, loadState, looksLikeKeyMaterial, type Role } from '../../bin/setup/core.mjs';
import { MANIFEST_FILE, loadCatalog, placeholders, servicesFor, validateManifest, type CatalogEntry, type Manifest } from '../../bin/setup/manifest.mjs';
import { definitionOf } from './define';
import { publicMessage, type Logger } from './log';
import { normalizeOrigin } from './origins';
import { isFirestoreLease, loadSettings, saveSettings, type LeaseSetting, type PendingModule, type ServiceKind } from './profile';

// DK.SERVICE.MANIFEST-SYNC: the service registers the modules of every installed app by itself, from the app's
// desktop-kit.app.json, so a module an app adds to its manifest needs no `services add` by hand.
//
// Which apps: only those it finds from what this machine already knows, never by scanning the disk:
//   1. setup.json's apps (each with its folder),
//   2. setup.json's apps folder with the catalog (catalog/apps.json of the kit: folder per app id),
//   3. the app root of every module already registered (the nearest folder above the module with a manifest; this PC was
//      set up partly by hand).
// A folder with a manifest that none of these names is not an installed app, and is ignored.
//
// What a sync does, in the profile's settings (service.json):
//   - a module the manifest lists for this machine's role and the machine lacks is registered and switched on (its file
//     is imported once to read its name, app and kind; start() is not called). A leased module is registered like any
//     other: the lease rules of the host decide whether it runs;
//   - a module registered by hand that a manifest lists is taken over as it is (its switch stays what it was);
//   - a module that was listed and is not any more is switched off and marked gone, never deleted;
//   - a module switched off by hand (`services off`, or found off when taken over) is never switched on by a sync;
//   - a module whose file is not there (not built yet) or does not load is kept as pending, with the app's build steps;
//   - the manifest's literal origins pass the checks `origins add` makes; one that fails is refused with a log line, and
//     one the user removed by hand is never added again. An origin a sync added leaves again with the manifest's line.
// A manifest that cannot be read (broken JSON, a value that looks like a key, a rule of the manifest broken) changes
// nothing: its app's modules and origins stay as they are, and one warning says why.

export { MANIFEST_FILE };

export type SyncRole = Role;

export interface ManifestSyncOptions {
  /** The settings folder (service.json, and setup.json beside it). */
  home: string;
  /** The kit's folder, for the catalog (default: setup.json's kit folder). */
  kitFolder?: string;
  /** How a module is loaded to read its definition (the host's own loader). */
  importModule: (file: string) => Promise<unknown>;
  log: Logger;
  /** This machine's role, when it is not in setup.json (default: setup.json's, else told by the lease setting). */
  role?: SyncRole;
}

export interface ManifestSyncResult {
  /** The settings file was written. */
  changed: boolean;
  /** The ids of the apps whose manifests were read. */
  apps: string[];
  /** The folders holding a manifest (a file watch looks at each of them). */
  watch: string[];
}

export interface ManifestSync {
  /** One sync: reads the manifests, changes service.json when they say so, logs one line per change. Never throws for a manifest. */
  run(): Promise<ManifestSyncResult>;
}

interface AppRoot { id: string; folder: string; manifest: Manifest; origins: unknown[] }

type ManifestRead = { ok: true; manifest: Manifest; origins: unknown[] } | { ok: false; error: string } | null;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A path as a key: resolved, and any case on Windows. */
const keyOf = (p: string): string => {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** How many folders above a module the app's root is looked for. */
const ROOT_SEARCH_LEVELS = 6;

/**
 * The role when setup.json names none: the lease setting is what the setup program sets for each role (solo: "lease
 * solo"; the mini PC: the shared lease with this machine preferred; the own PC: the shared lease).
 */
export function roleOfLease(lease: LeaseSetting): SyncRole {
  if (lease === 'solo') return 'solo';
  if (isFirestoreLease(lease) && lease.firestore.preferred) return 'mini';
  return 'pc';
}

/**
 * An app folder's manifest, read for the service: the same rules as the setup program's (manifest.mjs), which refuse
 * a value that looks like a key, but its origins are read one by one (a bad one is refused alone, not the whole app).
 * Null: the folder has no manifest.
 */
function readAppManifest(folder: string, entry?: CatalogEntry): ManifestRead {
  let text: string;
  try {
    text = fs.readFileSync(path.join(folder, MANIFEST_FILE), 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    return { ok: false, error: `could not be read (${code ?? 'error'})` };
  }
  if (looksLikeKeyMaterial(text)) return { ok: false, error: 'holds something that looks like a key: a manifest carries names only' };
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { ok: false, error: 'is not valid JSON' }; }
  if (!isObject(raw)) return { ok: false, error: 'is not a JSON object' };
  const origins: unknown[] = Array.isArray(raw.origins) ? raw.origins : [];
  try {
    return { ok: true, manifest: validateManifest({ ...raw, origins: [] }, entry), origins };
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join('; ');
    return { ok: false, error: `is not a valid manifest: ${first}` };
  }
}

/** The app root of a registered module: the nearest folder above it holding a manifest, stopping at a repository's top. */
function appRootOf(moduleFile: string): string | undefined {
  let d = path.dirname(path.resolve(moduleFile));
  for (let i = 0; i < ROOT_SEARCH_LEVELS; i++) {
    if (fs.existsSync(path.join(d, MANIFEST_FILE))) return d;
    if (fs.existsSync(path.join(d, '.git'))) return undefined;
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

/** A module a manifest lists, for this machine's role, where it is on this PC. */
interface Listed { module: string; file: string; key: string; build?: string[][] }

type Def = { name: string; app: string; kind: ServiceKind } | { error: string };

export function createManifestSync(o: ManifestSyncOptions): ManifestSync {
  const { home, log, importModule } = o;
  /** Modules that failed to load, with the file time they failed at: not tried again until the file changes. */
  const failedImports = new Map<string, { mtime: number; error: string }>();
  /** The complaints of the last run: one that is still there is not logged again. */
  let complaints = new Set<string>();
  let lastApps: string | undefined;

  const run = async (): Promise<ManifestSyncResult> => {
    const now = new Set<string>();
    const complain = (message: string) => {
      now.add(message);
      if (!complaints.has(message)) log.warn(message);
    };
    try {
      return await runOnce(complain);
    } finally {
      complaints = now;
    }
  };

  const findApps = (complain: (m: string) => void, snapshot: ReturnType<typeof loadSettings>): { apps: AppRoot[]; watch: string[] } => {
    const apps: AppRoot[] = [];
    const watch: string[] = [];
    const seen = new Set<string>();
    const byId = new Map<string, AppRoot>();
    const consider = (folder: unknown, expect: { id?: string; entry?: CatalogEntry } = {}, missingIsNews = false) => {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) return;
      const k = keyOf(folder);
      if (seen.has(k)) return;
      seen.add(k);
      const r = readAppManifest(folder, expect.entry);
      if (r === null) {
        if (missingIsNews) complain(`${folder} is listed by the setup but holds no ${MANIFEST_FILE}: nothing to register from it`);
        return;
      }
      watch.push(folder);
      if (!r.ok) { complain(`the manifest in ${folder} ${r.error}; what it lists stays as it is`); return; }
      if (expect.id !== undefined && r.manifest.app !== expect.id) {
        complain(`the manifest in ${folder} is of the app ${r.manifest.app}, the setup calls that folder ${expect.id}: it is ignored`);
        return;
      }
      const dup = byId.get(r.manifest.app);
      if (dup) { complain(`${folder} holds the manifest of ${r.manifest.app}, which ${dup.folder} holds too: the first one is used`); return; }
      const root: AppRoot = { id: r.manifest.app, folder, manifest: r.manifest, origins: r.origins };
      byId.set(root.id, root);
      apps.push(root);
    };

    const state = loadState(home);
    // 1. the apps setup.json records, each with its folder
    for (const [id, a] of Object.entries(state?.apps ?? {})) consider(a?.folder, { id }, true);
    // 2. the apps folder with the catalog's folder names
    const kitFolder = o.kitFolder ?? state?.kit?.folder;
    if (typeof state?.appsFolder === 'string' && path.isAbsolute(state.appsFolder) && kitFolder) {
      let catalog: ReturnType<typeof loadCatalog> | undefined;
      try { catalog = loadCatalog(kitFolder); } catch (err) {
        if (fs.existsSync(path.join(kitFolder, 'catalog', 'apps.json'))) complain(`the catalog could not be read (${publicMessage(err)}): the apps in the apps folder are not looked for`);
      }
      for (const entry of catalog?.apps ?? []) consider(path.join(state.appsFolder, entry.folder), { id: entry.id, entry });
    }
    // 3. the app root of every module registered already
    for (const e of Object.values(snapshot.services)) {
      if (!e.module || !path.isAbsolute(e.module)) continue;
      const root = appRootOf(e.module);
      if (root) consider(root);
    }
    return { apps, watch };
  };

  const runOnce = async (complain: (m: string) => void): Promise<ManifestSyncResult> => {
    const snapshot = loadSettings(home);
    const state = loadState(home);
    const role: SyncRole = o.role ?? (state && ROLES.includes(state.role) ? state.role : roleOfLease(snapshot.lease));
    const { apps, watch } = findApps(complain, snapshot);

    const ids = apps.map((a) => a.id).sort().join(', ');
    if (ids !== lastApps) {
      log.info(ids ? `installed apps with a manifest: ${ids} (this machine is ${role})` : 'no installed app with a manifest found');
      lastApps = ids;
    }

    // what each manifest lists for this machine
    const listed = new Map<string, Listed[]>();
    for (const app of apps) {
      listed.set(app.id, servicesFor(app.manifest, role).map((s) => {
        const file = path.join(app.folder, ...s.module.split('/'));
        return { module: s.module, file, key: keyOf(file), ...(s.build?.length ? { build: s.build } : {}) };
      }));
    }

    // the modules not registered whose files are there are loaded once, to read their names (their start() is not called)
    const registered = new Set<string>();
    for (const e of Object.values(snapshot.services)) if (e.module) registered.add(keyOf(e.module));
    const defs = new Map<string, Def>();
    for (const list of listed.values()) {
      for (const m of list) {
        if (registered.has(m.key) || defs.has(m.key)) continue;
        let mtime: number;
        try { mtime = fs.statSync(m.file).mtimeMs; } catch { continue; }
        const failed = failedImports.get(m.key);
        if (failed && failed.mtime === mtime) { defs.set(m.key, { error: failed.error }); continue; }
        try {
          const def = definitionOf(await importModule(m.file));
          defs.set(m.key, { name: def.name, app: def.app, kind: def.kind });
          failedImports.delete(m.key);
        } catch (err) {
          const error = publicMessage(err);
          failedImports.set(m.key, { mtime, error });
          defs.set(m.key, { error });
        }
      }
    }

    // the changes, made on the settings as they are now (the CLI may have written since the snapshot) and written at once
    const s = loadSettings(home);
    const lines: string[] = [];
    let changed = false;
    const byPath = new Map<string, string>();
    for (const [name, e] of Object.entries(s.services)) if (e.module) byPath.set(keyOf(e.module), name);

    const pendingByApp = new Map<string, PendingModule[]>();
    for (const app of apps) {
      const list = listed.get(app.id) ?? [];
      const keys = new Set(list.map((m) => m.key));
      const pending: PendingModule[] = [];
      const pend = (m: Listed, why: 'missing' | 'error', error?: string, alreadyRegistered = false) => {
        pending.push({ app: app.id, folder: app.folder, module: m.module, why, ...(error ? { error } : {}), ...(m.build ? { build: m.build } : {}) });
        const steps = m.build?.map((b) => b.join(' ')).join(', then ');
        complain(why === 'missing'
          ? `${m.module} of ${app.id} is not there yet${steps ? ` (build it: ${steps}, in ${app.folder})` : ''}; ${alreadyRegistered ? 'it is registered, and starts once its file is there' : 'it is registered once its file is there'}`
          : `${m.module} of ${app.id} could not be loaded (${error}); it is registered once it loads`);
      };
      for (const m of list) {
        const present = fs.existsSync(m.file);
        const name = byPath.get(m.key);
        if (name) {
          const e = s.services[name];
          if (e.manifest !== app.id) {
            // registered by hand, listed by the manifest: taken over as it is, its switch untouched (found off: off by hand)
            e.manifest = app.id;
            if (!e.on) e.offByHand = true;
            changed = true;
            lines.push(`took over ${name} from the manifest of ${app.id}: it was registered by hand, it stays ${e.on ? 'on' : 'off'}`);
          } else if (e.gone) {
            delete e.gone;
            changed = true;
            if (!e.on && !e.offByHand) { e.on = true; lines.push(`${name} is in the manifest of ${app.id} again: switched on`); } else lines.push(`${name} is in the manifest of ${app.id} again${e.on ? '' : ', but stays off (switched off by hand)'}`);
          }
          if (!present) pend(m, 'missing', undefined, true);
          continue;
        }
        if (!present) { pend(m, 'missing'); continue; }
        const d = defs.get(m.key);
        if (!d) continue; // the settings changed since the snapshot: the next sync loads it
        if ('error' in d) { pend(m, 'error', d.error); continue; }
        if (s.services[d.name]) {
          complain(`${m.module} of ${app.id} defines the service ${d.name}, which is registered from another module already: left as it is`);
          continue;
        }
        s.services[d.name] = { module: m.file, app: d.app, kind: d.kind, on: true, manifest: app.id };
        byPath.set(m.key, d.name);
        changed = true;
        lines.push(`registered ${d.name} (${d.kind}, ${d.app}) from the manifest of ${app.id}, switched on`);
      }
      // gone: taken from the manifest's list since it was registered
      for (const [name, e] of Object.entries(s.services)) {
        if (e.manifest !== app.id || e.gone || !e.module || keys.has(keyOf(e.module))) continue;
        e.gone = true;
        changed = true;
        lines.push(`${name} is gone from the manifest of ${app.id}: ${e.on ? 'switched off' : 'it was off already'} (not deleted)`);
        e.on = false;
      }
      pendingByApp.set(app.id, pending);
    }

    // pending: replaced for each app whose manifest was read; a record of a folder that is gone is dropped
    const before = JSON.stringify(s.pending ?? []);
    const keep = (s.pending ?? []).filter((p) => !pendingByApp.has(p.app) && fs.existsSync(p.folder));
    const pending = [...keep, ...[...pendingByApp.values()].flat()].sort((a, b) => `${a.app}/${a.module}`.localeCompare(`${b.app}/${b.module}`));
    if (JSON.stringify(pending) !== before) {
      changed = true;
      if (pending.length) s.pending = pending; else delete s.pending;
    }

    // origins: the literal ones of each installed app's manifest, through the checks `origins add` makes
    const listedBy = new Map<string, string[]>();
    for (const app of apps) {
      for (const raw of app.origins) {
        if (typeof raw !== 'string') { complain(`an origin in the manifest of ${app.id} is not text: refused`); continue; }
        // an origin with a {placeholder} needs the setup's answer: not for the service to fill in
        if (placeholders(raw).length) continue;
        let origin: string;
        try { origin = normalizeOrigin(raw); } catch (err) {
          complain(`refused the origin ${JSON.stringify(raw)} of the manifest of ${app.id}: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        const by = listedBy.get(origin) ?? [];
        if (!by.includes(app.id)) by.push(app.id);
        listedBy.set(origin, by);
      }
    }
    for (const [origin, by] of listedBy) {
      if (s.originsOff?.includes(origin)) continue; // removed by hand
      if (s.origins.includes(origin)) {
        // one a sync added goes on to belong to an app that still lists it
        const from = s.originsFrom?.[origin];
        if (from && !by.includes(from)) { (s.originsFrom ??= {})[origin] = by[0]; changed = true; }
        continue;
      }
      s.origins.push(origin);
      (s.originsFrom ??= {})[origin] = by[0];
      changed = true;
      lines.push(`allowed the origin ${origin} from the manifest of ${by[0]}`);
    }
    const read = new Set(apps.map((a) => a.id));
    for (const [origin, from] of Object.entries(s.originsFrom ?? {})) {
      if (!read.has(from) || listedBy.has(origin)) continue;
      s.origins = s.origins.filter((x) => x !== origin);
      delete s.originsFrom?.[origin];
      changed = true;
      lines.push(`the origin ${origin} is gone from the manifest of ${from}: removed`);
    }
    if (s.originsFrom && !Object.keys(s.originsFrom).length) delete s.originsFrom;

    if (changed) {
      saveSettings(home, s);
      for (const l of lines) log.info(l);
    }
    return { changed, apps: apps.map((a) => a.id), watch };
  };

  return { run };
}
