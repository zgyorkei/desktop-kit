// remote: the mini PC set up from this PC over ssh with a mocked runner. The host (name, else DK_MINIPC_IP), the user
// (non-ASCII, one argv element), the ssh key, the key files copied with scp (never opened), every variable's value only
// on ssh's stdin (never in argv, a command text, the output or an error), then the setup with its answers over stdin.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveState } from '../bin/setup/core.mjs';
import {
  LOCAL_APP_DATA_UTF8, appFolderCandidates, chooseHost, isFullWindowsPath, mainCheckoutOf, remoteKeyPath, runRemote, setVariablesCommand, sshOptions, withToolPath,
} from '../bin/setup/remote.mjs';
import type { RemoteIo } from '../bin/setup/remote.mjs';
import {
  SECRET_VALUES, brickManifest, cleanTemp, fakeRunner, lines, makeApp, makeFile, makeKit, raweManifest, tempDir, within,
} from './support/setupFakes.ts';
import type { FakeRunner, Reply } from './support/setupFakes.ts';

afterEach(cleanTemp);

const USER = 'zoltán';
const LAD = `C:\\Users\\${USER}\\AppData\\Local`;
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const GIT = 'C:\\Program Files\\Git\\cmd\\git.exe';
const SETUP = 'C:\\desktop-kit\\bin\\desktop-kit-setup.mjs';
const WINAPPS = '%LOCALAPPDATA%\\Microsoft\\WindowsApps'; // left to the mini PC's cmd to expand: a profile name with an 'á'
/** Every call after the first carries the tool PATH (an ssh session there lacks WindowsApps, Node and Git). */
const onMini = (command: string) => withToolPath(command);
const TOOL_PATH = /^set "PATH=%PATH%;[^"]*" & /;
/** The read check per app: git there, no login question (a prompt would hang an ssh session). */
const probe = (repo: string) => `set "GIT_TERMINAL_PROMPT=0" & set "GCM_INTERACTIVE=never" & "${GIT}" ls-remote --exit-code "${repo}" HEAD`;
const isProbe = (command: string) => command.includes(' ls-remote --exit-code ');

function world() {
  const base = tempDir();
  const kit = makeKit(base);
  makeApp(path.join(base, 'rawe_ceek'), raweManifest);
  makeApp(path.join(base, 'budget-tracker'), brickManifest);
  const sshKey = makeFile(path.join(base, 'profile', '.ssh', 'id_ed25519_minipc'), 'an ssh key stand-in');
  // the downloaded service account key: its content must never be read, sent as text or shown
  const keyText = '{"type": "service' + '_account", "priv' + 'ate_key": "-----BEGIN PRIV' + 'ATE KEY-----\\nZZZZ"}';
  const key = makeFile(path.join(base, 'Downloads', 'rawe-key.json'), keyText);
  const env: Record<string, string> = {
    USERPROFILE: path.join(base, 'profile'),
    DK_MINIPC_HOST: 'minipc', DK_MINIPC_USER: USER, DK_MINIPC_KEY: sshKey,
    DESKTOP_KIT_KEY_RAWE_CEEK: key,
    RAWE_CEEK_FIRESTORE_DATABASE: 'rawe-db',
    RAWE_CEEK_LOCAL_KEY: SECRET_VALUES[0], RAWE_CEEK_GEMINI_API_KEY: SECRET_VALUES[1], BRICKBUDGET_CRON_SECRET: SECRET_VALUES[2],
  };
  return { base, kit, home: path.join(base, 'home'), sshKey, key, env };
}

