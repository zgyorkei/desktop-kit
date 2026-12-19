// bundle: an app's repository carried to a machine that cannot read it as one file of commits (git bundle): made on this
// PC from origin's pushed default branch, fetched into a clone there (refs only) or made into a clone there. Two kinds of
// test: a fake runner for each step's failures, and real git (temp repositories, no network) for the whole round trip.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRunner } from '../bin/setup/core.mjs';
import { bundleHead, cloneFromBundle, defaultBranch, fetchBundle, makeBundle } from '../bin/setup/bundle.mjs';
import { cleanTemp, fakeRunner, tempDir } from './support/setupFakes.ts';

afterEach(cleanTemp);

const SHA = '0123456789abcdef0123456789abcdef01234567';
const GITHUB = 'https://github.com/zgyorkei/budget-tracker';

describe('bundleHead: the branch a bundle holds', () => {
  it('origin\'s branch first, else a local branch, else nothing', () => {
    expect(bundleHead(`${SHA} refs/remotes/origin/main\n`)).toEqual({ ref: 'refs/remotes/origin/main', branch: 'main' });
    expect(bundleHead(`${SHA} HEAD\r\n${SHA} refs/heads/dev\r\n${SHA} refs/remotes/origin/master\r\n`)).toEqual({ ref: 'refs/remotes/origin/master', branch: 'master' });
    expect(bundleHead(`${SHA} refs/remotes/origin/HEAD\n${SHA} refs/heads/trunk\n`)).toEqual({ ref: 'refs/heads/trunk', branch: 'trunk' });
    expect(bundleHead(`${SHA} refs/tags/v1\n`)).toBeUndefined();
    expect(bundleHead('')).toBeUndefined();
    expect(bundleHead(undefined)).toBeUndefined();
  });
});

describe('defaultBranch: origin/HEAD, else origin/main, else origin/master', () => {
  it('reads origin/HEAD first', async () => {
    const run = fakeRunner((p, a) => (a.includes('symbolic-ref') ? { stdout: 'origin/trunk\n' } : undefined));
    expect(await defaultBranch(run, 'C:\\a')).toBe('trunk');
    expect(run.calls).toHaveLength(1);
  });

  it('falls back to main, then master, then nothing', async () => {
    const onlyMaster = fakeRunner((p, a) => (a.includes('symbolic-ref') || a.includes('refs/remotes/origin/main') ? { code: 1 } : undefined));
    expect(await defaultBranch(onlyMaster, 'C:\\a')).toBe('master');
    const none = fakeRunner(() => ({ code: 1 }));
    expect(await defaultBranch(none, 'C:\\a')).toBeUndefined();
    const main = fakeRunner((p, a) => (a.includes('symbolic-ref') ? { code: 1 } : undefined));
    expect(await defaultBranch(main, 'C:\\a')).toBe('main');
  });
});

