// update --check, update and update --auto (the mini PC's daily task): the kit to its newest tag, each app
// fast-forwarded, a restart and a health check, and the rollback to the recorded tag and commits when the service does
// not come up again. A dirty checkout is skipped and named, never reset.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadState, saveState, setupLogFile } from '../bin/setup/core.mjs';
import type { SetupState } from '../bin/setup/core.mjs';
import type { Health } from '../bin/setup/health.mjs';
import { newestTag, runUpdate, updateCheck } from '../bin/setup/update.mjs';
import {
  brickManifest, cleanTemp, failing, fakeNode, fakeRunner, healthy, lines, makeApp, makeKit, npmCli, raweManifest, tempDir, within,
} from './support/setupFakes.ts';
import type { FakeRunner, Reply } from './support/setupFakes.ts';

afterEach(cleanTemp);

const BEFORE = 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111';
const AFTER = 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222';
const KIT_HEAD = 'cccc3333cccc3333cccc3333cccc3333cccc3333';

interface GitWorld {
  tag?: string; tags?: string; behind?: string; kitBehind?: string; dirty?: string[]; fetchFails?: boolean; noSetupIn?: string[];
  lockfile?: boolean; first?: Reply;
}

/** A world for the update: a kit at a tag, two clean apps two commits behind, and a git that moves when told to. */
function setUp(role: SetupState['role'] = 'mini', track: 'tag' | 'branch' = 'tag') {
  const base = tempDir();
  const kit = makeKit(base);
  const home = path.join(base, 'home');
  const rawe = makeApp(path.join(base, 'apps', 'rawe_ceek'), raweManifest);
  const brick = makeApp(path.join(base, 'apps', 'budget-tracker'), brickManifest);
  saveState(home, {
    role, appsFolder: path.join(base, 'apps'), tray: false, quietHour: '04:00',
    kit: { folder: kit, track, ...(track === 'tag' ? { tag: 'v0.3.0' } : {}) },
    apps: { 'rawe-ceek': { folder: rawe, commit: BEFORE }, brickbudget: { folder: brick, commit: BEFORE } },
  });
  return { base, kit, home, rawe, brick, node: fakeNode(base) };
}

function gitWorld(kit: string, o: GitWorld = {}) {
  const at = { tag: o.tag ?? 'v0.3.0', pulled: new Set<string>(), rolledBack: false };
  const run = fakeRunner((program, args, options) => {
    const forced = o.first?.(program, args, options);
    if (forced) return forced;
    if (program !== 'git') return undefined;
    const folder = args[1];
    const rest = args.slice(2).join(' ');
    if (rest === 'fetch --tags --quiet origin') return o.fetchFails ? { code: 128, stderr: 'could not resolve host' } : undefined;
    if (rest === 'describe --tags --exact-match HEAD') return at.tag ? { stdout: `${at.tag}\n` } : { code: 128 };
    if (rest === 'tag --list v* --sort=-v:refname') return { stdout: o.tags ?? 'v0.4.0\nv0.3.0\nv0.2.0\n' };
    if (args[2] === 'cat-file') return (o.noSetupIn ?? ['v0.2.0']).some((t) => args[4] === `${t}:bin/desktop-kit-setup.mjs`) ? { code: 128 } : undefined;
    if (rest === 'status --porcelain --untracked-files=no') return { stdout: (o.dirty ?? []).includes(folder) ? ' M src/app.ts\n' : '' };
    if (rest === 'rev-list --count HEAD..@{u}') return { stdout: `${folder === kit ? (o.kitBehind ?? '0') : (o.behind ?? '2')}\n` };
    if (rest === 'rev-parse HEAD') return { stdout: `${folder === kit ? KIT_HEAD : at.pulled.has(folder) ? AFTER : BEFORE}\n` };
    if (rest === 'pull --ff-only') { at.pulled.add(folder); return undefined; }
    if (args[2] === 'checkout') { if (at.tag !== args.at(-1) && args.at(-1) === (o.tag ?? 'v0.3.0')) at.rolledBack = true; at.tag = args.at(-1) ?? ''; return undefined; }
    if (args[2] === 'reset') { at.pulled.delete(folder); at.rolledBack = true; return undefined; }
    if (args[2] === 'diff') return { stdout: o.lockfile === false ? 'src/x.ts\n' : 'package-lock.json\nsrc/x.ts\n' };
    return undefined;
  });
  return { run, at };
}

