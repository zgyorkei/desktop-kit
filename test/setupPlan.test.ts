// The setup program's plan per role, its variable rules (setx only for plain values and key file paths, a secret only
// checked), the key file checks, the user variable helpers, the command line and the guided setup end to end with a
// fake runner (answers file and questions).
import fs, { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main, parseArgs } from '../bin/desktop-kit-setup.mjs';
import {
  checkKeyFile, keyVariableOf, leaseKeyFile, looksLikeKeyMaterial, parseRegQuery, readUserVariable, repositoryOf, setupLogFile,
  setxArgs, updateTaskArgs,
} from '../bin/setup/core.mjs';
import type { KeyCheck, Role } from '../bin/setup/core.mjs';
import { NO_PROMPT } from '../bin/setup/access.mjs';
import { validateManifest } from '../bin/setup/manifest.mjs';
import { buildPlan, commandLine, describePlan, secretLine } from '../bin/setup/plan.mjs';
import type { PlanApp, PlanInput } from '../bin/setup/plan.mjs';
import { normalizeAnswers, runSetup } from '../bin/setup/setup.mjs';
import type { SetupIo } from '../bin/setup/setup.mjs';
import { loadCatalog } from '../bin/setup/manifest.mjs';
import {
  SECRET_VALUES, brickManifest, cleanTemp, failing, fakeNode, fakeRunner, healthy, lines, makeApp, makeFile, makeKit, npmCli,
  raweManifest, repoRoot, tempDir, within,
} from './support/setupFakes.ts';
import type { Reply } from './support/setupFakes.ts';

afterEach(cleanTemp);

const KIT = 'C:\\desktop-kit';
const HOME = 'C:\\Users\\me\\AppData\\Local\\desktop-kit\\service';
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const RAWE = 'C:\\apps\\rawe_ceek';
const BRICK = 'C:\\apps\\budget-tracker';
const rawe = validateManifest(raweManifest);
const brick = validateManifest(brickManifest);
const svc = (...a: string[]) => ['node', path.join(KIT, 'bin', 'desktop-kit-service.mjs'), ...a];
const raweApp = (over: Partial<PlanApp> = {}): PlanApp => ({ id: 'rawe-ceek', name: 'Rawe Ceek', folder: RAWE, exists: true, manifest: rawe, asks: {}, values: {}, key: 'C:\\keys\\rawe.json', ...over });
const brickApp = (over: Partial<PlanApp> = {}): PlanApp => ({ id: 'brickbudget', name: 'BrickBudget', folder: BRICK, exists: true, manifest: brick, asks: { site: 'https://brickbudget.gykovacszoltan.hu' }, values: {}, ...over });
const input = (role: Role, over: Partial<PlanInput> = {}): PlanInput => ({
  role, kitDir: KIT, node: NODE, home: HOME,
  kit: { track: 'tag', current: 'v0.3.0', target: 'v0.4.0', built: true, fromExe: false },
  apps: [raweApp(), brickApp()],
  known: { RAWE_CEEK_LOCAL_KEY: true, RAWE_CEEK_GEMINI_API_KEY: false, BRICKBUDGET_CRON_SECRET: false },
  ...over,
});
const argvOf = (p: { steps: { program: string; args: string[] }[] }) => p.steps.map((s) => [s.program, ...s.args]);
const SHELLS = /^(cmd|powershell|pwsh|bash|sh|wsl)(\.exe)?$/i;

describe('the plan per role', () => {
  it('the mini PC: the kit to its tag, the apps, the services, the lease as preferred holder, tray off, the daily update', () => {
    const plan = buildPlan(input('mini'));
    expect(argvOf(plan)).toEqual([
      ['git', '-C', KIT, 'checkout', '--quiet', 'v0.4.0'],
      ['npm', 'ci'],
      ['npm', 'run', 'build'],
      ['git', '-C', RAWE, 'pull', '--ff-only'],
      ['npm', 'ci'],
      ['git', '-C', BRICK, 'pull', '--ff-only'],
      ['npm', 'ci'],
      svc('services', 'add', path.join(RAWE, 'service', 'rawe-ceek-daily.mjs'), '--on'),
      svc('services', 'add', path.join(RAWE, 'service', 'rawe-ceek-local.mjs'), '--on'),
      svc('origins', 'add', 'https://rawe-ceek.vercel.app'),
      svc('services', 'add', path.join(BRICK, 'service', 'bt-shops.mjs'), '--on'),
      svc('services', 'add', path.join(BRICK, 'service', 'bt-prices.mjs'), '--on'),
      svc('origins', 'add', 'https://brickbudget.gykovacszoltan.hu'),
      svc('lease', 'firestore'),
      svc('lease', 'app', 'add', 'rawe-ceek', 'C:\\keys\\rawe.json'),
      svc('lease', 'preferred', 'on'),
      svc('tray', 'off'),
      svc('autostart', 'on'),
      ['schtasks.exe', '/Create', '/F', '/SC', 'DAILY', '/ST', '04:00', '/TN', 'desktop-kit update', '/TR', `"${NODE}" "${KIT}\\bin\\desktop-kit-setup.mjs" update --auto`],
      ['setx', 'RAWE_CEEK_FIREBASE_KEY_FILE', leaseKeyFile(HOME, 'rawe-ceek')],
      ['setx', 'BRICKBUDGET_URL', 'https://brickbudget.gykovacszoltan.hu'],
    ]);
    expect(plan.steps.filter((s) => s.program === 'npm').map((s) => s.cwd)).toEqual([KIT, KIT, RAWE, BRICK]);
    expect(plan.warnings).toContain('BrickBudget: bt-tray.mjs is not for the mini PC (only pc, solo), so it is left out');
    expect(plan.start).toBe(false);
    expect(plan.blocking).toEqual(['RAWE_CEEK_FIREBASE_KEY_FILE', 'BRICKBUDGET_URL', 'BRICKBUDGET_CRON_SECRET']);
  });

  it('the mini PC keeps the tray off even when the answers say on, and takes another quiet hour', () => {
    const plan = buildPlan(input('mini', { tray: true, quietHour: '03:30' }));
    expect(argvOf(plan)).toContainEqual(svc('tray', 'off'));
    expect(plan.steps.find((s) => s.program === 'schtasks.exe')?.args).toContain('03:30');
  });

  it('my own PC: the kit follows its branch, the own-PC services are built, the tray on, no update task', () => {
    const plan = buildPlan(input('pc', { kit: { track: 'branch', current: 'main (abc1234)', built: true } }));
    const argv = argvOf(plan);
    expect(argv.slice(0, 3)).toEqual([['git', '-C', KIT, 'pull', '--ff-only'], ['npm', 'ci'], ['npm', 'run', 'build']]);
    expect(argv).toContainEqual(['npm', 'run', 'build:service']);
    expect(argv).toContainEqual(svc('services', 'add', path.join(BRICK, 'service', 'dist', 'bt-tray.mjs'), '--on'));
    expect(argv).toContainEqual(svc('tray', 'on'));
    expect(argv).not.toContainEqual(svc('lease', 'preferred', 'on'));
    expect(argv.some((a) => a.includes('/Create'))).toBe(false);
    const remove = plan.steps.find((s) => s.program === 'schtasks.exe');
    expect(remove).toMatchObject({ args: ['/Delete', '/F', '/TN', 'desktop-kit update'], allowFail: true });
  });

  it('solo: the lease solo with its warning, no key needed, the tray as answered', () => {
    const plan = buildPlan(input('solo', { tray: false }));
    const argv = argvOf(plan);
    expect(argv).toContainEqual(svc('lease', 'solo'));
    expect(argv).not.toContainEqual(svc('lease', 'firestore'));
    expect(argv.some((a) => a.includes('app') && a.includes('add'))).toBe(false);
    expect(argv).toContainEqual(svc('tray', 'off'));
    expect(plan.warnings.some((w) => w.startsWith('solo: if a second machine is also on solo'))).toBe(true);
  });

  it('solo copies no key: the key file variable points at the file given, and no step copies a key', () => {
    const solo = buildPlan(input('solo'));
    expect(solo.steps.some((s) => s.copiesKey !== undefined)).toBe(false);
    expect(solo.steps.filter((s) => s.program === 'setx' && s.args[0] === 'RAWE_CEEK_FIREBASE_KEY_FILE').map((s) => s.args)).toEqual([['RAWE_CEEK_FIREBASE_KEY_FILE', 'C:\\keys\\rawe.json']]);
    expect(solo.variables.find((v) => v.name === 'RAWE_CEEK_FIREBASE_KEY_FILE')).toMatchObject({ action: 'set', value: 'C:\\keys\\rawe.json' });
    // the mini PC's 'lease app add' step copies the key into the profile, and the variable points at that copy
    const mini = buildPlan(input('mini'));
    expect(mini.steps.filter((s) => s.copiesKey !== undefined).map((s) => [s.app, s.copiesKey])).toEqual([['rawe-ceek', 'C:\\keys\\rawe.json']]);
    expect(mini.variables.find((v) => v.name === 'RAWE_CEEK_FIREBASE_KEY_FILE')).toMatchObject({ action: 'set', value: leaseKeyFile(HOME, 'rawe-ceek') });
  });

  it('runs no shell: every step is git, npm, node, setx or schtasks.exe with its arguments', () => {
    for (const role of ['mini', 'pc', 'solo'] as const) {
      for (const s of buildPlan(input(role)).steps) {
        expect(s.program).not.toMatch(SHELLS);
        expect(['git', 'npm', 'node', 'setx', 'schtasks.exe']).toContain(s.program);
        expect(Array.isArray(s.args)).toBe(true);
      }
    }
  });
});

