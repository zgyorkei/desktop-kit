import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

// The two guards before an installer is made. The web build must not carry the builder's own keys, Google client ids
// or Firebase project: every install gets its own at run time. The package must not carry a secret file or a secret
// value: when one is found, the build is discarded before the installer exists.

/** A Google API key (Firebase's apiKey too). */
export const GOOGLE_API_KEY = /AIza[0-9A-Za-z_-]{35}/;
/** A Google OAuth client id. */
export const GOOGLE_CLIENT_ID = /[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com/;
/** A Google OAuth client secret. */
export const GOOGLE_CLIENT_SECRET = /GOCSPX-[0-9A-Za-z_-]+/;

/** Every file under a folder. */
export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** The values a web build must not hold, read from config files (Firebase's apiKey, projectId, appId) and named environment variables. */
export function forbiddenValuesFrom(o: { configFiles?: string[]; envNames?: string[]; env?: NodeJS.ProcessEnv; keys?: string[] }): string[] {
  const keys = o.keys ?? ['apiKey', 'projectId', 'appId'];
  const out = new Set<string>();
  for (const f of o.configFiles ?? []) {
    if (!existsSync(f)) continue;
    let cfg: Record<string, unknown>;
    try { cfg = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>; } catch { continue; }
    const fb = (cfg.firebase && typeof cfg.firebase === 'object' ? cfg.firebase : cfg) as Record<string, unknown>;
    for (const k of keys) if (typeof fb[k] === 'string' && fb[k]) out.add(fb[k] as string);
  }
  const env = o.env ?? process.env;
  for (const n of o.envNames ?? []) if (env[n]) out.add(env[n]!);
  return [...out];
}

/** The web build's files holding a Google API key, a client id or one of the forbidden values. */
export function webBuildLeaks(dir: string, forbidden: readonly string[] = []): string[] {
  const values = forbidden.filter((v) => v.length >= 4);
  return filesUnder(dir).filter((f) => {
    const text = readFileSync(f).toString('latin1');
    return GOOGLE_API_KEY.test(text) || GOOGLE_CLIENT_ID.test(text) || values.some((v) => text.includes(v));
  });
}

/** Throws, naming the files, when the web build holds what it must not. */
export function assertCleanWebBuild(dir: string, forbidden: readonly string[] = [], hint = 'Build it without the project built in.'): void {
  if (!existsSync(path.join(dir, 'index.html'))) throw new Error(`${dir} holds no web build (no index.html).`);
  const baked = webBuildLeaks(dir, forbidden);
  if (baked.length) {
    throw new Error(`The web build contains a key, a Google client id or a project it must not carry (${baked.map((f) => path.relative(dir, f)).join(', ')}). ${hint}`);
  }
}

/** The secret values in the app's secret files (Google API keys and OAuth client secrets), to look for in the package. */
export function secretValuesFrom(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!existsSync(f)) continue;
    const text = readFileSync(f, 'utf8');
    for (const re of [GOOGLE_API_KEY, GOOGLE_CLIENT_SECRET]) for (const m of text.matchAll(new RegExp(re.source, 'g'))) out.add(m[0]);
  }
  return [...out];
}

export interface PackageCheck {
  /** electron-builder's appOutDir (win-unpacked). */
  appOutDir: string;
  /** The files in app.asar (@electron/asar listPackage). */
  listAsar: (asarPath: string) => string[];
  /** File names that are never packaged (.env, oauth-client.json, app-config.json, google-session.bin). */
  secretNames: readonly string[];
  /** Values that must appear nowhere in app.asar or the unpacked files. */
  secretValues: readonly string[];
}

/** What leaked into the package: secret files by name (inside app.asar and in resources), and secret values. */
export function packageLeaks(c: PackageCheck): string[] {
  const resources = path.join(c.appOutDir, 'resources');
  const asar = path.join(resources, 'app.asar');
  const named = (f: string) => c.secretNames.includes(path.basename(f.replace(/\\/g, '/')));
  const inAsar = existsSync(asar) ? c.listAsar(asar).filter(named).map((f) => `app.asar${f.startsWith('/') || f.startsWith('\\') ? '' : '/'}${f.replace(/\\/g, '/')}`) : [];
  const loose = filesUnder(resources).filter((f) => f !== asar && named(f)).map((f) => path.relative(c.appOutDir, f).replace(/\\/g, '/'));
  const values = c.secretValues.filter((v) => v.length >= 8);
  const scanned = [asar, ...filesUnder(path.join(resources, 'app.asar.unpacked'))].filter((f) => existsSync(f));
  const withValue = values.length ? scanned.filter((f) => { const t = readFileSync(f).toString('latin1'); return values.some((v) => t.includes(v)); })
    .map((f) => `${path.relative(c.appOutDir, f).replace(/\\/g, '/')} (a secret value)`) : [];
  return [...inAsar, ...loose, ...withValue];
}

/** Fails the build when a secret reached the package, and discards the build first. */
export function assertNoSecrets(c: PackageCheck): void {
  const leaked = packageLeaks(c);
  if (!leaked.length) return;
  rmSync(c.appOutDir, { recursive: true, force: true });
  throw new Error(`Secrets found in the package (${leaked.join(', ')}); build discarded.`);
}

/** The stub's version: electron-winstaller (Squirrel) vendors 7-Zip 16.04, so it is replaced by this stub. */
export const SQUIRREL_STUB_VERSION = '0.0.0-stub';

/** Throws when the real electron-winstaller is installed in the app (its 7-Zip 16.04 in node_modules). */
export function assertSquirrelStubbed(projectDir: string): void {
  const p = path.join(projectDir, 'node_modules', 'electron-winstaller', 'package.json');
  if (!existsSync(p)) return;
  const version = (JSON.parse(readFileSync(p, 'utf8')) as { version?: string }).version;
  if (version !== SQUIRREL_STUB_VERSION) {
    throw new Error(`electron-winstaller ${version ?? '(unknown)'} is installed: it vendors 7-Zip 16.04. Point the app's overrides at desktop-kit's stub (see desktop-kit's README, Packaging) and reinstall.`);
  }
}
