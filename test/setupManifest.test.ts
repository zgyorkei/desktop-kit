// The catalog (catalog/apps.json) and the app manifests (desktop-kit.app.json): what is accepted, what is refused,
// and that both carry names only.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fillTemplate, loadCatalog, manifestFromGit, placeholders, readManifest, sameRepo, servicesFor, validateCatalog, validateManifest,
} from '../bin/setup/manifest.mjs';
import type { CatalogEntry } from '../bin/setup/manifest.mjs';
import { brickManifest, cleanTemp, fakeRunner, makeApp, raweManifest, repoRoot, tempDir } from './support/setupFakes.ts';

afterEach(cleanTemp);

const catalog = loadCatalog(repoRoot);
const entry = (id: string): CatalogEntry => {
  const e = catalog.apps.find((a) => a.id === id);
  if (!e) throw new Error(`no ${id} in the catalog`);
  return e;
};
const problemsOf = (raw: unknown, e?: CatalogEntry): string => {
  try { validateManifest(raw, e); return ''; } catch (x) { return x instanceof Error ? x.message : String(x); }
};

describe('the catalog', () => {
  it('lists the four apps with https repositories and plain folder names', () => {
    expect(catalog.apps.map((a) => a.id)).toEqual(['rawe-ceek', 'brickbudget', 'smakmal', 'lego-tracker']);
    for (const a of catalog.apps) {
      expect(a.repo.startsWith('https://github.com/')).toBe(true);
      expect(a.folder).toMatch(/^[a-z0-9_-]+$/);
    }
    expect(entry('lego-tracker').name).toBe('Brick Tracker');
    expect(entry('brickbudget').folder).toBe('budget-tracker');
  });

  it('carries names only: no key, no secret, no variable value', () => {
    const text = readFileSync(path.join(repoRoot, 'catalog', 'apps.json'), 'utf8');
    expect(text).not.toMatch(/[A-Z][A-Z0-9]*_(KEY|SECRET|TOKEN)\b/);
    expect(Object.keys(JSON.parse(text) as Record<string, unknown>)).toEqual(['schema', 'about', 'apps']);
  });

  it('refuses a wrong schema, an empty list, bad ids, twins, http and folder paths', () => {
    expect(() => validateCatalog({ schema: 2, apps: [] })).toThrow('the catalog is not schema 1');
    expect(() => validateCatalog({ schema: 1, apps: [] })).toThrow('the catalog lists no apps');
    const bad = {
      schema: 1,
      apps: [
        { id: 'Rawe', name: 'x', repo: 'https://a/b', folder: 'a' },
        { id: 'ok', name: 'x', repo: 'https://a/b', folder: 'a' },
        { id: 'ok', name: '', repo: 'http://a/b', folder: '..\\up' },
      ],
    };
    let message = '';
    try { validateCatalog(bad); } catch (e) { message = e instanceof Error ? e.message : String(e); }
    expect(message).toContain('catalog app 1: id "Rawe" is not an app name');
    expect(message).toContain('catalog app 3: id ok is listed twice');
    expect(message).toContain('catalog app 3: no name');
    expect(message).toContain('catalog app 3: repo must be an https address');
    expect(message).toContain('catalog app 3: folder must be a plain folder name');
  });

  it('refuses a catalog that holds key material', () => {
    const mark = '-----BEGIN PRIV' + 'ATE KEY-----';
    expect(() => validateCatalog({ schema: 1, apps: [{ id: 'a', name: mark, repo: 'https://x/y', folder: 'a' }] })).toThrow('the catalog holds something that looks like a key');
  });

  it('loadCatalog names the file it could not read', () => {
    const kit = tempDir();
    expect(() => loadCatalog(kit)).toThrow(/apps\.json could not be read/);
  });
});