// DK.MINIPC.LEGO-LEASE-DATABASE: Brick Tracker's data is in a named Firestore database, so its lease names the database
// as an ask's {placeholder}, and the plan fills it into 'lease app add ... --database' (without it the lease reads
// "(default)" and Firestore answers 404). The ids here are made up.
describe('a lease that names its database', () => {
  const legoManifest = validateManifest({
    schema: 1,
    app: 'lego-tracker',
    name: 'Brick Tracker',
    repo: 'https://github.com/zgyorkei/lego-tracker.git',
    ask: [{ id: 'database', label: 'The Firestore database', kind: 'database', from: 'BRICK_TRACKER_FIRESTORE_DATABASE' }],
    install: [['npm', 'ci']],
    services: [{ module: 'service/prices.mjs', leased: true }],
    variables: [
      { name: 'BRICK_TRACKER_FIRESTORE_KEY_FILE', kind: 'keyfile' },
      { name: 'BRICK_TRACKER_FIRESTORE_DATABASE', kind: 'plain', value: '{database}' },
    ],
    lease: { app: 'lego-tracker', project: 'lego-project-1', database: '{database}' },
  });
  const legoApp = (over: Partial<PlanApp> = {}): PlanApp => ({
    id: 'lego-tracker', name: 'Brick Tracker', folder: 'C:\\apps\\lego-tracker', exists: true, manifest: legoManifest, asks: { database: 'lego-db' }, values: {}, key: 'C:\\keys\\lego.json', ...over,
  });
  const leaseAdd = (p: { steps: { program: string; args: string[] }[] }) => p.steps.filter((s) => s.args.includes('app') && s.args.includes('add')).map((s) => s.args.slice(1));

  it('fills {database} from the answer into lease app add, after --project', () => {
    const plan = buildPlan(input('mini', { apps: [legoApp()] }));
    expect(leaseAdd(plan)).toEqual([['lease', 'app', 'add', 'lego-tracker', 'C:\\keys\\lego.json', '--project', 'lego-project-1', '--database', 'lego-db']]);
    expect(plan.steps.find((s) => s.args.includes('--database'))?.copiesKey).toBe('C:\\keys\\lego.json');
    // the same answer fills the plain variable, so the lease and the service read one database
    expect(plan.variables.find((v) => v.name === 'BRICK_TRACKER_FIRESTORE_DATABASE')).toMatchObject({ action: 'set', value: 'lego-db' });
  });

  it('with the key already in the profile the step has no path and still names project and database', () => {
    const plan = buildPlan(input('mini', { apps: [legoApp({ key: 'profile' })] }));
    expect(leaseAdd(plan)).toEqual([['lease', 'app', 'add', 'lego-tracker', '--project', 'lego-project-1', '--database', 'lego-db']]);
    expect(plan.steps.some((s) => s.copiesKey !== undefined)).toBe(false);
  });

  it('without an answer the lease is not added with the wrong database: a warning, no step', () => {
    const plan = buildPlan(input('mini', { apps: [legoApp({ asks: {} })] }));
    expect(leaseAdd(plan)).toEqual([]);
    expect(plan.warnings).toContain('Brick Tracker: no answer for {database}, so its lease is not set');
  });

  it('solo adds no lease entry, so no step names a database there', () => {
    expect(leaseAdd(buildPlan(input('solo', { apps: [legoApp()] })))).toEqual([]);
  });
});