function io(w: ReturnType<typeof setUp>, run: FakeRunner, health: () => Health | null = () => healthy) {
  const out = lines();
  const err = lines();
  return {
    env: { DESKTOP_KIT_SERVICE_HOME: w.home }, out: out.push, err: err.push, run, kitDir: w.kit, node: w.node, home: w.home,
    exists: within(w.base), waitMs: 0, health: () => Promise.resolve(health()), now: () => new Date('2026-12-07T04:00:00Z'), outLines: out, errLines: err,
  };
}

const argv = (run: FakeRunner) => run.calls.map((c) => [c.program, ...c.args].join(' '));
const READS = new Set(['fetch', 'describe', 'tag', 'cat-file', 'status', 'rev-list', 'rev-parse', 'diff']);
/** The calls that change something (git reads left out). */
const changesOf = (run: FakeRunner) => run.calls.filter((c) => !(c.program === 'git' && READS.has(c.args[2]))).map((c) => [c.program, ...c.args].join(' '));

describe('update --auto on the mini PC', () => {
  it('moves the kit to its newest tag and each app forward, installs, builds, restarts and records it all', async () => {
    const w = setUp();
    const { run } = gitWorld(w.kit);
    const x = io(w, run);
    expect(await runUpdate({ auto: true }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    const service = path.join(w.kit, 'bin', 'desktop-kit-service.mjs');
    const npm = npmCli(w.node);
        expect(changesOf(run)).toEqual([
      `${w.node} ${service} stop`,
      `git -C ${w.kit} checkout --quiet v0.4.0`,
      `${w.node} ${npm} ci`,
      `${w.node} ${npm} run build`,
      `git -C ${w.rawe} pull --ff-only`,
      `${w.node} ${npm} ci`,
      `git -C ${w.brick} pull --ff-only`,
      `${w.node} ${npm} ci`,
      `${w.node} ${service} start`,
    ]);
    // every program is run with its argv, never through a shell
    for (const c of run.calls) expect(c.program).toMatch(/^(git|.*node\.exe)$/);
    // the bt-tray build is for the own PC, so the mini PC never builds it
    expect(argv(run).some((l) => l.includes('build:service'))).toBe(false);

    const state = loadState(w.home);
    expect(state?.kit).toEqual({ folder: w.kit, track: 'tag', tag: 'v0.4.0', previousTag: 'v0.3.0' });
    expect(state?.apps?.['rawe-ceek']).toEqual({ folder: w.rawe, commit: AFTER, previousCommit: BEFORE });
    expect(state?.lastUpdate).toEqual({ at: '2026-12-07T04:00:00.000Z', result: 'updated' });
    const log = readFileSync(setupLogFile(w.home), 'utf8');
    expect(log).toContain('2026-12-07T04:00:00.000Z update --auto on mini');
    expect(log).toContain('desktop-kit: v0.3.0 -> v0.4.0');
    expect(log).toContain('rawe-ceek: aaaa111 -> bbbb222');
    expect(x.outLines.list.at(-1)).toBe('updated');
  });

  it('rolls back to the recorded tag and commits when the service does not come up, and writes the log', async () => {
    const w = setUp();
    const { run, at } = gitWorld(w.kit);
    const x = io(w, run, () => (at.rolledBack ? healthy : failing));
    expect(await runUpdate({ auto: true }, x)).toBe(1);
    const all = argv(run);
    const i = all.indexOf(`git -C ${w.kit} checkout --quiet v0.4.0`);
    const back = all.indexOf(`git -C ${w.kit} checkout --quiet v0.3.0`);
    expect(i).toBeGreaterThan(-1);
    expect(back).toBeGreaterThan(i);
    expect(all).toContain(`git -C ${w.rawe} reset --keep ${BEFORE}`);
    expect(all).toContain(`git -C ${w.brick} reset --keep ${BEFORE}`);
    expect(all.some((l) => l.includes('--hard') || l.includes('clean -'))).toBe(false);
    // installed again after going back, because the lockfile moved, then started once more
    expect(all.slice(back).filter((l) => l.endsWith(' ci'))).toHaveLength(3);
    expect(all.filter((l) => l.endsWith(' start'))).toHaveLength(2);
    expect(at.tag).toBe('v0.3.0');

    expect(x.errLines.list).toEqual([
      'the service is not up after the update: failed: rawe-ceek-daily',
      'rolling back',
      'rolled back: the service runs the versions from before',
    ]);
    const state = loadState(w.home);
    expect(state?.kit?.tag).toBe('v0.3.0');
    expect(state?.apps?.['rawe-ceek']?.commit).toBe(BEFORE);
    expect(state?.lastUpdate?.result).toBe('rolled back');
    const log = readFileSync(setupLogFile(w.home), 'utf8');
    expect(log).toContain('rolling back');
    expect(log).toContain('rolled back: the service runs the versions from before');
  });

  it('says so when the service is not up after the rollback either', async () => {
    const w = setUp();
    const { run } = gitWorld(w.kit);
    const x = io(w, run, () => failing);
    expect(await runUpdate({ auto: true }, x)).toBe(1);
    expect(x.errLines.list.at(-1)).toBe('rolled back, but the service is not up: failed: rawe-ceek-daily');
    expect(loadState(w.home)?.lastUpdate?.result).toBe('rolled back, not up');
  });

  it('a failed step (npm ci of the kit) rolls back too, with the step named', async () => {
    const w = setUp();
    let once = true;
    const { run } = gitWorld(w.kit, {
      first: (program, args, options) => {
        if (program === w.node && args[1] === 'ci' && options.cwd === w.kit && once) { once = false; return { code: 1, stderr: 'npm ERR! network' }; }
        return undefined;
      },
    });
    const x = io(w, run);
    expect(await runUpdate({ auto: true }, x)).toBe(1);
    expect(x.errLines.list[0]).toBe('failed (exit 1): desktop-kit: npm ci');
    expect(x.errLines.text()).toContain('npm ERR! network');
    expect(argv(run)).toContain(`git -C ${w.kit} checkout --quiet v0.3.0`);
    expect(argv(run).some((l) => l.includes('pull --ff-only'))).toBe(false);
  });

  it('skips a checkout with local changes, names it and never resets it', async () => {
    const w = setUp();
    // the service fails after the update, so the rollback runs too: the dirty checkout is not touched by either
    const { run, at } = gitWorld(w.kit, { dirty: [w.brick] });
    const x = io(w, run, () => (at.rolledBack ? healthy : failing));
    expect(await runUpdate({ auto: true }, x)).toBe(1);
    expect(x.outLines.list).toContain(`brickbudget: ${w.brick} has local changes, so it is skipped (nothing in it is reset)`);
    const touched = argv(run).filter((l) => l.startsWith(`git -C ${w.brick} `)).map((l) => l.slice(`git -C ${w.brick} `.length));
    expect(touched).toEqual(['status --porcelain --untracked-files=no']);
    expect(argv(run)).toContain(`git -C ${w.rawe} reset --keep ${BEFORE}`);
  });

  it('is for the mini PC only, and needs the setup first', async () => {
    const pc = setUp('pc');
    const x = io(pc, fakeRunner());
    expect(await runUpdate({ auto: true }, x)).toBe(2);
    expect(x.errLines.text()).toBe('the automatic update is for the mini PC only');
    expect(x.run.calls).toHaveLength(0);
    const fresh = { ...setUp(), home: path.join(tempDir(), 'home') };
    const y = io(fresh, fakeRunner());
    expect(await runUpdate({ auto: true }, y)).toBe(2);
    expect(y.errLines.text()).toBe('this machine was not set up yet: run the setup first');
  });

  it('nothing to do when the kit is at the newest tag and no app is behind', async () => {
    const w = setUp();
    const { run } = gitWorld(w.kit, { tag: 'v0.4.0', behind: '0' });
    const x = io(w, run);
    expect(await runUpdate({ auto: true }, x)).toBe(0);
    expect(x.outLines.list.at(-1)).toBe('up to date: nothing to do');
    expect(argv(run).some((l) => l.endsWith(' stop') || l.includes('checkout') || l.includes('pull'))).toBe(false);
  });

  it('changes nothing when the origin cannot be reached', async () => {
    const w = setUp();
    const { run } = gitWorld(w.kit, { fetchFails: true });
    const x = io(w, run);
    expect(await runUpdate({ auto: true }, x)).toBe(1);
    expect(x.errLines.text()).toBe("the kit's origin could not be reached: nothing changed");
    expect(run.calls).toHaveLength(1);
  });
});

describe('update by hand', () => {
  it('--to a tag without the setup program changes nothing', async () => {
    const w = setUp('pc');
    const { run } = gitWorld(w.kit);
    const x = io(w, run);
    expect(await runUpdate({ to: 'v0.2.0' }, x)).toBe(2);
    expect(x.errLines.text()).toBe('v0.2.0 is not a tag with the setup program: nothing changed');
    expect(argv(run).some((l) => l.includes('checkout') || l.endsWith(' stop'))).toBe(false);
  });

  it('--to moves only the kit and leaves the apps where they are', async () => {
    const w = setUp('pc');
    const { run } = gitWorld(w.kit, { tag: 'v0.4.0' });
    const x = io(w, run);
    expect(await runUpdate({ to: 'v0.3.0' }, x)).toBe(0);
    expect(argv(run)).toContain(`git -C ${w.kit} checkout --quiet v0.3.0`);
    expect(argv(run).some((l) => l.includes('pull'))).toBe(false);
    expect(loadState(w.home)?.kit).toMatchObject({ tag: 'v0.3.0', previousTag: 'v0.4.0' });
  });

  it('a kit on its branch is pulled, and a failed update resets the branch with --keep (never detached, never --hard)', async () => {
    const w = setUp('pc', 'branch');
    const { run, at } = gitWorld(w.kit, { tag: '', kitBehind: '3', behind: '0' });
    const x = io(w, run, () => (at.rolledBack ? healthy : failing));
    expect(await runUpdate({}, x)).toBe(1);
    const all = argv(run);
    expect(all).toContain(`git -C ${w.kit} pull --ff-only`);
    expect(all).toContain(`git -C ${w.kit} reset --keep ${KIT_HEAD}`);
    expect(all.some((l) => l.includes(`${w.kit} checkout`))).toBe(false);
    expect(loadState(w.home)?.lastUpdate?.result).toBe('rolled back');
  });

  it('builds the own-PC service on the own PC after a pull, and skips npm ci when no lockfile moved', async () => {
    const w = setUp('pc');
    const { run } = gitWorld(w.kit, { tag: 'v0.4.0', lockfile: false });
    const x = io(w, run);
    expect(await runUpdate({}, x)).toBe(0);
    const all = argv(run);
    expect(all.filter((l) => l.endsWith(' ci'))).toEqual([]);
    expect(all).toContain(`${w.node} ${npmCli(w.node)} run build:service`);
    expect(run.calls.find((c) => c.args.includes('build:service'))?.options.cwd).toBe(w.brick);
  });
});

describe('update --check', () => {
  it('tells the kit tag against the newest and how far each app is behind, changing nothing', async () => {
    const w = setUp();
    const { run } = gitWorld(w.kit, { dirty: [w.brick] });
    const x = io(w, run);
    expect(await updateCheck(x)).toBe(0);
    expect(x.outLines.list).toEqual([
      'desktop-kit: v0.3.0, newest v0.4.0',
      'rawe-ceek: 2 commits behind',
      'brickbudget: 2 commits behind, local changes (an update skips it)',
    ]);
    expect(argv(run).some((l) => /checkout|pull|reset|setx|schtasks/.test(l))).toBe(false);
  });

  it('says up to date, no upstream, and an app folder that is gone', async () => {
    const w = setUp();
    saveState(w.home, { ...loadState(w.home)!, apps: { 'rawe-ceek': { folder: w.rawe }, smakmal: { folder: path.join(w.base, 'apps', 'smakmal') } } });
    const { run } = gitWorld(w.kit, { tag: 'v0.4.0', first: (p, a) => (a.includes('rev-list') ? { code: 128 } : undefined) });
    const x = io(w, run);
    expect(await updateCheck(x)).toBe(0);
    expect(x.outLines.list).toEqual([
      'desktop-kit: v0.4.0, newest v0.4.0 (up to date)',
      'rawe-ceek: no upstream',
      `smakmal: ${path.join(w.base, 'apps', 'smakmal')} is not there`,
    ]);
  });

  it('newestTag skips a tag without the setup program', async () => {
    const run = fakeRunner((p, a) => (a[2] === 'tag' ? { stdout: 'v0.5.0\nv0.4.0\n' } : a[4]?.startsWith('v0.5.0:') ? { code: 128 } : undefined));
    expect(await newestTag('C:\\desktop-kit', run)).toBe('v0.4.0');
    const none = fakeRunner((p, a) => (a[2] === 'tag' ? { stdout: 'v0.2.0\n' } : { code: 128 }));
    expect(await newestTag('C:\\desktop-kit', none)).toBeUndefined();
  });
});