describe('makeBundle with a fake git', () => {
  it('fetches origin without a prompt, bundles origin\'s default branch (never a local one) and names its commit', async () => {
    const run = fakeRunner((p, a) => (a.includes('symbolic-ref') ? { stdout: 'origin/main\n' } : a.includes('--short') ? { stdout: 'abc1234\n' } : undefined));
    expect(await makeBundle({ run, folder: 'C:\\apps\\bt', file: 'C:\\tmp\\bt.bundle' })).toEqual({ ok: true, branch: 'main', commit: 'abc1234' });
    expect(run.calls.map((c) => c.args)).toEqual([
      ['-C', 'C:\\apps\\bt', 'fetch', '--quiet', 'origin'],
      ['-C', 'C:\\apps\\bt', 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'],
      ['-C', 'C:\\apps\\bt', 'bundle', 'create', '--quiet', 'C:\\tmp\\bt.bundle', 'refs/remotes/origin/main'],
      ['-C', 'C:\\apps\\bt', 'rev-parse', '--short', 'refs/remotes/origin/main'],
    ]);
    expect(run.calls[0].options.extraEnv).toEqual({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
    expect(run.calls.every((c) => c.program === 'git')).toBe(true);
  });

  it('goes on with the last fetch when the fetch fails (no network: what was pushed before is still sent)', async () => {
    const run = fakeRunner((p, a) => (a.includes('fetch') ? { code: 128, stderr: 'fatal: unable to access' } : a.includes('symbolic-ref') ? { stdout: 'origin/main\n' } : undefined));
    const made = await makeBundle({ run, folder: 'C:\\a', file: 'C:\\t\\a.bundle' });
    expect(made.ok).toBe(true);
  });

  it('says so when the clone has neither origin/main nor origin/master', async () => {
    const run = fakeRunner((p, a) => (a.includes('fetch') ? undefined : { code: 1 }));
    expect(await makeBundle({ run, folder: 'C:\\a', file: 'C:\\t\\a.bundle' })).toEqual({ ok: false, reason: 'C:\\a has no origin/main or origin/master to send' });
    expect(run.calls.some((c) => c.args.includes('bundle'))).toBe(false);
  });

  it('says why git bundle create failed, with git\'s first line', async () => {
    const run = fakeRunner((p, a) => (a.includes('symbolic-ref') ? { stdout: 'origin/main\n' } : a.includes('bundle') ? { code: 128, stderr: '\nfatal: Refusing to create empty bundle.\nx' } : undefined));
    expect(await makeBundle({ run, folder: 'C:\\a', file: 'C:\\t\\a.bundle' })).toEqual({ ok: false, reason: 'git bundle create failed: fatal: Refusing to create empty bundle.' });
  });

  it('a commit it cannot name is no failure', async () => {
    const run = fakeRunner((p, a) => (a.includes('symbolic-ref') ? { stdout: 'origin/main\n' } : a.includes('--short') ? { code: 1 } : undefined));
    expect(await makeBundle({ run, folder: 'C:\\a', file: 'C:\\t\\a.bundle' })).toEqual({ ok: true, branch: 'main', commit: undefined });
  });
});

describe('fetchBundle with a fake git', () => {
  const heads = `${SHA} refs/remotes/origin/main\n`;
  const ok = (extra: (a: string[]) => { code: number; stderr?: string; stdout?: string } | undefined = () => undefined) => fakeRunner((p, a) => (a.includes('list-heads') ? { stdout: heads } : extra(a)));

  it('verifies, reads the branch, and fetches only the refs: origin/<branch> is forced, nothing else is touched', async () => {
    const run = ok();
    expect(await fetchBundle({ run, folder: 'C:\\apps\\bt', bundle: 'C:\\b\\bt.bundle' })).toEqual({ ok: true, branch: 'main' });
    expect(run.calls.map((c) => c.args)).toEqual([
      ['-C', 'C:\\apps\\bt', 'bundle', 'verify', 'C:\\b\\bt.bundle'],
      ['-C', 'C:\\apps\\bt', 'bundle', 'list-heads', 'C:\\b\\bt.bundle'],
      ['-C', 'C:\\apps\\bt', 'fetch', '--quiet', 'C:\\b\\bt.bundle', '+refs/remotes/origin/main:refs/remotes/origin/main'],
    ]);
    // the branch, the working tree and the index are never an argument: no checkout, merge, reset, pull
    expect(run.calls.some((c) => c.args.some((x) => ['checkout', 'merge', 'reset', 'pull', 'clean'].includes(x)))).toBe(false);
  });

  it('a bundle that does not verify is refused with git\'s first line, and nothing is fetched', async () => {
    const run = ok((a) => (a.includes('verify') ? { code: 1, stderr: 'error: Repository lacks these prerequisite commits:\nabc' } : undefined));
    expect(await fetchBundle({ run, folder: 'C:\\a', bundle: 'C:\\b.bundle' })).toEqual({ ok: false, reason: 'the bundle is not usable: error: Repository lacks these prerequisite commits:' });
    expect(run.calls.some((c) => c.args.includes('fetch'))).toBe(false);
  });

  it('a bundle with no branch is refused', async () => {
    const run = fakeRunner((p, a) => (a.includes('list-heads') ? { stdout: `${SHA} refs/tags/v1\n` } : undefined));
    expect(await fetchBundle({ run, folder: 'C:\\a', bundle: 'C:\\b.bundle' })).toEqual({ ok: false, reason: 'the bundle holds no branch' });
  });

  it('a failed fetch is said', async () => {
    const run = ok((a) => (a.includes('fetch') ? { code: 128, stderr: 'fatal: bad object' } : undefined));
    expect(await fetchBundle({ run, folder: 'C:\\a', bundle: 'C:\\b.bundle' })).toEqual({ ok: false, reason: 'fetching from the bundle failed: fatal: bad object' });
  });
});

describe('cloneFromBundle with a fake git', () => {
  const heads = `${SHA} refs/remotes/origin/main\n`;

  it('a new repository, origin = the app\'s GitHub address, the bundle\'s branch fetched and checked out tracking origin', async () => {
    const folder = path.join(tempDir(), 'budget-tracker');
    const run = fakeRunner((p, a) => (a.includes('list-heads') ? { stdout: heads } : a.includes('--short') ? { stdout: 'abc1234\n' } : undefined));
    expect(await cloneFromBundle({ run, folder, repo: GITHUB, bundle: 'C:\\b\\bt.bundle' })).toEqual({ ok: true, branch: 'main', commit: 'abc1234' });
    expect(run.calls.map((c) => c.args)).toEqual([
      ['init', '--quiet', folder],
      ['-C', folder, 'remote', 'add', 'origin', GITHUB],
      ['-C', folder, 'bundle', 'verify', 'C:\\b\\bt.bundle'],
      ['-C', folder, 'bundle', 'list-heads', 'C:\\b\\bt.bundle'],
      ['-C', folder, 'fetch', '--quiet', 'C:\\b\\bt.bundle', '+refs/remotes/origin/main:refs/remotes/origin/main'],
      ['-C', folder, 'checkout', '--quiet', '-B', 'main', '--track', 'origin/main'],
      ['-C', folder, 'rev-parse', '--short', 'HEAD'],
    ]);
  });

  it('a step that fails stops there, says why, and takes away what was made (a folder that was not there is gone again)', async () => {
    const base = tempDir();
    const folder = path.join(base, 'budget-tracker');
    // git init made the folder and its .git: the fake does what git would
    const run = fakeRunner((p, a) => {
      if (a[0] === 'init') { mkdirSync(path.join(folder, '.git'), { recursive: true }); return undefined; }
      return a.includes('verify') ? { code: 1, stderr: 'error: bad bundle' } : undefined;
    });
    expect(await cloneFromBundle({ run, folder, repo: GITHUB, bundle: 'C:\\b.bundle' })).toEqual({ ok: false, reason: 'the bundle is not usable: error: bad bundle' });
    expect(existsSync(folder)).toBe(false);
  });

  it('a folder that was there before stays, only its new .git goes', async () => {
    const base = tempDir();
    const folder = path.join(base, 'budget-tracker');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'mine.txt'), 'kept');
    const run = fakeRunner((p, a) => {
      if (a[0] === 'init') { mkdirSync(path.join(folder, '.git'), { recursive: true }); return undefined; }
      return a.includes('checkout') ? { code: 1, stderr: 'fatal: no' } : a.includes('list-heads') ? { stdout: heads } : undefined;
    });
    const r = await cloneFromBundle({ run, folder, repo: GITHUB, bundle: 'C:\\b.bundle' });
    expect(r).toEqual({ ok: false, reason: 'checking out main failed: fatal: no' });
    expect(existsSync(path.join(folder, '.git'))).toBe(false);
    expect(existsSync(path.join(folder, 'mine.txt'))).toBe(true);
  });

  it('names a git init and a git remote add that fail', async () => {
    const folder = path.join(tempDir(), 'x');
    expect(await cloneFromBundle({ run: fakeRunner((p, a) => (a[0] === 'init' ? { code: 1, stderr: 'fatal: no init' } : undefined)), folder, repo: GITHUB, bundle: 'b' }))
      .toEqual({ ok: false, reason: 'git init failed: fatal: no init' });
    expect(await cloneFromBundle({ run: fakeRunner((p, a) => (a.includes('remote') ? { code: 3, stderr: 'error: no remote' } : undefined)), folder, repo: GITHUB, bundle: 'b' }))
      .toEqual({ ok: false, reason: 'git remote add failed: error: no remote' });
  });
});

/**
 * Real git on temp repositories (no network, no login, nothing global): the whole round trip of a bundle in one test,
 * because every git call is a process (slow on a loaded Windows PC), so the setup is paid once.
 */
describe('a bundle round trip with real git', () => {
  const real = makeRunner();
  const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false'];
  const git = (folder: string, ...args: string[]) => real('git', ['-C', folder, ...ID, ...args], {});
  const gitOut = async (folder: string, ...args: string[]) => (await git(folder, ...args)).stdout.trim();
  const commit = async (folder: string, message: string) => {
    expect((await git(folder, 'commit', '--quiet', '--allow-empty', '-m', message)).code).toBe(0);
    return gitOut(folder, 'rev-parse', 'HEAD');
  };

  it('bundles only what is pushed, clones with origin = GitHub, fetches a newer bundle without moving the branch, then fast-forwards', async () => {
    const base = tempDir();
    // the stand-in for GitHub, with one commit, and this PC's clone of it (it has origin/main)
    const source = path.join(base, 'github-budget-tracker');
    mkdirSync(source, { recursive: true });
    expect((await real('git', ['init', '--quiet', '--initial-branch=main', source], {})).code).toBe(0);
    const first = await commit(source, 'one');
    const work = path.join(base, 'budget-tracker');
    expect((await real('git', ['clone', '--quiet', source, work], {})).code).toBe(0);
    // a commit that is only on this PC (not pushed) must stay out of the bundle
    const unpushed = await commit(work, 'not pushed');
    expect(unpushed).not.toBe(first);

    const file = path.join(base, 'bt.bundle');
    expect(await makeBundle({ run: real, folder: work, file })).toEqual({ ok: true, branch: 'main', commit: first.slice(0, 7) });
    expect(await gitOut(work, 'bundle', 'list-heads', file)).toBe(`${first} refs/remotes/origin/main`);

    // the mini PC has no clone yet: one is made from the file, origin = the GitHub address, tracking origin/main
    const mini = path.join(base, 'mini', 'budget-tracker');
    expect(await cloneFromBundle({ run: real, folder: mini, repo: GITHUB, bundle: file })).toEqual({ ok: true, branch: 'main', commit: first.slice(0, 7) });
    expect(await gitOut(mini, 'rev-parse', 'HEAD', 'main@{u}')).toBe(`${first}\n${first}`);
    expect(await gitOut(mini, 'remote', 'get-url', 'origin')).toBe(GITHUB);
    expect((await git(mini, 'cat-file', '-e', `${unpushed}^{commit}`)).code).not.toBe(0);

    // a commit is pushed to GitHub; this PC's next bundle carries it. The mini PC has local work of its own and a dirty file:
    // fetching moves only origin/main, the branch and the tree stay, the plan's --ff-only merge then refuses (diverged)
    const second = await commit(source, 'two');
    const file2 = path.join(base, 'bt2.bundle');
    expect(await makeBundle({ run: real, folder: work, file: file2 })).toMatchObject({ ok: true, branch: 'main', commit: second.slice(0, 7) });
    const mine = await commit(mini, 'local on the mini PC');
    writeFileSync(path.join(mini, 'dirty.txt'), 'by hand\n');
    expect(await fetchBundle({ run: real, folder: mini, bundle: file2 })).toEqual({ ok: true, branch: 'main' });
    expect(await gitOut(mini, 'rev-parse', 'origin/main', 'HEAD')).toBe(`${second}\n${mine}`);
    expect(await gitOut(mini, 'status', '--porcelain')).toBe('?? dirty.txt');
    expect((await git(mini, 'merge', '--ff-only', '--quiet', 'origin/main')).code).not.toBe(0);
    expect(await gitOut(mini, 'rev-parse', 'HEAD')).toBe(mine);

    // a mini PC clone that is only behind fast-forwards
    const mini2 = path.join(base, 'mini2', 'budget-tracker');
    expect((await cloneFromBundle({ run: real, folder: mini2, repo: GITHUB, bundle: file })).ok).toBe(true);
    expect(await fetchBundle({ run: real, folder: mini2, bundle: file2 })).toEqual({ ok: true, branch: 'main' });
    expect(await gitOut(mini2, 'rev-parse', 'HEAD')).toBe(first);
    expect((await git(mini2, 'merge', '--ff-only', '--quiet', 'origin/main')).code).toBe(0);
    expect(await gitOut(mini2, 'rev-parse', 'HEAD')).toBe(second);
  }, 300_000);

  it('a file that is no bundle is refused, and the clone it was to make is not left behind', async () => {
    const base = tempDir();
    const junk = path.join(base, 'junk.bundle');
    writeFileSync(junk, 'not a bundle');
    const mini = path.join(base, 'mini', 'budget-tracker');
    expect((await cloneFromBundle({ run: real, folder: mini, repo: GITHUB, bundle: junk })).ok).toBe(false);
    expect(existsSync(mini)).toBe(false);
  }, 120_000);
});