describe('a manifest', () => {
  it('is normalized: asks get a kind, variables get optional, a module gets forward slashes', () => {
    const m = validateManifest({ ...raweManifest, services: [{ module: 'service\\rawe-ceek-daily.mjs', leased: true }] }, entry('rawe-ceek'));
    expect(m.services[0]).toEqual({ module: 'service/rawe-ceek-daily.mjs', leased: true });
    expect(m.variables.find((v) => v.name === 'RAWE_CEEK_LOCAL_KEY')).toEqual({ name: 'RAWE_CEEK_LOCAL_KEY', kind: 'secret', optional: false });
    expect(m.lease).toEqual({ app: 'rawe-ceek' });
    const b = validateManifest(brickManifest, entry('brickbudget'));
    expect(b.ask[0]).toMatchObject({ id: 'site', kind: 'https', from: 'BRICKBUDGET_URL', optional: false });
    expect(b.variables[1]).toMatchObject({ kind: 'secret', note: 'the same value as CRON_SECRET in Vercel' });
  });

  it('matches the catalog entry loosely (.git, case, a trailing slash) and refuses another app or repository', () => {
    expect(sameRepo('https://github.com/zgyorkei/budget-tracker', 'https://GitHub.com/zgyorkei/budget-tracker.git/')).toBe(true);
    expect(problemsOf(brickManifest, entry('brickbudget'))).toBe('');
    const p = problemsOf({ ...brickManifest, app: 'smakmal', repo: 'https://github.com/someone/else' }, entry('brickbudget'));
    expect(p).toContain('app is "smakmal", the catalog calls it brickbudget');
    expect(p).toContain('repo https://github.com/someone/else is not the catalog\'s https://github.com/zgyorkei/budget-tracker.git');
  });

  it('lets only npm run, with no shell character in an argument', () => {
    expect(problemsOf({ ...raweManifest, install: [['powershell', '-Command', 'x']] })).toContain('install step 1: only npm may run, not "powershell"');
    expect(problemsOf({ ...raweManifest, install: [['npm', 'ci', '&&', 'calc']] })).toContain('install step 1: an argument holds a shell character');
    expect(problemsOf({ ...raweManifest, install: [['npm', 'run', '%COMSPEC%']] })).toContain('an argument holds a shell character');
    expect(problemsOf({ ...raweManifest, services: [{ module: 'a.mjs', build: [['cmd', '/c', 'x']] }] })).toContain('build step 1: only npm may run, not "cmd"');
  });

  it('refuses a value for a secret or a key file variable', () => {
    expect(problemsOf({ ...raweManifest, variables: [{ name: 'RAWE_CEEK_LOCAL_KEY', kind: 'secret', value: 'x' }] })).toContain('variable RAWE_CEEK_LOCAL_KEY: a secret variable never has a value in the manifest');
    expect(problemsOf({ ...raweManifest, variables: [{ name: 'RAWE_CEEK_FIREBASE_KEY_FILE', kind: 'keyfile', value: 'C:\\k.json' }] })).toContain('a keyfile variable never has a value in the manifest');
  });

  it('needs a lease for a key file variable and checks the lease ids', () => {
    expect(problemsOf({ ...raweManifest, lease: undefined })).toContain('a keyfile variable needs a lease');
    expect(problemsOf({ ...raweManifest, lease: { app: 'rawe-ceek', project: 'X' } })).toContain('lease project "X" is not a valid id');
    expect(problemsOf({ ...raweManifest, lease: { app: 'rawe-ceek', database: '{database}' } })).toContain('lease database uses {database}, which no ask gives');
  });

  it('checks origins, placeholders, modules and roles', () => {
    expect(problemsOf({ ...raweManifest, origins: ['http://x.example'] })).toContain('origin http://x.example must be https://host');
    expect(problemsOf({ ...raweManifest, origins: ['https://x.example/path'] })).toContain('must be https://host');
    expect(problemsOf({ ...raweManifest, origins: ['{site}'] })).toContain('origin {site} uses {site}, which no ask gives');
    expect(problemsOf({ ...raweManifest, services: [{ module: '../other/x.mjs' }] })).toContain('the module must be a .mjs or .js path inside the app');
    expect(problemsOf({ ...raweManifest, services: [{ module: 'C:/x.mjs' }] })).toContain('the module must be a .mjs or .js path inside the app');
    expect(problemsOf({ ...raweManifest, services: [{ module: 'x.ps1' }] })).toContain('the module must be a .mjs or .js path inside the app');
    expect(problemsOf({ ...raweManifest, services: [{ module: 'x.mjs', roles: ['laptop'] }] })).toContain('roles must be some of mini, pc, solo');
    expect(problemsOf({ ...raweManifest, schema: 2 })).toContain('schema must be 1, not 2');
    expect(problemsOf([])).toBe('the manifest is not a JSON object');
  });

  it('refuses a manifest that holds key material, whatever the field', () => {
    const marks: Record<string, string>[] = [
      { ['priv' + 'ate_key']: 'x' },
      { name: 'AI' + 'za' + 'B'.repeat(35) },
      { type: 'service' + '_account' },
      { name: '-----BEGIN PRIV' + 'ATE KEY-----' },
    ];
    for (const mark of marks) {
      expect(problemsOf({ ...raweManifest, ...mark })).toBe('the manifest holds something that looks like a key: a manifest carries names only');
    }
  });
});