describe('the variables', () => {
  it('setx only for plain values and key file paths; a secret is only checked, never set', () => {
    const plan = buildPlan(input('mini'));
    const setx = plan.steps.filter((s) => s.program === 'setx').map((s) => s.args[0]);
    expect(setx).toEqual(['RAWE_CEEK_FIREBASE_KEY_FILE', 'BRICKBUDGET_URL']);
    const byName = Object.fromEntries(plan.variables.map((v) => [v.name, v.action]));
    expect(byName).toEqual({
      RAWE_CEEK_FIREBASE_KEY_FILE: 'set',
      RAWE_CEEK_FIRESTORE_DATABASE: 'optional-missing',
      RAWE_CEEK_LOCAL_KEY: 'present',
      RAWE_CEEK_GEMINI_API_KEY: 'optional-missing',
      BRICKBUDGET_URL: 'set',
      BRICKBUDGET_CRON_SECRET: 'missing',
    });
    for (const v of plan.variables.filter((x) => x.kind === 'secret')) expect(v).not.toHaveProperty('value');
  });

  it('keeps what is set already: the key path in the profile, the same plain value', () => {
    const plan = buildPlan(input('pc', {
      known: { RAWE_CEEK_FIREBASE_KEY_FILE: leaseKeyFile(HOME, 'rawe-ceek'), BRICKBUDGET_URL: 'https://brickbudget.gykovacszoltan.hu', RAWE_CEEK_LOCAL_KEY: true, BRICKBUDGET_CRON_SECRET: true },
    }));
    expect(plan.steps.some((s) => s.program === 'setx')).toBe(false);
    expect(plan.start).toBe(true);
    expect(plan.steps.at(-1)).toMatchObject({ phase: 'start', args: [path.join(KIT, 'bin', 'desktop-kit-service.mjs'), 'start'] });
  });

  it('a plain value from the answers is set; without a key the key file variable is missing and the lease waits', () => {
    const plan = buildPlan(input('pc', { apps: [raweApp({ key: undefined, values: { RAWE_CEEK_FIRESTORE_DATABASE: 'rawe' } })] }));
    expect(plan.steps.filter((s) => s.program === 'setx').map((s) => s.args)).toEqual([['RAWE_CEEK_FIRESTORE_DATABASE', 'rawe']]);
    expect(plan.variables.find((v) => v.name === 'RAWE_CEEK_FIREBASE_KEY_FILE')?.action).toBe('missing');
    expect(plan.warnings).toContain('Rawe Ceek: no key file, so its leased services wait; later: lease app add rawe-ceek <key.json>');
  });

  it('the key already in the profile: lease app add without a path', () => {
    const plan = buildPlan(input('mini', { apps: [raweApp({ key: 'profile' })] }));
    const add = plan.steps.find((s) => s.args.includes('app'));
    expect(add?.args.slice(1)).toEqual(['lease', 'app', 'add', 'rawe-ceek']);
    expect(add?.title).toContain('the key already in the profile');
  });

  it('variables: false sets nothing, and only a missing variable keeps the service from starting', () => {
    const plan = buildPlan(input('pc', { setVariables: false, known: { RAWE_CEEK_LOCAL_KEY: true, BRICKBUDGET_CRON_SECRET: true } }));
    expect(plan.steps.some((s) => s.program === 'setx')).toBe(false);
    expect(plan.blocking).toEqual([]);
    expect(plan.start).toBe(true);
  });

  it('the line for a secret has a placeholder, never a value', () => {
    expect(secretLine('BRICKBUDGET_CRON_SECRET')).toBe("[Environment]::SetEnvironmentVariable('BRICKBUDGET_CRON_SECRET', '<the value>', 'User')");
  });

  it('setx and the update task refuse what is not a name or a time', () => {
    expect(() => setxArgs('bad name', 'x')).toThrow('"bad name" is not a variable name');
    expect(() => setxArgs('X & calc', 'x')).toThrow('is not a variable name');
    expect(() => updateTaskArgs({ node: NODE, kit: KIT, time: '4am' })).toThrow('"4am" is not a time like 04:00');
    expect(keyVariableOf('lego-tracker')).toBe('DESKTOP_KIT_KEY_LEGO_TRACKER');
  });
});

describe('the kit and the apps in the plan', () => {
  it('a kit that is not built is installed and built; a kit at its target is left alone', () => {
    expect(argvOf(buildPlan(input('solo', { kit: { track: 'none', built: false, note: 'C:\\desktop-kit is not a git clone, so the kit is not moved' } }))).slice(0, 2)).toEqual([['npm', 'ci'], ['npm', 'run', 'build']]);
    const still = buildPlan(input('mini', { kit: { track: 'tag', current: 'v0.4.0', target: 'v0.4.0', built: true } }));
    expect(still.steps.some((s) => s.phase === 'kit')).toBe(false);
    const handed = buildPlan(input('mini', { kit: { track: 'none', built: true, fromExe: true, note: 'a note' } }));
    expect(handed.steps.some((s) => s.phase === 'kit')).toBe(false);
    expect(handed.warnings[0]).toBe('a note');
  });

  it('clones a missing app, leaves a dirty one unpulled (nothing reset), skips the pull of a fresh clone', () => {
    const plan = buildPlan(input('mini', { apps: [raweApp({ exists: false }), brickApp({ dirty: true })] }));
    const argv = argvOf(plan);
    expect(argv).toContainEqual(['git', 'clone', 'https://github.com/zgyorkei/rawe_ceek.git', RAWE]);
    expect(argv.some((a) => a.includes(BRICK) && a.includes('pull'))).toBe(false);
    expect(argv.some((a) => a.includes('reset'))).toBe(false);
    expect(plan.warnings).toContain(`BrickBudget: ${BRICK} has local changes, so it is not pulled (nothing in it is reset)`);
    const fresh = buildPlan(input('mini', { apps: [raweApp({ fresh: true })] }));
    expect(argvOf(fresh).some((a) => a.includes('pull') && a.includes(RAWE))).toBe(false);
  });

  it('an app whose repository cannot be read from here: no pull step, a warning that names the way to update it, the others go on', () => {
    const plan = buildPlan(input('mini', { apps: [raweApp(), brickApp({ noAccess: true, commit: 'abcdef0123456789' })] }));
    const argv = argvOf(plan);
    expect(argv).toContainEqual(['git', '-C', RAWE, 'pull', '--ff-only']);
    expect(argv.some((a) => a.includes(BRICK) && (a.includes('pull') || a.includes('merge') || a.includes('clone')))).toBe(false);
    // its npm ci and its services still belong to the plan: only the pull is left out
    expect(plan.steps.some((s) => s.program === 'npm' && s.cwd === BRICK)).toBe(true);
    expect(plan.warnings).toContain('BrickBudget: its repository cannot be read from this machine (no access), so it is not pulled and stays at abcdef0; to update it, run "desktop-kit-setup.mjs remote" from a PC that can read it (it sends a git bundle)');
    expect(buildPlan(input('mini', { apps: [brickApp({ noAccess: true })] })).warnings.join('\n')).toContain('stays as it is;');
  });

  it('an app updated from a bundle: a fast-forward merge of origin/<branch> replaces the pull, and nothing is reset', () => {
    const plan = buildPlan(input('mini', { apps: [raweApp(), brickApp({ bundle: { branch: 'main', current: 'main' } })] }));
    const argv = argvOf(plan);
    expect(argv).toContainEqual(['git', '-C', BRICK, 'merge', '--ff-only', '--quiet', 'origin/main']);
    expect(argv.some((a) => a.includes(BRICK) && (a.includes('pull') || a.includes('reset') || a.includes('checkout')))).toBe(false);
    expect(argv).toContainEqual(['git', '-C', RAWE, 'pull', '--ff-only']);
  });

  it('a bundle for a clone that is on another branch (or none) is fetched but not merged, and the plan says so', () => {
    const other = buildPlan(input('mini', { apps: [brickApp({ bundle: { branch: 'main', current: 'feature' } })] }));
    expect(argvOf(other).some((a) => a.includes(BRICK) && a.includes('merge'))).toBe(false);
    expect(other.warnings).toContain(`BrickBudget: ${BRICK} is on feature, not main, so the bundle's commits are fetched (origin/main) but not merged`);
    const detached = buildPlan(input('mini', { apps: [brickApp({ bundle: { branch: 'main' } })] }));
    expect(detached.warnings).toContain(`BrickBudget: ${BRICK} is on no branch, not main, so the bundle's commits are fetched (origin/main) but not merged`);
  });

  it('local changes come first: a dirty app is neither merged from a bundle nor pulled, whatever else is known of it', () => {
    const plan = buildPlan(input('mini', { apps: [brickApp({ dirty: true, bundle: { branch: 'main', current: 'main' }, noAccess: true })] }));
    expect(argvOf(plan).some((a) => a.includes(BRICK) && (a.includes('merge') || a.includes('pull')))).toBe(false);
    expect(plan.warnings).toContain(`BrickBudget: ${BRICK} has local changes, so it is not pulled (nothing in it is reset)`);
    expect(plan.warnings.some((w) => w.includes('no access'))).toBe(false);
  });

  it('describePlan shows the steps and the variables by name, and finish when it does not start', () => {
    const i = input('mini');
    const text = describePlan(buildPlan(i), i).join('\n');
    expect(text).toContain('The plan for the mini PC:');
    expect(text).toContain('desktop-kit in C:\\desktop-kit (now v0.3.0), to v0.4.0');
    expect(text).toContain('set: RAWE_CEEK_FIREBASE_KEY_FILE, BRICKBUDGET_URL');
    expect(text).toContain('secrets already set (checked, never read out): RAWE_CEEK_LOCAL_KEY');
    expect(text).toContain('missing, you set them: BRICKBUDGET_CRON_SECRET');
    expect(text).toContain('desktop-kit-setup.mjs finish');
    expect(commandLine({ program: NODE, args: ['a b', 'c'] })).toBe(`"${NODE}" "a b" c`);
  });
});