/** The mini PC as ssh sees it: cmd as the shell, pwsh, git and node there, no kit yet. */
function miniPc(o: { pwsh?: boolean; noGit?: boolean; localAppData?: string; cmdSays?: string; setVarsFails?: boolean; extra?: Reply } = {}): FakeRunner {
  return fakeRunner((program, args, options) => {
    const forced = o.extra?.(program, args, options);
    if (forced) return forced;
    if (program === 'reg') return { code: 1 };
    if (program === 'ssh-keygen') return { code: 1 };
    if (program !== 'ssh') return undefined;
    const command = (args.at(-1) ?? '').replace(TOOL_PATH, '');
    // cmd answers in a legacy code page over ssh (cmdSays: its garbled copy); PowerShell answers in UTF-8
    if (command === 'chcp 65001 >nul & echo %LOCALAPPDATA%') return { stdout: `${o.cmdSays ?? o.localAppData ?? LAD}\r\n` };
    if (command === LOCAL_APP_DATA_UTF8) return { stdout: o.localAppData ?? LAD };
    if (command === 'where pwsh') return o.pwsh === false ? { code: 1, stderr: 'INFO: Could not find files' } : { stdout: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe\r\n' };
    if (command === 'where git') return o.noGit ? { code: 1, stderr: 'INFO: Could not find files' } : { stdout: `${GIT}\r\n` };
    if (command === 'where node') return { stdout: `${NODE}\r\n` };
    if (command.startsWith('winget install ')) return { stdout: 'Successfully installed\r\n' };
    if (command.startsWith('if exist')) return { stdout: 'no\r\n' };
    if (command.includes('SetEnvironmentVariable')) {
      if (o.setVarsFails) return { code: 1, stderr: `At line:1 char:9 near '${SECRET_VALUES[2]}'` };
      return { stdout: 'set A\r\n' };
    }
    if (command.endsWith('--answers -')) return { stdout: 'desktop-kit setup\r\ndone\r\n' };
    if (command.endsWith('finish --via-task')) return { stdout: 'done: the service is up\r\n' };
    return undefined;
  });
}

function io(w: ReturnType<typeof world>, run: FakeRunner, env: Record<string, string> = w.env) {
  const out = lines();
  const err = lines();
  const x: RemoteIo & { run: FakeRunner; outLines: typeof out; errLines: typeof err } = {
    env, out: out.push, err: err.push, run, kitDir: w.kit, node: 'C:\\here\\node.exe', home: w.home, exists: within(w.base),
    lookup: (h: string) => (h === 'minipc' ? Promise.resolve({ address: '192.168.1.20' }) : Promise.reject(new Error('ENOTFOUND'))),
    outLines: out, errLines: err,
  };
  return x;
}

const APPS = ['rawe-ceek', 'brickbudget'];

describe('remote: the whole run', () => {
  it('copies the key with scp, sends each value over stdin only, then runs the setup and finish there', async () => {
    const w = world();
    const run = miniPc();
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    expect(x.outLines.list.at(-1)).toBe('the mini PC is set up');

    // nothing local runs through a shell: reg for the user's variables, ssh-keygen, ssh and scp, each with argv
    for (const c of run.calls) expect(['reg', 'ssh-keygen', 'ssh', 'scp']).toContain(c.program);
    const ssh = run.calls.filter((c) => c.program === 'ssh');
    for (const c of ssh) {
      expect(c.args.slice(0, 8)).toEqual(sshOptions(w.sshKey));
      expect(c.args).toHaveLength(10);
      expect(c.args[8]).toBe(`${USER}@minipc`);
      expect(c.args[9]).not.toContain('-ExecutionPolicy');
    }
    expect(sshOptions(w.sshKey)).toEqual(['-i', w.sshKey, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20']);
    expect(ssh.map((c) => c.args[9])).toEqual([
      'chcp 65001 >nul & echo %LOCALAPPDATA%',
      LOCAL_APP_DATA_UTF8,
      ...[
        'where pwsh',
        'where git',
        'where node',
        `if exist "${SETUP}" (echo yes) else (echo no)`,
        'if exist "C:\\desktop-kit\\.git" (echo yes) else (echo no)',
        `"${GIT}" clone https://github.com/zgyorkei/desktop-kit.git "C:\\desktop-kit"`,
        probe('https://github.com/zgyorkei/rawe_ceek.git'),
        probe('https://github.com/zgyorkei/budget-tracker'),
        `if not exist "${LAD}\\desktop-kit\\service\\lease\\keys" mkdir "${LAD}\\desktop-kit\\service\\lease\\keys"`,
        setVariablesCommand('pwsh', ['RAWE_CEEK_FIREBASE_KEY_FILE', 'RAWE_CEEK_FIRESTORE_DATABASE', 'RAWE_CEEK_LOCAL_KEY', 'RAWE_CEEK_GEMINI_API_KEY', 'BRICKBUDGET_URL', 'BRICKBUDGET_CRON_SECRET']),
        `"${NODE}" "${SETUP}" --answers -`,
        `"${NODE}" "${SETUP}" finish --via-task`,
      ].map(onMini),
    ]);

    // the key file goes from its place here straight into the mini PC's profile; this side never opens it
    const scp = run.calls.filter((c) => c.program === 'scp');
    expect(scp.map((c) => c.args)).toEqual([[...sshOptions(w.sshKey), w.key, `${USER}@minipc:C:/Users/${USER}/AppData/Local/desktop-kit/service/lease/keys/rawe-ceek.json`]]);

    // the values: only on the stdin of the one PowerShell call, the key file variable as the mini PC's own path
    const setVars = ssh.find((c) => c.args[9].includes('SetEnvironmentVariable'));
    expect(setVars?.options.input).toBe(`${[remoteKeyPath(LAD, 'rawe-ceek'), 'rawe-db', ...SECRET_VALUES.slice(0, 2), 'https://brickbudget.gykovacszoltan.hu', SECRET_VALUES[2]].join('\n')}\n`);
    for (const c of run.calls) {
      const argv = JSON.stringify(c.args);
      for (const v of SECRET_VALUES) {
        expect(argv).not.toContain(v);
        if (c !== setVars) expect(c.options.input ?? '').not.toContain(v);
      }
    }
    const shown = `${x.outLines.text()}\n${x.errLines.text()}`;
    for (const v of SECRET_VALUES) expect(shown).not.toContain(v);
    expect(JSON.stringify(run.calls)).not.toContain('ZZZZ');

    // the setup there: its answers over stdin, the key as 'profile', no variable values, no start (finish starts it);
    // no apps folder (--apps-folder not given): the mini PC uses its own, never this PC's (here: the kit's parent)
    const setup = ssh.find((c) => c.args[9].endsWith('--answers -'));
    expect(JSON.parse(setup?.options.input ?? '')).toEqual({
      role: 'mini', tray: false, quietHour: '04:00', variables: false, start: false,
      apps: { 'rawe-ceek': { key: 'profile', asks: {} }, brickbudget: { asks: { site: 'https://brickbudget.gykovacszoltan.hu' } } },
    });
    expect(x.outLines.list).toContain('  | done: the service is up');
    expect(x.outLines.list).toContain('copied the key for rawe-ceek');
    expect(x.outLines.list).toContain('set there: RAWE_CEEK_FIREBASE_KEY_FILE, RAWE_CEEK_FIRESTORE_DATABASE, RAWE_CEEK_LOCAL_KEY, RAWE_CEEK_GEMINI_API_KEY, BRICKBUDGET_URL, BRICKBUDGET_CRON_SECRET');
  });

  it('falls back to Windows PowerShell when pwsh is not there, and says so', async () => {
    const w = world();
    const run = miniPc({ pwsh: false });
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(0);
    expect(x.outLines.list).toContain('pwsh is not on the mini PC: Windows PowerShell (powershell.exe -NoProfile -NonInteractive) sets the variables');
    const setVars = run.calls.find((c) => c.args.at(-1)?.includes('SetEnvironmentVariable'));
    expect(setVars?.args.at(-1)?.replace(TOOL_PATH, '').startsWith('powershell.exe -NoProfile -NonInteractive -Command ')).toBe(true);
  });

  it('puts WindowsApps, Node and Git on the PATH of every call after the first, and installs a missing Git with winget there', async () => {
    const w = world();
    const run = miniPc({ noGit: true });
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(0);
    const commands = run.calls.filter((c) => c.program === 'ssh').map((c) => c.args.at(-1) ?? '');
    expect(commands.slice(0, 2)).toEqual(['chcp 65001 >nul & echo %LOCALAPPDATA%', LOCAL_APP_DATA_UTF8]);
    for (const c of commands.slice(2)) expect(c.startsWith(`set "PATH=%PATH%;C:\\Program Files\\nodejs;C:\\Program Files\\Git\\cmd;${WINAPPS}" & `)).toBe(true);
    const winget = commands.find((c) => c.includes('winget install'));
    expect(winget).toBe(onMini('winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements'));
    expect(x.outLines.list).toContain('git is not on the mini PC: installing it with winget (Git.Git)');
  });

  it('takes the profile path from PowerShell\'s UTF-8 when cmd\'s answer is garbled by a legacy code page', async () => {
    const w = world();
    const run = miniPc({ localAppData: LAD, cmdSays: 'C:\\Users\\Zolt\uFFFDn\\AppData\\Local' });
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(0);
    const scp = run.calls.find((c) => c.program === 'scp');
    expect(scp?.args.at(-1)).toBe(`${USER}@minipc:C:/Users/${USER}/AppData/Local/desktop-kit/service/lease/keys/rawe-ceek.json`);
    expect(run.calls.some((c) => c.args.at(-1)?.includes('\uFFFD'))).toBe(false);
  });

  it('stops when the profile path cannot be read right (no wrong folder is made there)', async () => {
    const w = world();
    const run = miniPc({ cmdSays: 'C:\\Users\\Zolt\uFFFDn\\AppData\\Local', extra: (p, a) => (p === 'ssh' && a.at(-1) === LOCAL_APP_DATA_UTF8 ? { code: 1, stderr: 'no powershell' } : undefined) });
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(1);
    expect(x.errLines.text()).toContain('LOCALAPPDATA has a character this side cannot read');
    expect(run.calls.some((c) => c.program === 'scp' || c.args.at(-1)?.includes('mkdir'))).toBe(false);
  });

  it('a failed variable step names the variables only, never a value (not even from the error text)', async () => {
    const w = world();
    const x = io(w, miniPc({ setVarsFails: true }));
    expect(await runRemote({ apps: ['brickbudget'] }, x)).toBe(1);
    expect(x.errLines.list).toEqual(['setting the variables failed (exit 1): BRICKBUDGET_URL, BRICKBUDGET_CRON_SECRET']);
    for (const v of SECRET_VALUES) expect(x.outLines.text() + x.errLines.text()).not.toContain(v);
  });

  it('needs cmd as the mini PC\'s ssh shell', async () => {
    const w = world();
    const x = io(w, miniPc({ localAppData: '%LOCALAPPDATA%' }));
    expect(await runRemote({ apps: ['brickbudget'] }, x)).toBe(1);
    expect(x.errLines.text()).toContain('the remote mode needs cmd as the default shell');
  });

  it('a kit clone there without the setup program is not overwritten', async () => {
    const w = world();
    const run = miniPc({ extra: (p, a) => (p === 'ssh' && a.at(-1)?.includes('desktop-kit\\.git') ? { stdout: 'yes\r\n' } : undefined) });
    const x = io(w, run);
    expect(await runRemote({ apps: ['brickbudget'] }, x)).toBe(1);
    expect(x.errLines.text()).toContain('is a clone without the setup program');
    expect(run.calls.some((c) => c.args.at(-1)?.includes(' clone '))).toBe(false);
  });
});

describe('remote --dry-run', () => {
  it('lists the host and why, the files and the variable names, and connects to nothing', async () => {
    const w = world();
    const env = { ...w.env };
    delete env.BRICKBUDGET_CRON_SECRET;
    const run = miniPc();
    const x = io(w, run, env);
    expect(await runRemote({ apps: APPS, dryRun: true }, x)).toBe(0);
    expect(run.calls.filter((c) => c.program !== 'reg').map((c) => [c.program, ...c.args])).toEqual([['ssh-keygen', '-F', 'minipc']]);
    const out = x.outLines.list;
    expect(out).toContain('host: minipc (DK_MINIPC_HOST; the name resolves)');
    expect(out).toContain(`user: ${USER} (DK_MINIPC_USER)`);
    expect(out).toContain(`ssh key: ${w.sshKey} (DK_MINIPC_KEY); never added to an agent`);
    expect(out.some((l) => l.startsWith('host key: first connection: accepted and remembered'))).toBe(true);
    expect(out).toContain(`  ${w.key} (DESKTOP_KIT_KEY_RAWE_CEEK) -> %LOCALAPPDATA%\\desktop-kit\\service\\lease\\keys\\rawe-ceek.json`);
    expect(out).toContain('  RAWE_CEEK_FIREBASE_KEY_FILE (keyfile), RAWE_CEEK_FIRESTORE_DATABASE (plain), RAWE_CEEK_LOCAL_KEY (secret), RAWE_CEEK_GEMINI_API_KEY (secret), BRICKBUDGET_URL (plain)');
    expect(out).toContain('note: BRICKBUDGET_CRON_SECRET (secret) is not set on this PC, so it is not set there');
    expect(out.at(-1)).toBe('dry run: nothing was done');
    for (const v of SECRET_VALUES) expect(x.outLines.text()).not.toContain(v);
  });

  it('falls back to DK_MINIPC_IP when the name does not resolve', async () => {
    const w = world();
    const run = miniPc();
    const x = io(w, run, { ...w.env, DK_MINIPC_HOST: 'minipc.lan', DK_MINIPC_IP: '192.168.1.20' });
    expect(await runRemote({ apps: ['brickbudget'], dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain('host: 192.168.1.20 (minipc.lan (DK_MINIPC_HOST) did not resolve, so DK_MINIPC_IP)');
    expect(run.calls.find((c) => c.program === 'ssh-keygen')?.args).toEqual(['-F', '192.168.1.20']);
  });

  it('reads a DK_MINIPC_* value from HKCU\\Environment when this process does not have it', async () => {
    const w = world();
    const env = { ...w.env };
    delete env.DK_MINIPC_USER;
    const run = miniPc({
      extra: (p, a) => (p === 'reg' && a[3] === 'DK_MINIPC_USER' ? { stdout: `\r\nHKEY_CURRENT_USER\\Environment\r\n    DK_MINIPC_USER    REG_SZ    ${USER}\r\n` } : undefined),
    });
    const x = io(w, run, env);
    expect(await runRemote({ apps: ['brickbudget'] }, x)).toBe(0);
    expect(run.calls.find((c) => c.program === 'reg' && c.args[3] === 'DK_MINIPC_USER')?.args).toEqual(['query', 'HKCU\\Environment', '/v', 'DK_MINIPC_USER']);
    expect(run.calls.filter((c) => c.program === 'ssh').every((c) => c.args[8] === `${USER}@minipc`)).toBe(true);
  });

  it('the ssh key defaults to %USERPROFILE%\\.ssh\\id_ed25519_minipc, and --key wins', async () => {
    const w = world();
    const env = { ...w.env };
    delete env.DK_MINIPC_KEY;
    const x = io(w, miniPc(), env);
    expect(await runRemote({ apps: ['brickbudget'], dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain(`ssh key: ${w.sshKey} (the default); never added to an agent`);
    const other = makeFile(path.join(w.base, 'keys', 'other_ed25519'));
    const y = io(w, miniPc());
    expect(await runRemote({ apps: ['brickbudget'], dryRun: true, key: other }, y)).toBe(0);
    expect(y.outLines.list).toContain(`ssh key: ${other} (--key); never added to an agent`);
  });
});

describe('remote refuses', () => {
  it('without a user, with a quote in the user, without the ssh key, without apps, an unknown app', async () => {
    const w = world();
    const noUser = { ...w.env };
    delete noUser.DK_MINIPC_USER;
    const a = io(w, miniPc(), noUser);
    expect(await runRemote({ apps: APPS }, a)).toBe(2);
    expect(a.errLines.text()).toBe("DK_MINIPC_USER is not set (the mini PC's Windows user name)");
    const b = io(w, miniPc(), { ...w.env, DK_MINIPC_USER: 'a" & calc' });
    expect(await runRemote({ apps: APPS }, b)).toBe(2);
    expect(b.errLines.text()).toBe('DK_MINIPC_USER holds a character ssh cannot take');
    const control = io(w, miniPc(), { ...w.env, DK_MINIPC_USER: `a${String.fromCharCode(0x1f)}b` });
    expect(await runRemote({ apps: APPS }, control)).toBe(2);
    expect(control.errLines.text()).toBe('DK_MINIPC_USER holds a character ssh cannot take');
    const missing = path.join(w.base, 'nope', 'id_ed25519');
    const c = io(w, miniPc(), { ...w.env, DK_MINIPC_KEY: missing });
    expect(await runRemote({ apps: APPS }, c)).toBe(2);
    expect(c.errLines.text()).toContain(`the ssh key ${missing} is not there (DK_MINIPC_KEY)`);
    const d = io(w, miniPc());
    expect(await runRemote({}, d)).toBe(2);
    expect(d.errLines.text()).toContain('which apps?');
    const e = io(w, miniPc());
    expect(await runRemote({ apps: ['nope'] }, e)).toBe(2);
    expect(e.errLines.text()).toContain('nope is not in the catalog');
    for (const z of [a, b, c, d, e]) expect(z.run.calls.some((k) => k.program === 'ssh' || k.program === 'scp')).toBe(false);
  });

  it('a key file inside a git repository is not copied (the leased services wait)', async () => {
    const w = world();
    const inRepo = makeFile(path.join(w.base, 'rawe_ceek', 'keys', 'rawe.json'));
    const x = io(w, miniPc(), { ...w.env, DESKTOP_KIT_KEY_RAWE_CEEK: inRepo });
    expect(await runRemote({ apps: ['rawe-ceek'], dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain('  none');
    expect(x.outLines.text()).toContain('Rawe Ceek: no key file found here');
  });
});

/** The answers the mini PC's setup was given over stdin. */
const answersOf = (run: FakeRunner): Record<string, unknown> => {
  const call = run.calls.find((c) => c.program === 'ssh' && c.args.at(-1)?.endsWith('--answers -'));
  return JSON.parse(call?.options.input ?? '{}') as Record<string, unknown>;
};
/** A git worktree's .git file (gitdir with forward slashes, as git writes it). */
const worktreeGitFile = (kit: string, mainCheckout: string) => writeFileSync(path.join(kit, '.git'), `gitdir: ${mainCheckout.replace(/\\/g, '/')}/.git/worktrees/${path.basename(kit)}\n`);

describe('remote: the apps\' folder on the mini PC is never taken from this PC', () => {
  it('without --apps-folder the answers name none (the mini PC uses its setup.json, else beside its kit), whatever this PC\'s setup.json says', async () => {
    const w = world();
    saveState(w.home, { role: 'pc', appsFolder: 'D:\\this-pc-apps' });
    const run = miniPc();
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(0);
    expect(answersOf(run)).not.toHaveProperty('appsFolder');
    expect(JSON.stringify(run.calls)).not.toContain('this-pc-apps');
    const line = x.outLines.list.find((l) => l.startsWith('the mini PC: desktop-kit in '));
    expect(line).toContain("the apps in the folder the mini PC's own setup.json names, else beside its kit (C:\\)");
    expect(line).toContain('nothing is taken from this PC');
    expect(line).not.toContain('this-pc-apps');
    expect(line).not.toContain(w.base);
  });

  it('--apps-folder goes to the setup there as given (quotes cleaned) and is shown', async () => {
    const w = world();
    const run = miniPc();
    const x = io(w, run);
    expect(await runRemote({ apps: ['rawe-ceek'], appsFolder: '"C:\\git_personal"' }, x)).toBe(0);
    expect(answersOf(run)).toMatchObject({ role: 'mini', appsFolder: 'C:\\git_personal' });
    expect(x.outLines.list.find((l) => l.startsWith('the mini PC: desktop-kit in '))).toContain('the apps in C:\\git_personal (--apps-folder)');
    const unc = io(w, miniPc());
    expect(await runRemote({ apps: ['rawe-ceek'], appsFolder: '\\\\nas\\apps', dryRun: true }, unc)).toBe(0);
  });

  it('--apps-folder must be a full Windows path: refused before anything connects', async () => {
    const w = world();
    for (const bad of ['apps', '.\\apps', '/home/me/apps', 'C:', 'C:apps', '', '\\\\server']) {
      const run = miniPc();
      const x = io(w, run);
      expect(await runRemote({ apps: ['rawe-ceek'], appsFolder: bad }, x)).toBe(2);
      expect(x.errLines.text()).toContain('--apps-folder is a folder on the mini PC and must be a full Windows path');
      expect(run.calls).toEqual([]);
    }
    for (const good of ['C:\\', 'C:/apps', 'D:\\git_personal\\apps', '\\\\nas\\share']) expect(isFullWindowsPath(good)).toBe(true);
  });
});

describe('remote: an app whose repository the mini PC cannot read (a private one, no login there)', () => {
  const NO_LOGIN = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
  const BUNDLES = `${LAD}\\desktop-kit\\bundles`;
  const BRICK_BUNDLE = `${BUNDLES}\\brickbudget.bundle`;
  /** The mini PC reads rawe_ceek but not budget-tracker; this PC's git knows origin/main at abc1234; `more` answers first. */
  const privateBrick = (more: Reply = () => undefined, o: { origin?: boolean } = {}): FakeRunner => miniPc({
    extra: (p, a, options) => {
      const forced = more(p, a, options);
      if (forced) return forced;
      const last = a.at(-1) ?? '';
      if (p === 'ssh' && isProbe(last) && last.includes('budget-tracker')) return { code: 128, stderr: `${NO_LOGIN}\n` };
      if (p === 'git' && a.includes('symbolic-ref')) return o.origin === false ? { code: 1 } : { stdout: 'origin/main\n' };
      if (p === 'git' && a.includes('--verify')) return { code: 1 };
      if (p === 'git' && a.includes('--short')) return { stdout: 'abc1234\n' };
      return undefined;
    },
  });
  const sshCommands = (run: FakeRunner) => run.calls.filter((c) => c.program === 'ssh').map((c) => (c.args.at(-1) ?? '').replace(TOOL_PATH, ''));
  const gitOnThisPc = (run: FakeRunner) => run.calls.filter((c) => c.program === 'git');
  const leftOver = (w: ReturnType<typeof world>) => (existsSync(w.home) ? readdirSync(w.home).filter((n) => n.startsWith('bundles-')) : []);

  it('asks the mini PC (no login question) whether it can read each repository, and bundles only what it cannot', async () => {
    const w = world();
    let madeAt = '';
    let folderThere = false;
    const run = privateBrick((p, a) => {
      if (p === 'scp' && a.at(-1)?.endsWith('brickbudget.bundle')) { madeAt = a.at(-2) ?? ''; folderThere = existsSync(path.dirname(madeAt)); }
      return undefined;
    });
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);

    // the probes: rawe_ceek and budget-tracker, with the no-login variables set in the command (no prompt hangs ssh)
    const probes = run.calls.filter((c) => c.program === 'ssh' && isProbe(c.args.at(-1) ?? ''));
    expect(probes.map((c) => (c.args.at(-1) ?? '').replace(TOOL_PATH, ''))).toEqual([
      probe('https://github.com/zgyorkei/rawe_ceek.git'),
      probe('https://github.com/zgyorkei/budget-tracker'),
    ]);
    expect(probes.every((c) => c.options.timeoutMs === 120_000)).toBe(true);
    expect(x.outLines.list).toContain('Rawe Ceek: the mini PC can read https://github.com/zgyorkei/rawe_ceek.git: it clones and pulls it itself');
    expect(x.outLines.list).toContain(`BrickBudget: the mini PC cannot read https://github.com/zgyorkei/budget-tracker (${NO_LOGIN}): its pushed commits go as a git bundle`);

    // this PC (which has the access) makes the bundle from origin's default branch: pushed commits only
    const file = path.join(w.base, 'budget-tracker');
    const gitArgs = gitOnThisPc(run).map((c) => c.args);
    expect(gitArgs).toEqual([
      ['-C', file, 'fetch', '--quiet', 'origin'],
      ['-C', file, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'],
      ['-C', file, 'bundle', 'create', '--quiet', madeAt, 'refs/remotes/origin/main'],
      ['-C', file, 'rev-parse', '--short', 'refs/remotes/origin/main'],
    ]);
    expect(gitOnThisPc(run)[0].options).toEqual({ extraEnv: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    expect(x.outLines.list).toContain(`BrickBudget: bundle of origin/main at abc1234 made from ${file}`);

    // the file is made in a folder of its own under this PC's service home (never the system temp folder), then taken away
    expect(path.basename(madeAt)).toBe('brickbudget.bundle');
    expect(path.dirname(path.dirname(madeAt))).toBe(w.home);
    expect(path.basename(path.dirname(madeAt)).startsWith('bundles-')).toBe(true);
    expect(folderThere).toBe(true);
    expect(leftOver(w)).toEqual([]);

    // scp carries the file into the mini PC's profile (the key copy after it), ssh makes the folder first and deletes the file at the end
    const scp = run.calls.filter((c) => c.program === 'scp').map((c) => c.args);
    expect(scp).toEqual([
      [...sshOptions(w.sshKey), madeAt, `${USER}@minipc:C:/Users/${USER}/AppData/Local/desktop-kit/bundles/brickbudget.bundle`],
      [...sshOptions(w.sshKey), w.key, `${USER}@minipc:C:/Users/${USER}/AppData/Local/desktop-kit/service/lease/keys/rawe-ceek.json`],
    ]);
    const commands = sshCommands(run);
    expect(commands.filter((c) => c.includes('bundles'))).toEqual([`if not exist "${BUNDLES}" mkdir "${BUNDLES}"`, `del /q "${BRICK_BUNDLE}"`]);
    expect(commands.at(-1)).toBe(`del /q "${BRICK_BUNDLE}"`);
    expect(commands.findIndex(isProbe)).toBeLessThan(commands.findIndex((c) => c.includes('bundles')));
    expect(x.outLines.list).toContain('copied the bundle of BrickBudget');

    // the setup there is told the bundle's path (brickbudget only), nothing else about it
    expect(answersOf(run)).toEqual({
      role: 'mini', tray: false, quietHour: '04:00', variables: false, start: false,
      apps: { 'rawe-ceek': { key: 'profile', asks: {} }, brickbudget: { bundle: BRICK_BUNDLE, asks: { site: 'https://brickbudget.gykovacszoltan.hu' } } },
    });
  });

  it('carries no credential: not a token, not a secret value, not a stored login, in any command, input or line shown', async () => {
    const w = world();
    const run = privateBrick();
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(0);
    // (the plan's own line says "no credential", so the words are checked in what runs, and the tokens' shapes in everything)
    expect(JSON.stringify(run.calls)).not.toMatch(/credential|password|\btoken\b/i);
    const everything = `${JSON.stringify(run.calls)}\n${x.outLines.text()}\n${x.errLines.text()}`;
    expect(everything).not.toMatch(/ghp_|github_pat_|gho_|ghs_|password|\btoken\b/i);
    expect(everything).not.toContain('@github.com');
    // the local git calls and the scp of the bundle take no value from the environment: the setup's variable values stay out of them
    for (const c of run.calls.filter((k) => k.program === 'git' || (k.program === 'scp' && k.args.at(-1)?.endsWith('.bundle')))) {
      for (const v of SECRET_VALUES) expect(JSON.stringify(c)).not.toContain(v);
      expect(c.options.env).toBeUndefined();
    }
  });

  it('when the mini PC can read every repository nothing is bundled: no git here, no bundle there', async () => {
    const w = world();
    const run = miniPc();
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(0);
    expect(gitOnThisPc(run)).toEqual([]);
    expect(run.calls.filter((c) => c.program === 'scp' && c.args.at(-1)?.endsWith('.bundle'))).toEqual([]);
    expect(sshCommands(run).some((c) => c.includes('bundles'))).toBe(false);
    expect(JSON.stringify(answersOf(run))).not.toContain('bundle');
    expect(x.outLines.list.filter((l) => l.includes('the mini PC can read'))).toHaveLength(2);
    expect(leftOver(w)).toEqual([]);
  });

  it('the file there is deleted and the folder here removed also when a later step fails', async () => {
    const w = world();
    const run = privateBrick((p, a) => (p === 'ssh' && a.at(-1)?.endsWith('--answers -') ? { code: 1, stdout: 'setup stopped\r\n' } : undefined));
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(1);
    expect(sshCommands(run).at(-1)).toBe(`del /q "${BRICK_BUNDLE}"`);
    expect(leftOver(w)).toEqual([]);
  });

  it('a folder here that is no git clone cannot make a bundle: said, with the two ways out, and stopped before anything is sent', async () => {
    const w = world();
    rmSync(path.join(w.base, 'budget-tracker', '.git'), { recursive: true, force: true });
    const run = privateBrick();
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(1);
    expect(x.errLines.text()).toContain(`BrickBudget: ${path.join(w.base, 'budget-tracker')} on this PC is not a git clone, so there is nothing to make a bundle from`);
    expect(x.errLines.text()).toContain('a deploy key or a sign-in');
    expect(run.calls.some((c) => c.program === 'scp' || c.program === 'git')).toBe(false);
    expect(sshCommands(run).some((c) => c.includes('--answers'))).toBe(false);
    expect(leftOver(w)).toEqual([]);
  });

  it('a clone with no origin/main or origin/master to send is a stop with the reason, and nothing is copied', async () => {
    const w = world();
    const run = privateBrick(undefined, { origin: false });
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(1);
    expect(x.errLines.text()).toContain(`BrickBudget: ${path.join(w.base, 'budget-tracker')} has no origin/main or origin/master to send`);
    expect(run.calls.some((c) => c.program === 'scp')).toBe(false);
    expect(leftOver(w)).toEqual([]);
  });

  it('a failed git bundle create is said (its first line only) and stops the run', async () => {
    const w = world();
    const run = privateBrick((p, a) => (p === 'git' && a.includes('bundle') ? { code: 128, stderr: 'fatal: Refusing to create empty bundle.\nmore\n' } : undefined));
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(1);
    expect(x.errLines.text()).toBe('BrickBudget: git bundle create failed: fatal: Refusing to create empty bundle.');
    expect(leftOver(w)).toEqual([]);
  });

  it('a failed scp of the bundle stops the run and names the app, not a value', async () => {
    const w = world();
    const run = privateBrick((p, a) => (p === 'scp' && a.at(-1)?.endsWith('.bundle') ? { code: 1, stderr: 'scp: connection lost' } : undefined));
    const x = io(w, run);
    expect(await runRemote({ apps: APPS }, x)).toBe(1);
    expect(x.errLines.text()).toContain('copying the bundle of BrickBudget');
    expect(sshCommands(run).some((c) => c.includes('--answers'))).toBe(false);
    expect(leftOver(w)).toEqual([]);
  });

  it('--dry-run says the bundle path exists and connects to nothing', async () => {
    const w = world();
    const run = privateBrick();
    const x = io(w, run);
    expect(await runRemote({ apps: APPS, dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain('an app whose repository the mini PC cannot read (a private one, no login there) gets its pushed commits as a git bundle made from the folder above and copied with scp (no credential; checked on the mini PC, then deleted)');
    expect(run.calls.filter((c) => c.program !== 'reg').map((c) => [c.program, ...c.args])).toEqual([['ssh-keygen', '-F', 'minipc']]);
    expect(leftOver(w)).toEqual([]);
  });
});

describe('remote: where the apps\' manifests are read (on this PC)', () => {
  /** A kit folder that is a git worktree of base/main/desktop-kit, the apps beside that main checkout, none beside the worktree. */
  function worktreeWorld() {
    const w = world();
    const wtKit = makeKit(path.join(w.base, 'wt'));
    const main = path.join(w.base, 'apps-home', 'desktop-kit');
    mkdirSync(main, { recursive: true });
    makeApp(path.join(w.base, 'apps-home', 'rawe_ceek'), raweManifest);
    makeApp(path.join(w.base, 'apps-home', 'budget-tracker'), brickManifest);
    return { w, wtKit, main, appsHome: path.join(w.base, 'apps-home') };
  }

  it('stops with the folders it looked in and --apps-source when the apps are not where it looks (a kit folder that is no worktree)', async () => {
    const { w, wtKit } = worktreeWorld();
    const run = miniPc();
    const x = { ...io(w, run), kitDir: wtKit };
    expect(await runRemote({ apps: ['rawe-ceek'] }, x)).toBe(1);
    expect(x.errLines.list[0]).toBe(`Rawe Ceek: no desktop-kit.app.json found on this PC (looked in ${path.join(w.base, 'wt', 'rawe_ceek')})`);
    expect(x.errLines.list[1]).toBe('say where the apps are with --apps-source <the folder on this PC that holds rawe_ceek>');
    expect(run.calls.some((c) => c.program === 'ssh' || c.program === 'scp')).toBe(false);
  });

  it('--apps-source says where the apps are, and the output says which folder each manifest came from', async () => {
    const { w, wtKit, appsHome } = worktreeWorld();
    const run = miniPc();
    const x = { ...io(w, run), kitDir: wtKit };
    expect(await runRemote({ apps: APPS, appsSource: appsHome, dryRun: true }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    expect(x.outLines.list).toContain("the apps' manifests, read on this PC:");
    expect(x.outLines.list).toContain(`  Rawe Ceek: ${path.join(appsHome, 'rawe_ceek')} (--apps-source)`);
    expect(x.outLines.list).toContain(`  BrickBudget: ${path.join(appsHome, 'budget-tracker')} (--apps-source)`);
  });

  it('--apps-source comes first, also where the apps are beside the kit too', async () => {
    const { w, appsHome } = worktreeWorld();
    const x = io(w, miniPc());
    expect(await runRemote({ apps: ['rawe-ceek'], appsSource: appsHome, dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain(`  Rawe Ceek: ${path.join(appsHome, 'rawe_ceek')} (--apps-source)`);
    const y = io(w, miniPc());
    expect(await runRemote({ apps: ['rawe-ceek'], dryRun: true }, y)).toBe(0);
    expect(y.outLines.list).toContain(`  Rawe Ceek: ${path.join(w.base, 'rawe_ceek')} (beside the kit folder)`);
  });

  it('a given --apps-source that is not a folder is refused, and an app missing there is looked for elsewhere', async () => {
    const { w, appsHome } = worktreeWorld();
    const run = miniPc();
    const x = io(w, run);
    const missing = path.join(w.base, 'no-such-folder');
    expect(await runRemote({ apps: ['rawe-ceek'], appsSource: missing }, x)).toBe(2);
    expect(x.errLines.text()).toBe(`--apps-source ${missing} is not a folder on this PC (it is the folder that holds the apps' folders, like C:\\git_personal)`);
    expect(run.calls).toEqual([]);
    // an --apps-source with only some of the apps: the others are found beside the kit
    const empty = path.join(w.base, 'only-one');
    makeApp(path.join(empty, 'rawe_ceek'), raweManifest);
    const y = io(w, miniPc());
    expect(await runRemote({ apps: APPS, appsSource: empty, dryRun: true }, y)).toBe(0);
    expect(y.outLines.list).toContain(`  Rawe Ceek: ${path.join(empty, 'rawe_ceek')} (--apps-source)`);
    expect(y.outLines.list).toContain(`  BrickBudget: ${path.join(w.base, 'budget-tracker')} (beside the kit folder)`);
    expect(appsHome).toBeTruthy();
  });

  it('a kit folder that is a git worktree finds the apps beside its main checkout, with no --apps-source and no setup.json', async () => {
    const { w, wtKit, main, appsHome } = worktreeWorld();
    worktreeGitFile(wtKit, main);
    const x = { ...io(w, miniPc()), kitDir: wtKit };
    expect(await runRemote({ apps: APPS, dryRun: true }, x)).toBe(0);
    expect(x.errLines.list).toEqual([]);
    expect(x.outLines.list).toContain(`  Rawe Ceek: ${path.join(appsHome, 'rawe_ceek')} (beside ${main}, which the kit folder is a worktree of)`);
  });

  it('an app whose working tree has no manifest yet is read from its clone\'s origin, and the output says so', async () => {
    const { w, appsHome } = worktreeWorld();
    rmSync(path.join(appsHome, 'budget-tracker', 'desktop-kit.app.json'));
    const run = miniPc({ extra: (p, a) => (p === 'git' && a.includes('origin/HEAD:desktop-kit.app.json') ? { stdout: JSON.stringify(brickManifest) } : undefined) });
    const x = io(w, run);
    expect(await runRemote({ apps: ['brickbudget'], appsSource: appsHome, dryRun: true }, x)).toBe(0);
    expect(x.outLines.list).toContain(`  BrickBudget: ${path.join(appsHome, 'budget-tracker')} (--apps-source; the clone's origin, its working tree has no manifest yet)`);
    expect(run.calls.find((c) => c.program === 'git')?.args.slice(0, 2)).toEqual(['-C', path.join(appsHome, 'budget-tracker')]);
  });

  it('a wrong manifest in the first folder is reported, not skipped for another folder', async () => {
    const { w, appsHome } = worktreeWorld();
    writeFileSync(path.join(appsHome, 'rawe_ceek', 'desktop-kit.app.json'), '{ not json');
    const x = io(w, miniPc());
    expect(await runRemote({ apps: ['rawe-ceek'], appsSource: appsHome, dryRun: true }, x)).toBe(1);
    expect(x.errLines.text()).toContain('is not valid JSON');
  });
});

describe('the pieces', () => {
  it('mainCheckoutOf: the main checkout of a worktree (absolute or relative gitdir), else nothing', () => {
    const base = tempDir();
    const main = path.join(base, 'main', 'desktop-kit');
    const wt = path.join(base, 'wt', 'desktop-kit@X');
    mkdirSync(wt, { recursive: true });
    worktreeGitFile(wt, main);
    expect(mainCheckoutOf(wt)).toBe(path.normalize(main));
    const text = (t: string) => () => t;
    expect(mainCheckoutOf(wt, text('gitdir: ../../main/desktop-kit/.git/worktrees/desktop-kit@X\n'))).toBe(path.normalize(main));
    expect(mainCheckoutOf(wt, text('gitdir: ' + main.replace(/\\/g, '/').toUpperCase() + '/.GIT/WORKTREES/x\r\n'))).toBe(path.normalize(main.toUpperCase()));
    expect(mainCheckoutOf(wt, text('gitdir: /somewhere/else/.git\n'))).toBeUndefined();
    expect(mainCheckoutOf(wt, text('not a gitdir file'))).toBeUndefined();
    // a normal checkout: .git is a folder, so reading it fails
    mkdirSync(path.join(main, '.git'), { recursive: true });
    expect(mainCheckoutOf(main)).toBeUndefined();
    expect(mainCheckoutOf(path.join(base, 'no-such-folder'))).toBeUndefined();
  });

  it('appFolderCandidates: --apps-source, the app\'s own state folder, beside the kit, beside the main checkout, the state\'s apps folder; none twice', () => {
    const base = tempDir();
    const kit = path.join(base, 'wt', 'desktop-kit@X');
    const main = path.join(base, 'main', 'desktop-kit');
    const entry = { folder: 'rawe_ceek' };
    const state = { apps: { 'rawe-ceek': { folder: path.join(base, 'own', 'rawe') } }, appsFolder: path.join(base, 'state-apps') };
    const readText = () => `gitdir: ${main.replace(/\\/g, '/')}/.git/worktrees/x\n`;
    const list = appFolderCandidates({ entry, id: 'rawe-ceek', appsSource: path.join(base, 'src'), state, kitDir: kit, readText });
    expect(list.map((f) => [f.folder, f.why])).toEqual([
      [path.join(base, 'src', 'rawe_ceek'), '--apps-source'],
      [path.join(base, 'own', 'rawe'), 'this PC\'s setup state'],
      [path.join(base, 'wt', 'rawe_ceek'), 'beside the kit folder'],
      [path.join(base, 'main', 'rawe_ceek'), `beside ${path.normalize(main)}, which the kit folder is a worktree of`],
      [path.join(base, 'state-apps', 'rawe_ceek'), 'this PC\'s setup state (its apps folder)'],
    ]);
    const same = appFolderCandidates({ entry, id: 'rawe-ceek', appsSource: path.join(base, 'wt'), state: null, kitDir: kit, readText: () => { throw new Error('no'); } });
    expect(same.map((f) => f.why)).toEqual(['--apps-source']);
  });

  it('chooseHost: --host first, then DK_MINIPC_HOST, then DK_MINIPC_IP, with its reasons and refusals', async () => {
    const vars = (v: Record<string, string>) => (n: string) => Promise.resolve(v[n]);
    const resolves = () => Promise.resolve({});
    const fails = () => Promise.reject(new Error('ENOTFOUND'));
    expect(await chooseHost({ host: 'mini2', var: vars({ DK_MINIPC_HOST: 'mini' }), lookup: resolves })).toEqual({ host: 'mini2', why: '--host; the name resolves' });
    expect(await chooseHost({ var: vars({ DK_MINIPC_IP: ' 10.0.0.5 ' }), lookup: fails })).toEqual({ host: '10.0.0.5', why: 'DK_MINIPC_IP (no DK_MINIPC_HOST)' });
    await expect(chooseHost({ var: vars({ DK_MINIPC_HOST: 'mini', DK_MINIPC_IP: 'mini.lan' }), lookup: fails })).rejects.toThrow('DK_MINIPC_IP is not an IP address');
    await expect(chooseHost({ var: vars({ DK_MINIPC_HOST: 'mini' }), lookup: fails })).rejects.toThrow('mini did not resolve and DK_MINIPC_IP is not set');
    await expect(chooseHost({ var: vars({}), lookup: fails })).rejects.toThrow('no host: give --host');
  });

  it('setVariablesCommand carries names only, reads each value from stdin, and refuses a bad name', () => {
    const c = setVariablesCommand('pwsh', ['A_B', 'C']);
    expect(c.startsWith('pwsh -NoProfile -NonInteractive -Command "')).toBe(true);
    expect(c).toContain("@('A_B','C')");
    expect(c).toContain('[Console]::In.ReadLine()');
    expect(c).not.toMatch(/ExecutionPolicy|Bypass|-EncodedCommand/i);
    expect(() => setVariablesCommand('pwsh', ["X'); calc; ('"])).toThrow('is not a variable name');
  });

  it('remoteKeyPath is the lease keys folder in the mini PC\'s profile', () => {
    expect(remoteKeyPath(LAD, 'lego-tracker')).toBe(`${LAD}\\desktop-kit\\service\\lease\\keys\\lego-tracker.json`);
  });
});