describe('reading a manifest', () => {
  it('readManifest: null without the file, the checked manifest with it, the file named on a problem', () => {
    const base = tempDir();
    const none = makeApp(path.join(base, 'none'));
    expect(readManifest(none, entry('rawe-ceek'))).toBeNull();
    const rawe = makeApp(path.join(base, 'rawe'), raweManifest);
    expect(readManifest(rawe, entry('rawe-ceek'))?.app).toBe('rawe-ceek');
    const broken = makeApp(path.join(base, 'broken'));
    writeFileSync(path.join(broken, 'desktop-kit.app.json'), '{ not json');
    expect(() => readManifest(broken)).toThrow(/desktop-kit\.app\.json is not valid JSON/);
    const wrong = makeApp(path.join(base, 'wrong'), { ...raweManifest, install: [['git', 'pull']] });
    expect(() => readManifest(wrong)).toThrow(/desktop-kit\.app\.json:\ninstall step 1: only npm may run/);
  });

  it('manifestFromGit: origin/HEAD first, then origin/main, through git show (program + argv)', async () => {
    const run = fakeRunner((program, args) => (args.includes('origin/HEAD:desktop-kit.app.json') ? { code: 128 } : { stdout: JSON.stringify(brickManifest) }));
    const m = await manifestFromGit('C:\\apps\\budget-tracker', entry('brickbudget'), run);
    expect(m?.app).toBe('brickbudget');
    expect(run.calls.map((c) => [c.program, ...c.args])).toEqual([
      ['git', '-C', 'C:\\apps\\budget-tracker', 'show', 'origin/HEAD:desktop-kit.app.json'],
      ['git', '-C', 'C:\\apps\\budget-tracker', 'show', 'origin/main:desktop-kit.app.json'],
    ]);
    const nothing = fakeRunner(() => ({ code: 128 }));
    expect(await manifestFromGit('C:\\apps\\x', undefined, nothing)).toBeNull();
  });

  it('servicesFor keeps a service without roles and drops one not for the role', () => {
    const b = validateManifest(brickManifest);
    expect(servicesFor(b, 'mini').map((s) => s.module)).toEqual(['service/bt-shops.mjs', 'service/bt-prices.mjs']);
    expect(servicesFor(b, 'pc').map((s) => s.module)).toContain('service/dist/bt-tray.mjs');
  });

  it('fills {placeholders} and refuses a missing answer', () => {
    expect(placeholders('{site}/x/{db}')).toEqual(['site', 'db']);
    expect(fillTemplate('{site}', { site: 'https://a.example' })).toBe('https://a.example');
    expect(() => fillTemplate('{site}', {})).toThrow('no answer for {site}');
    expect(() => fillTemplate('{site}', { site: '' })).toThrow('no answer for {site}');
  });
});