describe('key files (never opened)', () => {
  it('needs a full path to a file outside every git repository', () => {
    const base = tempDir();
    const exists = within(base);
    const key = makeFile(path.join(base, 'Downloads', 'rawe-key.json'));
    mkdirSync(path.join(base, 'repo', '.git'), { recursive: true });
    const inRepo = makeFile(path.join(base, 'repo', 'config', 'key.json'));
    const check = (v: string, env: Record<string, string> = {}) => checkKeyFile(v, { env, exists });
    // a refused key file's problem ('' when it is accepted, so a toContain then fails)
    const problemOf = (r: KeyCheck) => (r.ok ? '' : r.problem);
    expect(check(key)).toEqual({ ok: true, path: key });
    expect(check(`"${key}"`)).toEqual({ ok: true, path: key });
    expect(check('DESKTOP_KIT_KEY_RAWE_CEEK', { DESKTOP_KIT_KEY_RAWE_CEEK: key })).toEqual({ ok: true, path: key, via: 'DESKTOP_KIT_KEY_RAWE_CEEK' });
    expect(check('')).toEqual({ ok: false, problem: 'no key file given' });
    expect(problemOf(check('{"x": 1}'))).toContain('that is not a path');
    expect(problemOf(check('-----BEGIN PRIV' + 'ATE KEY-----'))).toContain('never the key itself');
    expect(check('MISSING_VAR')).toEqual({ ok: false, problem: 'the variable MISSING_VAR is not set' });
    expect(check('KEYVAR', { KEYVAR: 'relative\\key.json' })).toEqual({ ok: false, problem: "the variable KEYVAR must hold the key file's full path, and it holds something else" });
    expect(problemOf(check('relative\\key.json'))).toContain('is not a full path');
    expect(check(path.join(base, 'nothing.json'))).toEqual({ ok: false, problem: `there is no file at ${path.join(base, 'nothing.json')}` });
    expect(problemOf(check(path.join(base, 'Downloads')))).toContain('there is no file at');
    expect(check(inRepo)).toEqual({ ok: false, problem: `${inRepo} is inside the git repository ${path.join(base, 'repo')}: move it outside every repository first` });
  });

  it('a variable that holds the key itself is refused without echoing it', () => {
    const material = '{"type": "service' + '_account"}';
    const r = checkKeyFile('KEYVAR', { env: { KEYVAR: material }, exists: () => true });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('service' + '_account');
  });

  it('repositoryOf finds the nearest .git going up', () => {
    const base = tempDir();
    mkdirSync(path.join(base, 'repo', '.git'), { recursive: true });
    mkdirSync(path.join(base, 'repo', 'a', 'b'), { recursive: true });
    expect(repositoryOf(path.join(base, 'repo', 'a', 'b'), within(base))).toBe(path.join(base, 'repo'));
    expect(repositoryOf(path.join(base, 'other'), within(base))).toBeUndefined();
  });
});

describe('user variables', () => {
  it('parseRegQuery reads REG_SZ and REG_EXPAND_SZ values, a non-ASCII one too', () => {
    const out = '\r\nHKEY_CURRENT_USER\\Environment\r\n    DK_MINIPC_USER    REG_SZ    zoltán\r\n    DK_MINIPC_KEY    REG_EXPAND_SZ    %USERPROFILE%\\.ssh\\id_ed25519_minipc\r\n    EMPTY    REG_SZ\r\n\r\n';
    expect(parseRegQuery(out, 'DK_MINIPC_USER')).toBe('zoltán');
    expect(parseRegQuery(out, 'DK_MINIPC_KEY')).toBe('%USERPROFILE%\\.ssh\\id_ed25519_minipc');
    expect(parseRegQuery(out, 'EMPTY')).toBe('');
    expect(parseRegQuery(out, 'NOT_THERE')).toBeUndefined();
  });

  it('readUserVariable: the environment first, else reg query HKCU\\Environment (program + argv)', async () => {
    const run = fakeRunner((program, args) => (args[3] === 'DK_MINIPC_USER' ? { stdout: '    DK_MINIPC_USER    REG_SZ    zoltán\r\n' } : args[3] === 'EMPTY' ? { stdout: '    EMPTY    REG_SZ\r\n' } : { code: 1 }));
    expect(await readUserVariable('DK_MINIPC_HOST', { env: { DK_MINIPC_HOST: 'mini' }, run })).toBe('mini');
    expect(run.calls).toHaveLength(0);
    expect(await readUserVariable('DK_MINIPC_USER', { env: {}, run })).toBe('zoltán');
    expect(run.calls[0]).toMatchObject({ program: 'reg', args: ['query', 'HKCU\\Environment', '/v', 'DK_MINIPC_USER'] });
    expect(await readUserVariable('EMPTY', { env: {}, run })).toBeUndefined();
    expect(await readUserVariable('NOPE', { env: {}, run })).toBeUndefined();
  });
});

describe('the command line', () => {
  it('knows the words and their flags, and refuses the rest', () => {
    expect(parseArgs([])).toEqual({ word: 'setup', flags: {}, keys: [] });
    expect(parseArgs(['--answers', '-', '--plan'])).toEqual({ word: 'setup', flags: { '--answers': '-', '--plan': true }, keys: [] });
    expect(parseArgs(['--key', 'C:\\k.json', '--key', 'brickbudget=KEYVAR']).keys).toEqual(['C:\\k.json', 'brickbudget=KEYVAR']);
    expect(parseArgs(['update', '--auto']).flags).toEqual({ '--auto': true });
    expect(parseArgs(['remote', '--host', 'mini', '--apps', 'a,b', '--dry-run']).word).toBe('remote');
    expect(parseArgs(['remote', '--apps-source', 'C:\\git_personal', '--apps-folder', 'C:\\apps']).flags).toEqual({ '--apps-source': 'C:\\git_personal', '--apps-folder': 'C:\\apps' });
    expect(() => parseArgs(['--apps-source', 'x'])).toThrow('--apps-source does not go with the setup');
    expect(() => parseArgs(['remote', '--apps-source'])).toThrow('--apps-source needs a value');
    expect(parseArgs(['--help']).word).toBe('help');
    expect(() => parseArgs(['update', '--check', '--auto'])).toThrow('--check only tells');
    expect(() => parseArgs(['finish', '--plan'])).toThrow('--plan does not go with finish');
    expect(() => parseArgs(['--host', 'x'])).toThrow('--host does not go with the setup');
    expect(() => parseArgs(['remote', '--key', 'a', '--key', 'b'])).toThrow('remote takes one --key');
    expect(() => parseArgs(['--answers'])).toThrow('--answers needs a value');
    expect(() => parseArgs(['--bogus'])).toThrow('unknown: --bogus');
  });

  it('main prints the usage on a wrong flag (exit 2) and on --help (exit 0)', async () => {
    const out = lines();
    const err = lines();
    expect(await main(['--bogus'], { out: out.push, err: err.push })).toBe(2);
    expect(err.text()).toContain('unknown: --bogus');
    expect(await main(['--help'], { out: out.push, err: err.push })).toBe(0);
    expect(out.text()).toContain('node bin/desktop-kit-setup.mjs remote');
  });
});

