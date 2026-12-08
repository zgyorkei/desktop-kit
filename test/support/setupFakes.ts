// Shared fakes for the setup program's tests: a recording runner (program + argv, never a shell), line collectors,
// temp folders, a fake Node.js with npm-cli.js beside it, a kit folder with the catalog, app folders with a manifest,
// and an exists() that only sees inside a test's own temp folder (so a walk up for .git never leaves it).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunOptions, RunResult, Runner } from '../../bin/setup/core.mjs';
import type { Health } from '../../bin/setup/health.mjs';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface Call { program: string; args: string[]; options: RunOptions }
export type Reply = (program: string, args: string[], options: RunOptions) => Partial<RunResult> | undefined;
export type FakeRunner = Runner & { calls: Call[] };

/** A runner that records every call and answers with reply() (exit 0 and no output when reply gives nothing). */
export function fakeRunner(reply: Reply = () => undefined): FakeRunner {
  const calls: Call[] = [];
  const run = ((program: string, args: string[], options: RunOptions = {}) => {
    calls.push({ program, args: [...args], options });
    const r = reply(program, args, options) ?? {};
    return Promise.resolve({ code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' });
  }) as FakeRunner;
  run.calls = calls;
  return run;
}

/** A line collector for out or err. */
export function lines() {
  const list: string[] = [];
  return { list, push: (l: string) => { list.push(l); }, text: () => list.join('\n') };
}

const dirs: string[] = [];
/** A new folder under os.tmpdir(), removed by cleanTemp(). */
export function tempDir(prefix = 'dk-setup-'): string {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}
export function cleanTemp(): void {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** A Node.js path (never run) with a real npm-cli.js beside it, so npm steps become node + npm-cli.js. */
export function fakeNode(base: string): string {
  const dir = path.join(base, 'node');
  mkdirSync(path.join(dir, 'node_modules', 'npm', 'bin'), { recursive: true });
  writeFileSync(path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  return path.join(dir, 'node.exe');
}
export const npmCli = (node: string): string => path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');

/** A kit folder: the real catalog and a built service CLI (dist/service/cli.js). */
export function makeKit(base: string): string {
  const kit = path.join(base, 'desktop-kit');
  mkdirSync(path.join(kit, 'catalog'), { recursive: true });
  copyFileSync(path.join(repoRoot, 'catalog', 'apps.json'), path.join(kit, 'catalog', 'apps.json'));
  mkdirSync(path.join(kit, 'dist', 'service'), { recursive: true });
  writeFileSync(path.join(kit, 'dist', 'service', 'cli.js'), '');
  return kit;
}

/** An app clone: a .git folder and, when given, its desktop-kit.app.json. */
export function makeApp(folder: string, manifest?: unknown): string {
  mkdirSync(path.join(folder, '.git'), { recursive: true });
  if (manifest !== undefined) writeFileSync(path.join(folder, 'desktop-kit.app.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return folder;
}

/** A file that stands for a downloaded key file (its content is never read by the setup). */
export function makeFile(file: string, content = '{}'): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** exists() that sees only real paths inside base, plus the extra paths given. */
export function within(base: string, extra: string[] = []): (p: string) => boolean {
  const root = path.resolve(base);
  const more = new Set(extra.map((p) => path.resolve(p).toLowerCase()));
  return (p: string) => {
    const r = path.resolve(p);
    return more.has(r.toLowerCase()) || ((r === root || r.startsWith(root + path.sep)) && existsSync(r));
  };
}

export const healthy: Health = { service: 'desktop-kit-service', version: '0.4.0', services: [{ name: 'rawe-ceek-daily', state: 'running' }] };
export const failing: Health = { service: 'desktop-kit-service', version: '0.4.0', services: [{ name: 'rawe-ceek-daily', state: 'failed', error: 'boom' }] };

/** A manifest like Rawe Ceek's: a lease with its key file, a plain optional, a secret and an optional secret. */
export const raweManifest = {
  schema: 1,
  app: 'rawe-ceek',
  name: 'Rawe Ceek',
  repo: 'https://github.com/zgyorkei/rawe_ceek.git',
  install: [['npm', 'ci']],
  services: [{ module: 'service/rawe-ceek-daily.mjs', leased: true }, { module: 'service/rawe-ceek-local.mjs' }],
  origins: ['https://rawe-ceek.vercel.app'],
  variables: [
    { name: 'RAWE_CEEK_FIREBASE_KEY_FILE', kind: 'keyfile' },
    { name: 'RAWE_CEEK_FIRESTORE_DATABASE', kind: 'plain', optional: true },
    { name: 'RAWE_CEEK_LOCAL_KEY', kind: 'secret' },
    { name: 'RAWE_CEEK_GEMINI_API_KEY', kind: 'secret', optional: true },
  ],
  lease: { app: 'rawe-ceek' },
};

/** A manifest like BrickBudget's: an asked site address used by a plain variable and an origin, a secret with a note. */
export const brickManifest = {
  schema: 1,
  app: 'brickbudget',
  name: 'BrickBudget',
  repo: 'https://github.com/zgyorkei/budget-tracker',
  ask: [{ id: 'site', label: 'The site address', kind: 'https', from: 'BRICKBUDGET_URL', default: 'https://brickbudget.gykovacszoltan.hu' }],
  install: [['npm', 'ci']],
  services: [
    { module: 'service/bt-shops.mjs' },
    { module: 'service/bt-prices.mjs', leased: true },
    { module: 'service/dist/bt-tray.mjs', roles: ['pc', 'solo'], build: [['npm', 'run', 'build:service']] },
  ],
  origins: ['{site}'],
  variables: [
    { name: 'BRICKBUDGET_URL', kind: 'plain', value: '{site}' },
    { name: 'BRICKBUDGET_CRON_SECRET', kind: 'secret', note: 'the same value as CRON_SECRET in Vercel' },
  ],
};

/** Secret values the tests put in an environment; none may show up in output, argv, setup.json or the log. */
export const SECRET_VALUES = ['local-secret-value-123', 'gemini-value-789', 'cron-secret-value-456'];
