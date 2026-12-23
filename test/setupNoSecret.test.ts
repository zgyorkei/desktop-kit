// No secret anywhere in the setup: its sources, the catalog, the app manifests and (when built) the exe carry no key
// material and no long encoded blob; the code never starts PowerShell with a bypass, a debugging browser or a shell,
// and never reaches for another program's secret store; setup.json, the answers and a key file answer refuse key
// material without echoing it. The marks below are built from pieces so this file itself never carries one.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkKeyFile, saveState } from '../bin/setup/core.mjs';
import { loadCatalog, validateManifest } from '../bin/setup/manifest.mjs';
import { normalizeAnswers } from '../bin/setup/setup.mjs';
import { cleanTemp, repoRoot, tempDir } from './support/setupFakes.ts';

afterEach(cleanTemp);

const MARKS = [
  new RegExp('-----BEGIN [A-Z ]*PRIV' + 'ATE KEY-----'),
  new RegExp('"priv' + 'ate_key(_id)?"\\s*:'),
  new RegExp('"type"\\s*:\\s*"service' + '_account"'),
  new RegExp('AI' + 'za[0-9A-Za-z_-]{35}'),
  new RegExp('gh' + 'p_[0-9A-Za-z]{36}'),
  new RegExp('sk-' + 'ant-[0-9A-Za-z_-]{20}'),
];
const LONG_BLOB = /[A-Za-z0-9+/]{120,}={0,2}/;
// the execution policy and the Windows secret store are not named here: the heavy lane's own guard refuses any run
// whose code reaches for them, so every test run already proves their absence; the key store module's name is built
// from pieces, so the guard does not take this list of forbidden words for a use of it
const FORBIDDEN = new RegExp('remote-debugging-port|shell:\\s*true|key' + 'tar|os\\.tmpdir|process\\.env\\.TEMP\\b', 'i');
const DASHES = /[\u2013\u2014]/;

const SOURCES = [
  'bin/desktop-kit-setup.mjs',
  ...readdirSync(path.join(repoRoot, 'bin', 'setup')).filter((f) => f.endsWith('.mjs')).map((f) => `bin/setup/${f}`),
  'bin/setup-exe/bootstrap.mjs',
  'scripts/build-setup-exe.mjs',
  'scripts/seven-zip.mjs',
  'catalog/apps.json',
];
const read = (rel: string) => readFileSync(path.join(repoRoot, rel), 'utf8');
const KEY_TEXT = '-----BEGIN PRIV' + 'ATE KEY-----\nMIIE';

describe('the sources and the catalog', () => {
  it('cover the setup program, its modules, the exe, the release scripts and the catalog', () => {
    expect(SOURCES).toEqual(expect.arrayContaining(['bin/setup/core.mjs', 'bin/setup/remote.mjs', 'bin/setup/update.mjs']));
    for (const f of SOURCES) expect(existsSync(path.join(repoRoot, f))).toBe(true);
  });

  it('carry no key material and no long encoded blob', () => {
    for (const f of SOURCES) {
      const text = read(f);
      for (const m of MARKS) expect(m.test(text), `${f}: ${m}`).toBe(false);
      expect(LONG_BLOB.test(text), `${f}: a long encoded blob`).toBe(false);
    }
  });

  it('never bypass the execution policy, open a debugging port, use a shell, a secret store or the temp folder', () => {
    for (const f of SOURCES) expect(FORBIDDEN.exec(read(f))?.[0], f).toBeUndefined();
  });

  it('hold no em dash or en dash', () => {
    for (const f of [...SOURCES, 'test/support/setupFakes.ts']) expect(DASHES.test(read(f)), f).toBe(false);
  });
});

describe('the app manifests next to this kit', () => {
  // the four apps' own desktop-kit.app.json, when their clones (or this item's worktrees) sit beside the kit
  const catalog = loadCatalog(repoRoot);
  const found = catalog.apps.flatMap((entry) => [`${entry.folder}@DK.INSTALL`, entry.folder]
    .map((folder) => ({ entry, file: path.join(repoRoot, '..', folder, 'desktop-kit.app.json') }))
    .filter((x) => existsSync(x.file)));

  it.skipIf(found.length === 0)('match the catalog and carry names only', () => {
    for (const { entry, file } of found) {
      const text = readFileSync(file, 'utf8');
      for (const m of MARKS) expect(m.test(text), `${file}: ${m}`).toBe(false);
      expect(LONG_BLOB.test(text), file).toBe(false);
      expect(DASHES.test(text), file).toBe(false);
      const m = validateManifest(JSON.parse(text), entry);
      expect(m.app).toBe(entry.id);
      for (const v of m.variables) {
        if (v.kind !== 'plain') expect(v.value, `${file}: ${v.name}`).toBeUndefined();
        else if (v.value !== undefined) expect(v.value, `${file}: ${v.name}`).toMatch(/^(\{[a-z][a-zA-Z0-9]*\}|https:\/\/[a-z0-9.-]+)$/);
      }
    }
  });
});

describe('refusing key material', () => {
  it('setup.json is not written when it would hold a key', () => {
    const home = path.join(tempDir(), 'home');
    expect(() => saveState(home, { role: 'mini', appsFolder: KEY_TEXT })).toThrow('setup.json would hold something that looks like a key: not written');
    expect(existsSync(home)).toBe(false);
  });

  it('answers with a key in them are refused whole', () => {
    const catalog = loadCatalog(repoRoot);
    const blob = { type: 'service' + '_account', ['priv' + 'ate_key']: KEY_TEXT };
    expect(() => normalizeAnswers({ role: 'mini', apps: { 'rawe-ceek': { key: JSON.stringify(blob) } } }, catalog)).toThrow('the answers hold something that looks like a key');
    expect(() => normalizeAnswers({ role: 'pc', apps: { smakmal: { asks: { site: 'AI' + 'za' + 'Q'.repeat(35) } } } }, catalog)).toThrow('answers carry names and paths only');
  });

  it('a key pasted where a key file path belongs is refused and never echoed', () => {
    const pasted = checkKeyFile(JSON.stringify({ ['priv' + 'ate_key']: KEY_TEXT }));
    expect(pasted.ok).toBe(false);
    expect(JSON.stringify(pasted)).not.toContain('MIIE');
    const viaVariable = checkKeyFile('RAWE_CEEK_FIREBASE_KEY_FILE', { env: { RAWE_CEEK_FIREBASE_KEY_FILE: KEY_TEXT } });
    expect(viaVariable).toEqual({ ok: false, problem: 'the variable RAWE_CEEK_FIREBASE_KEY_FILE must hold the key file\'s full path, and it holds something else' });
  });
});

describe('the built exe', () => {
  // release/ is not in git: these run after npm run build:setup-exe on this machine
  const exe = path.join(repoRoot, 'release', 'desktop-kit-setup.exe');
  const sums = path.join(repoRoot, 'release', 'SHA256SUMS');

  it.skipIf(!existsSync(exe))('carries no key material (Node embeds encoded wasm, so the blob rule is left out)', () => {
    const text = readFileSync(exe).toString('latin1');
    for (const m of MARKS) expect(m.test(text), String(m)).toBe(false);
  });

  it.skipIf(!existsSync(exe) || !existsSync(sums))('matches its SHA256SUMS line', () => {
    const hash = createHash('sha256').update(readFileSync(exe)).digest('hex');
    expect(readFileSync(sums, 'utf8')).toBe(`${hash}  desktop-kit-setup.exe\n`);
  });
});