describe('the answers file', () => {
  const catalog = loadCatalog(repoRoot);
  it('is checked: role, app ids, names to text, no key material', () => {
    const a = normalizeAnswers({ role: 'mini', apps: ['rawe-ceek'] }, catalog);
    expect(a).toMatchObject({ role: 'mini', quietHour: '04:00', setVariables: true, start: true, apps: { 'rawe-ceek': { asks: {}, values: {} } } });
    expect(() => normalizeAnswers({ role: 'laptop', apps: [] }, catalog)).toThrow('role must be one of mini, pc, solo');
    expect(() => normalizeAnswers({ role: 'pc', apps: ['nope'] }, catalog)).toThrow('"nope" is not in the catalog');
    expect(() => normalizeAnswers({ role: 'pc', apps: { 'rawe-ceek': { key: 'AI' + 'za' + 'C'.repeat(35) } } }, catalog)).toThrow('the answers hold something that looks like a key');
    expect(() => normalizeAnswers({ role: 'pc', quietHour: '25:00', apps: [] }, catalog)).toThrow('quietHour must be like 04:00');
  });

  it('a bundle is the full path of a git bundle file, and nothing else', () => {
    const file = path.join(tempDir(), 'rawe-ceek.bundle');
    expect(normalizeAnswers({ role: 'mini', apps: { 'rawe-ceek': { bundle: file } } }, catalog).apps['rawe-ceek']).toMatchObject({ bundle: file });
    expect(normalizeAnswers({ role: 'mini', apps: { 'rawe-ceek': {} } }, catalog).apps['rawe-ceek']).not.toHaveProperty('bundle');
    expect(() => normalizeAnswers({ role: 'mini', apps: { 'rawe-ceek': { bundle: 'rawe.bundle' } } }, catalog)).toThrow('apps.rawe-ceek.bundle must be the full path of a git bundle file');
    expect(() => normalizeAnswers({ role: 'mini', apps: { 'rawe-ceek': { bundle: 5 } } }, catalog)).toThrow('apps.rawe-ceek.bundle must be the full path of a git bundle file');
  });
});

// ---- the guided setup end to end, with a fake runner ----

interface World { base: string; kit: string; home: string; apps: string; node: string; key: string; keyText: string }

function world(): World {
  const base = tempDir();
  const kit = makeKit(base);
  const apps = path.join(base, 'apps');
  makeApp(path.join(apps, 'rawe_ceek'), raweManifest);
  makeApp(path.join(apps, 'budget-tracker'), brickManifest);
  // a downloaded key file outside every repository; what it holds is never read by the setup
  const keyText = '{"type": "service' + '_account", "priv' + 'ate_key": "-----BEGIN PRIV' + 'ATE KEY-----\\nAAAA"}';
  const key = makeFile(path.join(base, 'Downloads', 'rawe-key.json'), keyText);
  return { base, kit, home: path.join(base, 'home'), apps, node: fakeNode(base), key, keyText };
}

/** git as the setup sees it: the kit at a tag (moved by checkout) or on a branch, clean apps at one commit. */
function gitWorld(o: { tag?: string; branch?: string; tags?: string } = {}): Reply {
  let tag = o.tag;
  return (program, args) => {
    if (program === 'reg') return { code: 1 };
    if (program !== 'git') return undefined;
    const a = args.join(' ');
    if (args[0] === '--version') return { stdout: 'git version 2.50.0.windows.1\n' };
    if (a.endsWith('rev-parse --is-inside-work-tree')) return { stdout: 'true\n' };
    if (a.endsWith('describe --tags --exact-match HEAD')) return tag ? { stdout: `${tag}\n` } : { code: 128 };
    if (a.endsWith('symbolic-ref --quiet --short HEAD')) return o.branch ? { stdout: `${o.branch}\n` } : { code: 1 };
    if (a.endsWith('rev-parse --short HEAD')) return { stdout: 'abc1234\n' };
    if (a.endsWith('rev-parse --abbrev-ref @{u}')) return { stdout: 'origin/main\n' };
    if (a.endsWith('tag --list v* --sort=-v:refname')) return { stdout: o.tags ?? 'v0.4.0\nv0.3.0\n' };
    if (args.includes('checkout')) { tag = args.at(-1); return undefined; }
    if (args.includes('status')) return { stdout: '' };
    if (a.endsWith('rev-parse HEAD')) return { stdout: 'c0ffee1c0ffee1\n' };
    return undefined;
  };
}

function io(w: World, run: SetupIo['run'], env: Record<string, string> = {}): SetupIo & { outLines: ReturnType<typeof lines>; errLines: ReturnType<typeof lines> } {
  const outLines = lines();
  const errLines = lines();
  return {
    env: { DESKTOP_KIT_SERVICE_HOME: w.home, ...env }, out: outLines.push, err: errLines.push, run,
    kitDir: w.kit, node: w.node, home: w.home, exists: within(w.base), waitMs: 0, health: () => Promise.resolve(healthy),
    now: () => new Date('2026-12-06T10:00:00Z'), outLines, errLines,
  };
}

const SECRET_ENV = { RAWE_CEEK_LOCAL_KEY: SECRET_VALUES[0], RAWE_CEEK_GEMINI_API_KEY: SECRET_VALUES[1], BRICKBUDGET_CRON_SECRET: SECRET_VALUES[2] };

describe('runSetup with an answers file', () => {
  it('clones into a folder whose parent is there already without making the parent again (a drive root such as C:\\ throws EPERM)', async () => {
    const w = world();
    const parent = path.join(w.base, 'empty-apps');
    mkdirSync(parent);
    const made = vi.spyOn(fs, 'mkdirSync');
    try {
      const run = fakeRunner(gitWorld({ tag: 'v0.3.0' }));
      await runSetup({ answers: { role: 'mini', appsFolder: parent, apps: { 'rawe-ceek': {} }, variables: false, start: false } }, io(w, run));
      expect(run.calls.some((c) => c.program === 'git' && c.args[0] === 'clone')).toBe(true);
      expect(made.mock.calls.some((c) => path.resolve(String(c[0])) === path.resolve(parent))).toBe(false);
    } finally { made.mockRestore(); }
  });

  it('the mini PC: does the plan with program + argv, sets only the plain and key path variables, leaks no secret', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ tag: 'v0.3.0' }));
    const x = io(w, run, SECRET_ENV);
    const code = await runSetup({ answers: { role: 'mini', appsFolder: w.apps, apps: { 'rawe-ceek': { key: w.key }, brickbudget: {} } } }, x);
    expect(x.errLines.list).toEqual([]);
    expect(code).toBe(0);

    for (const c of run.calls) expect(c.program).not.toMatch(SHELLS);
    const setx = run.calls.filter((c) => c.program === 'setx').map((c) => c.args);
    expect(setx).toEqual([['RAWE_CEEK_FIREBASE_KEY_FILE', leaseKeyFile(w.home, 'rawe-ceek')], ['BRICKBUDGET_URL', 'https://brickbudget.gykovacszoltan.hu']]);
    const npm = run.calls.filter((c) => c.args[0] === npmCli(w.node));
    expect(npm.map((c) => [c.program, c.args[1], c.options.cwd])).toEqual([
      [w.node, 'ci', w.kit], [w.node, 'run', w.kit], [w.node, 'ci', path.join(w.apps, 'rawe_ceek')], [w.node, 'ci', path.join(w.apps, 'budget-tracker')],
    ]);
    const service = path.join(w.kit, 'bin', 'desktop-kit-service.mjs');
    expect(run.calls.find((c) => c.args.includes('add') && c.args.includes('app'))?.args).toEqual([service, 'lease', 'app', 'add', 'rawe-ceek', w.key]);
    expect(run.calls.some((c) => c.program === 'schtasks.exe' && c.args[0] === '/Create')).toBe(true);
    expect(run.calls.some((c) => c.program === w.node && c.args.join(' ') === `${service} start`)).toBe(false);

    const out = x.outLines.text();
    expect(out).toContain('go ahead: given by the answers file');
    expect(out).toContain('Set these yourself in PowerShell (the setup never asks for a secret and never shows one):');
    expect(out).toContain(secretLine('RAWE_CEEK_FIRESTORE_DATABASE'));
    expect(out).toContain('Not started yet: open a NEW window (so it sees the variables) and run:');

    const state = JSON.parse(readFileSync(path.join(w.home, 'setup.json'), 'utf8')) as { apps: Record<string, unknown> };
    expect(state).toMatchObject({ schema: 1, role: 'mini', appsFolder: w.apps, tray: false, quietHour: '04:00', kit: { folder: w.kit, track: 'tag', tag: 'v0.4.0', previousTag: 'v0.3.0' } });
    expect(state.apps['rawe-ceek']).toEqual({ folder: path.join(w.apps, 'rawe_ceek'), commit: 'c0ffee1c0ffee1' });

    // no secret value and nothing from the key file anywhere: output, argv, stdin, setup.json, the log
    const log = readFileSync(setupLogFile(w.home), 'utf8');
    expect(log).toContain('setup as mini: done');
    const everything = [out, x.errLines.text(), JSON.stringify(run.calls), JSON.stringify(state), log].join('\n');
    for (const v of SECRET_VALUES) expect(everything).not.toContain(v);
    expect(everything).not.toContain('AAAA');
    expect(looksLikeKeyMaterial(everything)).toBe(false);
    expect(JSON.stringify(state)).not.toContain('rawe-key.json');
  });

  it('variables: false and every variable there: starts the service and waits for /health', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ tag: 'v0.4.0' }));
    const x = io(w, run, { BRICKBUDGET_CRON_SECRET: SECRET_VALUES[2] });
    const code = await runSetup({ answers: { role: 'solo', apps: { brickbudget: { folder: path.join(w.apps, 'budget-tracker') } }, variables: false } }, x);
    expect(x.errLines.list).toEqual([]);
    expect(code).toBe(0);
    expect(run.calls.some((c) => c.program === 'setx')).toBe(false);
    expect(run.calls.filter((c) => c.program === w.node && c.args.at(-1) === 'start').map((c) => c.args)).toEqual([[path.join(w.kit, 'bin', 'desktop-kit-service.mjs'), 'start']]);
    expect(x.outLines.text()).toContain('not set here (the answers say variables: false): BRICKBUDGET_URL');
    expect(x.outLines.list.at(-1)).toBe('done');
  });

  it('a failed service after the start: exit 1 with the service named', async () => {
    const w = world();
    const x = { ...io(w, fakeRunner(gitWorld({ tag: 'v0.4.0' })), { BRICKBUDGET_CRON_SECRET: SECRET_VALUES[2] }), health: () => Promise.resolve(failing) };
    expect(await runSetup({ answers: { role: 'solo', appsFolder: w.apps, apps: ['brickbudget'], variables: false } }, x)).toBe(1);
    expect(x.errLines.text()).toContain('not every service is up: failed: rawe-ceek-daily');
  });

  it('--plan shows the plan and runs nothing', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ tag: 'v0.4.0' }));
    const x = io(w, run);
    expect(await runSetup({ plan: true, answers: { role: 'pc', appsFolder: w.apps, apps: ['brickbudget'] } }, x)).toBe(0);
    expect(x.outLines.list.at(-1)).toBe('--plan: nothing was done');
    expect(run.calls.every((c) => c.program === 'git' || c.program === 'reg')).toBe(true);
    expect(run.calls.some((c) => c.args.includes('pull') || c.args.includes('clone') || c.args.includes('checkout'))).toBe(false);
  });

  it('refuses a value for a secret in the answers, naming the variable and never the value', async () => {
    const w = world();
    const x = io(w, fakeRunner(gitWorld({ tag: 'v0.4.0' })));
    const code = await runSetup({ answers: { role: 'pc', appsFolder: w.apps, apps: { brickbudget: { values: { BRICKBUDGET_CRON_SECRET: 'should-not-print-777' } } } } }, x);
    expect(code).toBe(2);
    expect(x.errLines.text()).toBe('BrickBudget: answers never carry a value for BRICKBUDGET_CRON_SECRET (secret)');
    expect(x.outLines.text() + x.errLines.text()).not.toContain('should-not-print-777');
  });

  it('refuses a key file inside a git repository and a "profile" key that is not there', async () => {
    const w = world();
    const inRepo = makeFile(path.join(w.apps, 'rawe_ceek', 'rawe-key.json'));
    const x = io(w, fakeRunner(gitWorld({ tag: 'v0.4.0' })));
    expect(await runSetup({ answers: { role: 'pc', appsFolder: w.apps, apps: { 'rawe-ceek': { key: inRepo } } } }, x)).toBe(2);
    expect(x.errLines.text()).toContain(`Rawe Ceek: ${inRepo} is inside the git repository ${path.join(w.apps, 'rawe_ceek')}`);
    const y = io(w, fakeRunner(gitWorld({ tag: 'v0.4.0' })));
    expect(await runSetup({ answers: { role: 'pc', appsFolder: w.apps, apps: { 'rawe-ceek': { key: 'profile' } } } }, y)).toBe(2);
    expect(y.errLines.text()).toContain('Rawe Ceek: there is no key in the profile yet');
  });
});

describe('runSetup: an app whose repository this machine cannot read (a private one, no login)', () => {
  const DENIED = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
  const BRICK_REPO = 'https://github.com/zgyorkei/budget-tracker.git';
  const SHA = '0123456789abcdef0123456789abcdef01234567';
  const callsIn = (run: ReturnType<typeof fakeRunner>, folder: string) => run.calls.filter((c) => c.program === 'git' && c.args[0] === '-C' && c.args[1] === folder);

  /** gitWorld plus the parts a bundle needs: git init makes the clone, a bundle holds origin/main, the app is on main. */
  function bundleWorld(folderOnMain?: string, more: Reply = () => undefined): Reply {
    const base = gitWorld({ tag: 'v0.3.0' });
    return (program, args, options) => {
      const own = more(program, args, options);
      if (own) return own;
      // git init makes the .git folder; the checkout of the bundle's branch brings the files (the manifest)
      if (program === 'git' && args[0] === 'init') { mkdirSync(path.join(args[2], '.git'), { recursive: true }); return undefined; }
      if (program === 'git' && args.includes('list-heads')) return { stdout: `${SHA} refs/remotes/origin/main\n` };
      if (program === 'git' && args.includes('--track')) { makeApp(args[1], brickManifest); return undefined; }
      if (program === 'git' && folderOnMain && args[1] === folderOnMain && args.includes('symbolic-ref')) return { stdout: 'main\n' };
      return base(program, args, options);
    };
  }

  it('a clone that is refused for lack of access: exit 1, git\'s words, and the way out named; git never waits for a login', async () => {
    const w = world();
    const parent = path.join(w.base, 'empty-apps');
    mkdirSync(parent);
    const run = fakeRunner((program, args) => (program === 'git' && args[0] === 'clone' ? { code: 128, stderr: `${DENIED}\n` } : gitWorld({ tag: 'v0.3.0' })(program, args, {})));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: parent, apps: { brickbudget: {} }, variables: false, start: false } }, x)).toBe(1);
    const err = x.errLines.text();
    expect(err).toContain(`git clone ${BRICK_REPO} failed:`);
    expect(err).toContain(DENIED);
    expect(err).toContain('BrickBudget: its repository cannot be read from this machine (no access). Run "desktop-kit-setup.mjs remote" from a PC that can read it (it sends a git bundle), or give "bundle" (the path of a git bundle file) in the answers.');
    const clone = run.calls.find((c) => c.args[0] === 'clone');
    expect(clone?.options.extraEnv).toEqual(NO_PROMPT);
    expect(clone?.options.env).toBeUndefined();
  });

  it('a clone that fails for another reason does not claim there is no access', async () => {
    const w = world();
    const parent = path.join(w.base, 'empty-apps');
    mkdirSync(parent);
    const run = fakeRunner((program, args) => (program === 'git' && args[0] === 'clone' ? { code: 128, stderr: "fatal: unable to access 'https://github.com/zgyorkei/budget-tracker/': Could not resolve host: github.com\n" } : gitWorld({ tag: 'v0.3.0' })(program, args, {})));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: parent, apps: { brickbudget: {} }, variables: false, start: false } }, x)).toBe(1);
    expect(x.errLines.text()).toContain('Could not resolve host');
    expect(x.errLines.text()).toContain(`git clone ${BRICK_REPO} failed:`);
    expect(x.errLines.text()).not.toContain('no access');
  });

  it('a "bundle" answer makes the clone from the file: git init, origin = the GitHub address, no git clone, nothing read from GitHub', async () => {
    const w = world();
    const parent = path.join(w.base, 'empty-apps');
    mkdirSync(parent);
    const folder = path.join(parent, 'budget-tracker');
    const bundle = path.join(w.base, 'bundles', 'brickbudget.bundle');
    const run = fakeRunner(bundleWorld());
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: parent, apps: { brickbudget: { bundle } }, variables: false, start: false } }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    expect(run.calls.some((c) => c.program === 'git' && c.args[0] === 'clone')).toBe(false);
    expect(callsIn(run, folder).map((c) => c.args.slice(2).join(' '))).toEqual(expect.arrayContaining([
      `remote add origin ${BRICK_REPO}`,
      `bundle verify ${bundle}`,
      `fetch --quiet ${bundle} +refs/remotes/origin/main:refs/remotes/origin/main`,
      'checkout --quiet -B main --track origin/main',
    ]));
    expect(run.calls.some((c) => c.program === 'git' && c.args[0] === 'init' && c.args[2] === folder)).toBe(true);
    // a fresh clone has nothing to pull or merge
    expect(callsIn(run, folder).some((c) => c.args.includes('pull') || c.args.includes('merge'))).toBe(false);
    expect(x.outLines.text()).toContain(`making the clone of BrickBudget in ${folder} from the bundle ${bundle} (nothing is read from GitHub)`);
    expect(x.outLines.text()).toContain(`BrickBudget: main at abc1234, origin is ${BRICK_REPO}`);
    expect(run.calls.some((c) => c.args[0] === npmCli(w.node) && c.args[1] === 'ci' && c.options.cwd === folder)).toBe(true);
  });

  it('a bundle that is no good ends the setup with the app named and the reason, and leaves no clone behind', async () => {
    const w = world();
    const parent = path.join(w.base, 'empty-apps');
    mkdirSync(parent);
    const folder = path.join(parent, 'budget-tracker');
    const bundle = path.join(w.base, 'bundles', 'brickbudget.bundle');
    const run = fakeRunner(bundleWorld(undefined, (program, args) => (program === 'git' && args.includes('verify') ? { code: 1, stderr: 'error: the bundle is damaged\n' } : undefined)));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: parent, apps: { brickbudget: { bundle } }, variables: false, start: false } }, x)).toBe(1);
    expect(x.errLines.text()).toContain('BrickBudget: the bundle is not usable: error: the bundle is damaged');
    expect(existsSync(folder)).toBe(false);
  });

  it('a clone that is there, with a "bundle" answer: the bundle is fetched (refs only) instead of GitHub, and a fast-forward merge follows', async () => {
    const w = world();
    const brickFolder = path.join(w.apps, 'budget-tracker');
    const bundle = path.join(w.base, 'bundles', 'brickbudget.bundle');
    const run = fakeRunner(bundleWorld(brickFolder));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: w.apps, apps: { 'rawe-ceek': { key: w.key }, brickbudget: { bundle } }, variables: false, start: false } }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    const brick = callsIn(run, brickFolder).map((c) => c.args.slice(2));
    expect(brick).toContainEqual(['fetch', '--quiet', bundle, '+refs/remotes/origin/main:refs/remotes/origin/main']);
    expect(brick).not.toContainEqual(['fetch', '--quiet']);
    expect(brick).toContainEqual(['merge', '--ff-only', '--quiet', 'origin/main']);
    expect(brick.some((a) => a.includes('pull') || a.includes('reset'))).toBe(false);
    // the other app is pulled as before
    expect(callsIn(run, path.join(w.apps, 'rawe_ceek')).map((c) => c.args.slice(2))).toContainEqual(['pull', '--ff-only']);
    expect(x.outLines.text()).toContain("BrickBudget: the bundle's main is fetched (nothing is read from GitHub)");
  });

  it('a clone that is there and cannot be read: the fetch says no access, the app is left as it is, the others update, exit 0', async () => {
    const w = world();
    const brickFolder = path.join(w.apps, 'budget-tracker');
    const raweFolder = path.join(w.apps, 'rawe_ceek');
    const base = gitWorld({ tag: 'v0.3.0' });
    const run = fakeRunner((program, args, options) => (program === 'git' && args[1] === brickFolder && args[2] === 'fetch' ? { code: 128, stderr: `${DENIED}\n` } : base(program, args, options)));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: w.apps, apps: { 'rawe-ceek': { key: w.key }, brickbudget: {} }, variables: false, start: false } }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    const out = x.outLines.text();
    expect(out).toContain(`BrickBudget: its repository cannot be read from this machine (no access): ${DENIED}`);
    expect(out).toContain('BrickBudget: its repository cannot be read from this machine (no access), so it is not pulled and stays at c0ffee1; to update it, run "desktop-kit-setup.mjs remote" from a PC that can read it (it sends a git bundle)');
    const brick = callsIn(run, brickFolder).map((c) => c.args.slice(2));
    expect(brick.some((a) => a.includes('pull') || a.includes('merge') || a.includes('reset'))).toBe(false);
    expect(callsIn(run, raweFolder).map((c) => c.args.slice(2))).toContainEqual(['pull', '--ff-only']);
    // its packages are still installed, and git was never allowed to ask for a login
    expect(run.calls.some((c) => c.args[0] === npmCli(w.node) && c.args[1] === 'ci' && c.options.cwd === brickFolder)).toBe(true);
    const fetches = callsIn(run, brickFolder).filter((c) => c.args[2] === 'fetch');
    expect(fetches.length).toBe(1);
    expect(fetches[0].options.extraEnv).toEqual(NO_PROMPT);
    expect(fetches[0].options.env).toBeUndefined();
  });

  it('a fetch that fails for another reason (no network) is not "no access": the pull stays in the plan, as before', async () => {
    const w = world();
    const brickFolder = path.join(w.apps, 'budget-tracker');
    const base = gitWorld({ tag: 'v0.3.0' });
    const run = fakeRunner((program, args, options) => (program === 'git' && args[1] === brickFolder && args[2] === 'fetch' ? { code: 128, stderr: "fatal: unable to access 'https://github.com/zgyorkei/budget-tracker/': Could not resolve host: github.com\n" } : base(program, args, options)));
    const x = io(w, run);
    expect(await runSetup({ answers: { role: 'mini', appsFolder: w.apps, apps: { brickbudget: {} }, variables: false, start: false } }, x)).toBe(0);
    expect(x.outLines.text()).not.toContain('no access');
    expect(callsIn(run, brickFolder).map((c) => c.args.slice(2))).toContainEqual(['pull', '--ff-only']);
  });

  it('carries no credential: no env copy in a git call, no value in the output or the log', async () => {
    const w = world();
    const brickFolder = path.join(w.apps, 'budget-tracker');
    const base = gitWorld({ tag: 'v0.3.0' });
    const run = fakeRunner((program, args, options) => (program === 'git' && args[1] === brickFolder && args[2] === 'fetch' ? { code: 128, stderr: `${DENIED}\n` } : base(program, args, options)));
    const x = io(w, run, SECRET_ENV);
    await runSetup({ answers: { role: 'mini', appsFolder: w.apps, apps: { brickbudget: {} }, variables: false, start: false } }, x);
    for (const c of run.calls.filter((k) => k.program === 'git')) expect(c.options.env).toBeUndefined();
    const everything = [x.outLines.text(), x.errLines.text(), JSON.stringify(run.calls), readFileSync(setupLogFile(w.home), 'utf8')].join('\n');
    for (const v of SECRET_VALUES) expect(everything).not.toContain(v);
  });
});

describe('runSetup with questions', () => {
  const asker = (answers: string[]) => {
    const asked: string[] = [];
    const ask = (q: string, def?: string) => {
      asked.push(q);
      const a = answers.shift();
      if (a === undefined) return Promise.reject(new Error(`no answer for: ${q}`));
      return Promise.resolve(a === '' ? (def ?? '') : a);
    };
    return { ask, asked };
  };

  it('asks in design A\'s order and ends with "Go ahead? [y/N]"; no does nothing', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ branch: 'main' }));
    const { ask, asked } = asker(['2', w.apps, 'n', '2', '', 'n']);
    const x = { ...io(w, run, SECRET_ENV), ask };
    expect(await runSetup({}, x)).toBe(0);
    expect(asked).toEqual([
      'Which one? (1, 2 or 3)',
      'The folder the apps are cloned into:',
      'The tray icon on this machine? [y/n]',
      'Which apps? (numbers like 1,3, or all)',
      'BrickBudget: The site address',
      'Go ahead? [y/N]',
    ]);
    expect(x.outLines.list.at(-1)).toBe('nothing was done');
    expect(run.calls.every((c) => c.program === 'git' || c.program === 'reg')).toBe(true);
    expect(run.calls.some((c) => c.args.includes('pull'))).toBe(false);
  });

  it('yes runs the plan; a missing secret is named with its line and never asked for', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ branch: 'main' }));
    const { ask, asked } = asker(['2', w.apps, 'y', '2', 'https://bb.example.com', 'y']);
    const x = { ...io(w, run), ask };
    expect(await runSetup({}, x)).toBe(0);
    expect(asked.at(-1)).toBe('Go ahead? [y/N]');
    expect(asked.join('\n')).not.toContain('CRON_SECRET');
    expect(run.calls.some((c) => c.program === 'git' && c.args.join(' ') === `-C ${w.kit} pull --ff-only`)).toBe(true);
    expect(run.calls.filter((c) => c.program === 'setx').map((c) => c.args)).toEqual([['BRICKBUDGET_URL', 'https://bb.example.com']]);
    expect(run.calls.some((c) => c.args.includes('origins') && c.args.includes('https://bb.example.com'))).toBe(true);
    expect(run.calls.find((c) => c.program === 'schtasks.exe')?.args[0]).toBe('/Delete');
    const out = x.outLines.text();
    expect(out).toContain(secretLine('BRICKBUDGET_CRON_SECRET'));
    expect(out).toContain('desktop-kit-setup.mjs" finish');
    expect(JSON.parse(readFileSync(path.join(w.home, 'setup.json'), 'utf8'))).toMatchObject({ role: 'pc', tray: true, kit: { track: 'branch' } });
  });

  it('solo with a key file given: never asked to delete it, the file stays, and the key file variable points at it', async () => {
    const w = world();
    const run = fakeRunner(gitWorld({ tag: 'v0.4.0' }));
    // a spare 'y' at the end: a question to delete the key would take it and delete the file
    const answers = ['3', w.apps, 'n', '1', '', w.key, 'y', 'y'];
    const { ask, asked } = asker(answers);
    const x = { ...io(w, run, SECRET_ENV), ask };
    expect(await runSetup({}, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    expect(asked.at(-1)).toBe('Go ahead? [y/N]');
    expect(asked.some((q) => q.startsWith('Delete the downloaded key file'))).toBe(false);
    expect(answers).toEqual(['y']);
    expect(existsSync(w.key)).toBe(true);
    expect(readFileSync(w.key, 'utf8')).toBe(w.keyText);
    const argv = run.calls.map((c) => c.args);
    expect(argv).toContainEqual([path.join(w.kit, 'bin', 'desktop-kit-service.mjs'), 'lease', 'solo']);
    expect(argv.some((a) => a.includes('app') && a.includes('add'))).toBe(false);
    const keyVar = run.calls.filter((c) => c.program === 'setx' && c.args[0] === 'RAWE_CEEK_FIREBASE_KEY_FILE').map((c) => c.args[1]);
    expect(keyVar).toEqual([w.key]);
    expect(existsSync(keyVar[0])).toBe(true);
    expect(existsSync(leaseKeyFile(w.home, 'rawe-ceek'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(w.home, 'setup.json'), 'utf8'))).toMatchObject({ role: 'solo', tray: false });
  });
});
