// The exe's code (bin/setup-exe/bootstrap.mjs) and the release's 7-Zip guard: the tar reader on hand-built archives
// (ustar prefix, pax and GNU long names, a global header, links, damage), the path checks, the unpacking, the tag
// list, the HTTPS-only download with a fake https.get, and main() end to end with a recording runner and fake
// downloads; the hand-over's PATH after winget installed Git (handOverEnv, and one real hand-over on a PATH without
// Git); then locate7zip's refusals (only C:\Program Files\7-Zip\7z.exe, 26.03 or newer).
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ARCHIVE, DEFAULT_FOLDER, KIT_REPO, USAGE, download, extractTo, handOverEnv, main, readTar, safeRelative, stripTop, tagsFromLsRemote,
} from '../bin/setup-exe/bootstrap.mjs';
import type { TarEntry } from '../bin/setup-exe/bootstrap.mjs';
import { MIN_7ZIP, SEVEN_ZIP, atLeast, locate7zip, parse7zipVersion } from '../scripts/seven-zip.mjs';
import { cleanTemp, fakeNode, fakeRunner, lines, makeFile, npmCli, repoRoot, tempDir, within } from './support/setupFakes.ts';
import type { Reply } from './support/setupFakes.ts';

afterEach(cleanTemp);

// ---- a small tar writer for the tests ----

function header(name: string, o: { type?: string; size?: number; prefix?: string; sizeField?: string } = {}): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100, 'latin1');
  h.write('0000000\0', 108, 'latin1');
  h.write('0000000\0', 116, 'latin1');
  h.write(o.sizeField ?? `${(o.size ?? 0).toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  h.write('00000000000\0', 136, 'latin1');
  h.write(o.type ?? '0', 156, 'latin1');
  h.write('ustar\0', 257, 'latin1');
  h.write('00', 263, 'latin1');
  if (o.prefix) h.write(o.prefix, 345, 155, 'utf8');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}
const padded = (data: Buffer) => Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
function member(name: string, content: string | Buffer = '', o: { type?: string; prefix?: string } = {}): Buffer {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  return Buffer.concat([header(name, { ...o, size: data.length }), padded(data)]);
}
/** One pax record; its length counts bytes, its own digits included. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  return `${len}${body}`;
}
const tar = (...members: Buffer[]) => Buffer.concat([...members, Buffer.alloc(1024)]);
const dir = (name: string) => member(name, '', { type: '5' });

/** A GitHub-like source archive of a tag: the commit in a global header, one top folder. */
function sourceArchive(top: string, files: Record<string, string>, extra: Buffer[] = []): Buffer {
  const parts = [member('pax_global_header', paxRecord('comment', 'c'.repeat(40)), { type: 'g' }), dir(`${top}/`)];
  for (const [name, content] of Object.entries(files)) parts.push(member(`${top}/${name}`, content));
  return zlib.gzipSync(tar(...parts, ...extra));
}

describe('readTar', () => {
  it('reads files, folders, the ustar prefix, pax and GNU long names, and skips the global header', () => {
    const long = `top/${'deep/'.repeat(30)}file.txt`;
    const accented = `top/zoltán-é/${'n'.repeat(110)}.md`;
    const entries = readTar(tar(
      member('pax_global_header', paxRecord('comment', 'abc'), { type: 'g' }),
      dir('top/'),
      member('a.txt', 'hello', { prefix: 'top/sub' }),
      member('PaxHeader', paxRecord('path', long), { type: 'x' }),
      member('ignored-short-name', 'pax'),
      member('PaxHeader', paxRecord('path', accented), { type: 'x' }),
      member('ignored-too', 'accent'),
      member('././@LongLink', `top/${'g'.repeat(120)}.js\0`, { type: 'L' }),
      member('cut', 'gnu'),
      member('top/link', '', { type: '2' }),
      member('top/hard', '', { type: '1' }),
      member('top/fifo', '', { type: '6' }),
      member('top/old-style', 'seven', { type: '7' }),
    ));
    expect(entries.map((e) => [e.name, e.type])).toEqual([
      ['top/', 'dir'],
      ['top/sub/a.txt', 'file'],
      [long, 'file'],
      [accented, 'file'],
      [`top/${'g'.repeat(120)}.js`, 'file'],
      ['top/link', 'symlink'],
      ['top/hard', 'link'],
      ['top/fifo', 'other'],
      ['top/old-style', 'file'],
    ]);
    expect(entries.map((e) => e.data.toString())).toEqual(['', 'hello', 'pax', 'accent', 'gnu', '', '', '', 'seven']);
    expect(entries[1].mode).toBe(0o644);
  });

  it('stops at a damaged header, a cut archive, a bad number or a broken pax record', () => {
    const good = tar(member('a.txt', 'x'), member('b.txt', 'y'));
    const bad = Buffer.from(good);
    bad[1024 + 3] ^= 0xff;
    expect(() => readTar(bad)).toThrow('the archive is damaged (a bad header at byte 1024)');
    expect(() => readTar(Buffer.concat([header('big', { size: 1000 }), Buffer.alloc(512)]))).toThrow('the archive is cut short');
    expect(() => readTar(tar(header('n', { sizeField: '00000000zz\0' })))).toThrow('a tar header has a bad number');
    expect(() => readTar(tar(member('PaxHeader', '99 path=x\n', { type: 'x' }), member('a', 'b')))).toThrow('a tar pax header is broken');
  });

  it('an empty archive has no entries', () => {
    expect(readTar(Buffer.alloc(1024))).toEqual([]);
  });
});

describe('paths and unpacking', () => {
  it('safeRelative keeps plain relative paths and refuses absolute, climbing, drive and stream names', () => {
    expect(safeRelative('a/b.txt')).toBe('a/b.txt');
    expect(safeRelative('./a//b/')).toBe('a/b');
    expect(safeRelative('a\\b')).toBe('a/b');
    for (const bad of ['', '.', '/etc/passwd', 'C:/x', 'c:x', 'a/../../x', '..', 'a:stream', 'a\0b']) expect(safeRelative(bad)).toBeNull();
  });

  it('stripTop drops the one top folder and refuses two tops or an unsafe name', () => {
    const e = (name: string): TarEntry => ({ name, type: 'file', mode: 0o644, data: Buffer.alloc(0) });
    expect(stripTop([e('desktop-kit-0.4.0/'), e('desktop-kit-0.4.0/bin/x.mjs')]).map((x) => x.name)).toEqual(['bin/x.mjs']);
    expect(() => stripTop([e('a/x'), e('b/y')])).toThrow('the archive has no single top folder');
    expect(() => stripTop([e('top/../../evil')])).toThrow('the archive holds an unsafe path: "top/../../evil"');
  });

  it('extractTo writes files and folders, skips links, and never writes outside the folder', () => {
    const base = tempDir();
    const target = path.join(base, 'kit');
    const entries: TarEntry[] = [
      { name: 'bin', type: 'dir', mode: 0o755, data: Buffer.alloc(0) },
      { name: 'bin/x.mjs', type: 'file', mode: 0o644, data: Buffer.from('export {};') },
      { name: 'deep/er/y.txt', type: 'file', mode: 0o644, data: Buffer.from('y') },
      { name: 'link', type: 'symlink', mode: 0o777, data: Buffer.alloc(0) },
    ];
    expect(extractTo(entries, target)).toEqual({ files: 2, skipped: 1 });
    expect(readFileSync(path.join(target, 'bin', 'x.mjs'), 'utf8')).toBe('export {};');
    expect(readFileSync(path.join(target, 'deep', 'er', 'y.txt'), 'utf8')).toBe('y');
    expect(existsSync(path.join(target, 'link'))).toBe(false);
    expect(() => extractTo([{ name: '../escape.txt', type: 'file', mode: 0o644, data: Buffer.from('x') }], target)).toThrow('unsafe path');
    expect(existsSync(path.join(base, 'escape.txt'))).toBe(false);
  });

  it('tagsFromLsRemote keeps vX.Y.Z tags, newest first by number', () => {
    const sha = 'f'.repeat(40);
    const output = [`${sha}\trefs/tags/v0.2.0`, `${sha}\trefs/tags/v0.10.0`, `${sha}\trefs/tags/latest`, `${sha}\trefs/tags/v1.0.0-rc1`, `${sha}\trefs/tags/v0.3.1`, ''].join('\r\n');
    expect(tagsFromLsRemote(output)).toEqual(['v0.10.0', 'v0.3.1', 'v0.2.0']);
    expect(tagsFromLsRemote('')).toEqual([]);
    expect(ARCHIVE('v0.4.0')).toBe('https://github.com/zgyorkei/desktop-kit/archive/refs/tags/v0.4.0.tar.gz');
  });
});

// ---- the download, with a fake https.get ----

interface Answer { status: number; location?: string; body?: string }
function fakeGet(answers: Record<string, Answer>) {
  const asked: { url: string; agent: string }[] = [];
  const get = (u: URL, o: { headers: Record<string, string> }, cb: (res: EventEmitter) => void) => {
    asked.push({ url: u.href, agent: o.headers['user-agent'] });
    const req = Object.assign(new EventEmitter(), { destroy: () => undefined });
    const a = answers[u.href] ?? { status: 404 };
    const res = Object.assign(new EventEmitter(), { statusCode: a.status, headers: a.location ? { location: a.location } : {}, resume: () => undefined });
    setImmediate(() => {
      cb(res);
      if (a.status === 200) {
        res.emit('data', Buffer.from(a.body ?? ''));
        res.emit('end');
      }
    });
    return req;
  };
  return { get, asked };
}

describe('download', () => {
  it('follows a redirect to codeload.github.com and returns the bytes', async () => {
    const f = fakeGet({
      'https://github.com/a.tar.gz': { status: 302, location: 'https://codeload.github.com/a.tar.gz' },
      'https://codeload.github.com/a.tar.gz': { status: 200, body: 'bytes' },
    });
    expect((await download('https://github.com/a.tar.gz', { get: f.get })).toString()).toBe('bytes');
    expect(f.asked).toEqual([
      { url: 'https://github.com/a.tar.gz', agent: 'desktop-kit-setup' },
      { url: 'https://codeload.github.com/a.tar.gz', agent: 'desktop-kit-setup' },
    ]);
  });

  it('refuses http, other hosts (also after a redirect), a bad status, a loop and a too large answer', async () => {
    const f = fakeGet({
      'https://github.com/away': { status: 301, location: 'https://evil.example/x' },
      'https://github.com/loop': { status: 302, location: '/loop' },
      'https://github.com/big': { status: 200, body: 'abcdef' },
    });
    await expect(download('http://github.com/a', { get: f.get })).rejects.toThrow('refused: http://github.com (only https from github.com)');
    await expect(download('https://evil.example/a', { get: f.get })).rejects.toThrow('refused: https://evil.example (only https from github.com)');
    await expect(download('https://github.com/away', { get: f.get })).rejects.toThrow('refused: https://evil.example (only https from github.com)');
    await expect(download('https://github.com/x', { get: f.get })).rejects.toThrow('https://github.com/x answered 404');
    await expect(download('https://github.com/loop', { get: f.get })).rejects.toThrow('too many redirects');
    expect(f.asked.filter((a) => a.url === 'https://github.com/loop')).toHaveLength(6);
    await expect(download('https://github.com/big', { get: f.get, maxBytes: 4 })).rejects.toThrow('the download is too large');
    await expect(download('nope', { get: f.get })).rejects.toThrow('not an address: nope');
    expect(f.asked.some((a) => !a.url.startsWith('https://github.com/'))).toBe(false);
  });
});

// ---- main(), end to end with fakes ----

const SHA = 'e'.repeat(40);
const LS = [`${SHA}\trefs/tags/v0.4.0`, `${SHA}\trefs/tags/v0.5.0`, `${SHA}\trefs/tags/v0.2.0`].join('\n');
const GIT_EXE = 'C:\\Program Files\\Git\\cmd\\git.exe';

function exeWorld(o: { reply?: Reply; archives?: Record<string, Buffer | Error>; exists?: (p: string) => boolean; env?: Env } = {}) {
  const base = tempDir();
  const node = fakeNode(base);
  const folder = path.join(base, 'kit');
  const archives = o.archives ?? {
    'v0.5.0': sourceArchive('desktop-kit-0.5.0', { 'README.md': 'no setup yet' }),
    'v0.4.0': sourceArchive('desktop-kit-0.4.0', { 'bin/desktop-kit-setup.mjs': 'the setup', 'package.json': '{"version":"0.4.0"}' }, [member('desktop-kit-0.4.0/link', '', { type: '2' })]),
  };
  const run = fakeRunner((program, args, options) => {
    const forced = o.reply?.(program, args, options);
    if (forced) return forced;
    if (args[0] === '-p') return { stdout: `26.1.0 ${node}\n` };
    if (args[0] === 'ls-remote') return { stdout: LS };
    return undefined;
  });
  const out = lines();
  const err = lines();
  const downloads: string[] = [];
  const given: { program: string; args: string[]; cwd: string }[] = [];
  const envs: (Env | undefined)[] = [];
  const io = {
    out: out.push, err: err.push, run, exists: o.exists ?? within(base),
    download: (url: string) => {
      downloads.push(url);
      const tag = /tags\/(v[\d.]+)\.tar\.gz$/.exec(url)?.[1] ?? '';
      const a = archives[tag];
      if (a instanceof Error) return Promise.reject(a);
      if (!a) return Promise.reject(new Error(`${url} answered 404`));
      return Promise.resolve(a);
    },
    handOver: (program: string, args: string[], cwd: string, env?: Env) => { given.push({ program, args, cwd }); envs.push(env); return Promise.resolve(7); },
    execPath: path.join(base, 'Downloads', 'desktop-kit-setup.exe'),
    isSea: false,
    env: o.env,
  };
  return { base, node, folder, run, out, err, downloads, given, envs, io };
}
type Env = Record<string, string | undefined>;

/** A world where git is not on the PATH and winget installs it at GIT_EXE (exists says so once it has). */
function gitMissingWorld(env: Env) {
  let installed = false;
  const w = exeWorld({
    env,
    reply: (program, args) => {
      if (program === 'git' && args[0] === '--version') return { code: 1 };
      if (program === 'winget' && args[0] === 'install') { installed = true; return { code: 0 }; }
      return undefined;
    },
  });
  w.io.exists = (p) => (installed && p === GIT_EXE) || within(w.base)(p);
  return w;
}

describe('the exe: main()', () => {
  it('downloads the newest tag that has the setup program, unpacks it, makes a clone, builds it and hands over', async () => {
    const w = exeWorld();
    expect(await main(['--folder', w.folder, '--role', 'pc'], w.io)).toBe(7);
    expect(w.err.list).toEqual([]);
    expect(w.out.list[0]).toMatch(/^desktop-kit-setup\.exe \d+\.\d+\.\d+ \(unsigned, by the decision of 2026-10-22\)$/);
    expect(w.downloads).toEqual([ARCHIVE('v0.5.0'), ARCHIVE('v0.4.0')]);
    expect(w.out.list).toContain('v0.5.0 has no setup program yet, so an older tag is tried');
    expect(w.out.list).toContain(`unpacked 2 files into ${w.folder} (1 links skipped)`);
    expect(readFileSync(path.join(w.folder, 'bin', 'desktop-kit-setup.mjs'), 'utf8')).toBe('the setup');
    expect(readdirSync(w.folder).sort()).toEqual(['bin', 'package.json']);
    expect(w.run.calls.map((c) => [c.program, ...c.args])).toEqual([
      ['winget', '--version'],
      ['git', '--version'],
      ['node', '-p', 'process.versions.node + " " + process.execPath'],
      ['git', 'ls-remote', '--tags', '--refs', KIT_REPO],
      ['git', '-C', w.folder, 'init', '--quiet'],
      ['git', '-C', w.folder, 'remote', 'add', 'origin', KIT_REPO],
      ['git', '-C', w.folder, 'fetch', '--tags', '--quiet', 'origin'],
      ['git', '-C', w.folder, 'checkout', '--quiet', '--force', '--detach', 'v0.4.0'],
      [w.node, npmCli(w.node), 'ci'],
      [w.node, npmCli(w.node), 'run', 'build'],
    ]);
    expect(w.run.calls.slice(-2).every((c) => c.options.cwd === w.folder && c.options.inherit === true)).toBe(true);
    expect(w.given).toEqual([{ program: w.node, args: [path.join(w.folder, 'bin', 'desktop-kit-setup.mjs'), '--from-exe', '--role', 'pc'], cwd: w.folder }]);
  });

  it('hands an existing clone over as it is and, as a single executable, copies itself into it', async () => {
    const w = exeWorld();
    makeFile(path.join(w.folder, 'bin', 'desktop-kit-setup.mjs'), 'setup');
    mkdirSync(path.join(w.folder, '.git'));
    makeFile(w.io.execPath, 'the exe bytes');
    expect(await main(['--folder', w.folder], { ...w.io, isSea: true })).toBe(7);
    expect(w.out.list).toContain(`${w.folder} is already a desktop-kit clone: its setup program takes it from here`);
    expect(readFileSync(path.join(w.folder, 'desktop-kit-setup.exe'), 'utf8')).toBe('the exe bytes');
    expect(w.downloads).toEqual([]);
    expect(w.given[0].args).toEqual([path.join(w.folder, 'bin', 'desktop-kit-setup.mjs'), '--from-exe']);
  });

  it('installs Git with winget when it is missing', async () => {
    let installed = false;
    const w = exeWorld({
      reply: (program, args) => {
        if (program === 'git' && args[0] === '--version') return { code: 1 };
        if (program === 'winget' && args[0] === 'install') { installed = true; return { code: 0 }; }
        return undefined;
      },
    });
    w.io.exists = (p) => (installed && p === GIT_EXE) || within(w.base)(p);
    expect(await main(['--folder', w.folder], w.io)).toBe(7);
    const install = w.run.calls.find((c) => c.args[0] === 'install');
    expect(install?.args).toEqual(['install', '--id', 'Git.Git', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']);
    expect(install?.options.inherit).toBe(true);
    expect(w.out.list).toContain(`Git: ${GIT_EXE}, Node.js: ${w.node}`);
    expect(w.run.calls.find((c) => c.args[0] === 'ls-remote')?.program).toBe(GIT_EXE);
  });

  it('after winget installed Git, the hand-over gets a PATH that starts with the Git cmd folder (its key as spelled)', async () => {
    const w = gitMissingWorld({ Path: 'C:\\Windows\\system32;C:\\Windows', SystemRoot: 'C:\\Windows' });
    expect(await main(['--folder', w.folder], w.io)).toBe(7);
    expect(w.given).toHaveLength(1);
    expect(w.envs).toEqual([{ Path: 'C:\\Program Files\\Git\\cmd;C:\\Windows\\system32;C:\\Windows', SystemRoot: 'C:\\Windows' }]);

    const upper = gitMissingWorld({ PATH: 'C:\\Windows' });
    expect(await main(['--folder', upper.folder], upper.io)).toBe(7);
    expect(upper.envs).toEqual([{ PATH: 'C:\\Program Files\\Git\\cmd;C:\\Windows' }]);
  });

  it('with git already on the PATH, the hand-over gets the environment as it is', async () => {
    const env = { Path: 'C:\\Program Files\\Git\\cmd;C:\\Windows' };
    const w = exeWorld({ env });
    expect(await main(['--folder', w.folder], w.io)).toBe(7);
    expect(w.envs).toEqual([env]);
    expect(w.envs[0]).not.toBe(env);
  });

  it.skipIf(process.platform !== 'win32' || !existsSync(GIT_EXE))(
    'a real hand-over on a PATH without Git, after winget installed it: the setup program finds git by its bare name',
    async () => {
      const w = exeWorld();
      // the PATH this process read before the install: every folder that holds a git.exe taken out. It is set on
      // process.env itself (and main gets no io.env), as in the real exe, so a hand-over that passed no env would
      // inherit it and the setup program would not find git.
      const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
      const before = process.env[key];
      const kept = String(before ?? '').split(';').filter((p) => p.trim() !== '' && !existsSync(path.join(p.replace(/^"|"$/g, ''), 'git.exe')));
      const stale: Env = { ...process.env, [key]: kept.join(';') };
      expect(spawnSync('git', ['--version'], { cwd: w.base, env: stale, shell: false, stdio: 'ignore' }).status).not.toBe(0);
      // an existing clone whose setup program runs bare `git --version` (as setup.mjs:148 does), exit 3 when it fails
      makeFile(path.join(w.folder, 'bin', 'desktop-kit-setup.mjs'),
        "import { spawnSync } from 'node:child_process';\nprocess.exit(spawnSync('git', ['--version'], { shell: false, stdio: 'ignore' }).status === 0 ? 0 : 3);\n");
      mkdirSync(path.join(w.folder, '.git'));
      let installed = false;
      const run = fakeRunner((program, args) => {
        if (program === 'git' && args[0] === '--version') return { code: 1 };
        if (program === 'winget' && args[0] === 'install') { installed = true; return { code: 0 }; }
        if (args[0] === '-p') return { stdout: `26.1.0 ${process.execPath}\n` };
        return undefined;
      });
      const exists = (p: string) => (installed && p === GIT_EXE) || within(w.base)(p);
      process.env[key] = stale[key];
      let code: number;
      try {
        code = await main(['--folder', w.folder], { ...w.io, run, exists, env: undefined, handOver: undefined });
      } finally {
        if (before === undefined) delete process.env[key];
        else process.env[key] = before;
      }
      expect(code).toBe(0);
      expect(run.calls.find((c) => c.args[0] === 'install')?.args.slice(0, 3)).toEqual(['install', '--id', 'Git.Git']);
      expect(w.err.list).toEqual([]);
      expect(w.out.list).toContain(`Git: ${GIT_EXE}, Node.js: ${process.execPath}`);
    },
    30_000,
  );

  it('refuses a folder that is there and not empty, and a missing --folder path', async () => {
    const w = exeWorld();
    makeFile(path.join(w.folder, 'notes.txt'), 'mine');
    expect(await main(['--folder', w.folder], w.io)).toBe(1);
    expect(w.err.list).toEqual([`${w.folder} is there and is not empty: give another folder with --folder`]);
    expect(w.run.calls.some((c) => c.args[0] === 'ls-remote')).toBe(false);
    expect(await main(['--folder'], w.io)).toBe(2);
    expect(w.err.list.at(-1)).toBe('--folder needs a path');
  });

  it('stops without winget when Git or Node.js is missing', async () => {
    const w = exeWorld({ reply: (program) => (program === 'winget' || program === 'git' ? { code: 1 } : undefined) });
    expect(await main(['--folder', w.folder], w.io)).toBe(1);
    expect(w.err.text()).toContain('winget is missing');
    expect(w.given).toEqual([]);
  });

  it('stops on no tags, a refused download, a broken or unsafe archive, and a failed git step', async () => {
    const noTags = exeWorld({ reply: (_p, args) => (args[0] === 'ls-remote' ? { code: 128, stderr: 'fatal' } : undefined) });
    expect(await main(['--folder', noTags.folder], noTags.io)).toBe(1);
    expect(noTags.err.list).toEqual([`no desktop-kit tag could be read from ${KIT_REPO}`]);

    const refused = exeWorld({ archives: { 'v0.5.0': new Error('refused: https://evil.example (only https from github.com)') } });
    expect(await main(['--folder', refused.folder], refused.io)).toBe(1);
    expect(refused.err.list).toEqual(['refused: https://evil.example (only https from github.com)']);

    const broken = exeWorld({ archives: { 'v0.5.0': Buffer.from('not a gzip') } });
    expect(await main(['--folder', broken.folder], broken.io)).toBe(1);
    expect(broken.err.text()).toContain('the archive of v0.5.0 could not be read');
    expect(existsSync(broken.folder)).toBe(false);

    const unsafe = exeWorld({ archives: { 'v0.5.0': zlib.gzipSync(tar(dir('desktop-kit-0.5.0/'), member('desktop-kit-0.5.0/../../evil.txt', 'x'))) } });
    expect(await main(['--folder', unsafe.folder], unsafe.io)).toBe(1);
    expect(unsafe.err.text()).toContain('the archive holds an unsafe path');
    expect(existsSync(path.join(unsafe.base, 'evil.txt'))).toBe(false);

    const gitFails = exeWorld({ reply: (_p, args) => (args[2] === 'fetch' ? { code: 128, stderr: 'fatal: unable to access the remote' } : undefined) });
    expect(await main(['--folder', gitFails.folder], gitFails.io)).toBe(1);
    expect(gitFails.err.list).toEqual([`git fetch failed in ${gitFails.folder}: fatal: unable to access the remote`]);
    expect(gitFails.given).toEqual([]);
  });

  it('update: the kit beside the exe runs its own update, and an older exe says that is fine', async () => {
    const w = exeWorld();
    const kit = path.join(w.base, 'installed');
    makeFile(path.join(kit, 'bin', 'desktop-kit-setup.mjs'), 'setup');
    writeFileSync(path.join(kit, 'package.json'), '{"version":"9.9.9"}');
    expect(await main(['update', '--check'], { ...w.io, execPath: path.join(kit, 'desktop-kit-setup.exe') })).toBe(7);
    expect(w.given).toEqual([{ program: w.node, args: [path.join(kit, 'bin', 'desktop-kit-setup.mjs'), 'update', '--check'], cwd: kit }]);
    expect(w.out.text()).toContain('is older than the kit (9.9.9)');
    expect(w.run.calls.some((c) => c.program === 'winget' || c.args[0] === 'ls-remote')).toBe(false);
  });

  it('update without a kit gives 2, without Node.js gives 1', async () => {
    const w = exeWorld();
    const none = path.join(w.base, 'none');
    expect(await main(['update', '--folder', none], w.io)).toBe(2);
    expect(w.err.list).toEqual([`no desktop-kit with the setup program in ${none}: run the exe without "update" first`]);
    const v = exeWorld({ reply: (_p, args) => (args[0] === '-p' ? { code: 1 } : undefined) });
    makeFile(path.join(v.folder, 'bin', 'desktop-kit-setup.mjs'));
    expect(await main(['update', '--folder', v.folder], v.io)).toBe(1);
    expect(v.err.text()).toContain('Node.js 22 or newer is missing');
  });

  it('--help prints the usage, which tells to check the SHA-256, and runs nothing', async () => {
    const w = exeWorld();
    expect(await main(['--help'], w.io)).toBe(0);
    expect(w.out.list).toEqual([USAGE]);
    expect(USAGE).toContain('Unsigned, by the decision of 2026-10-22: check its SHA-256 against SHA256SUMS');
    expect(USAGE).toContain(DEFAULT_FOLDER);
    expect(w.run.calls).toEqual([]);
  });
});

describe('handOverEnv', () => {
  const GIT_CMD = 'C:\\Program Files\\Git\\cmd';

  it('puts the folder of a full git path first, keeping the key as spelled and the other variables', () => {
    expect(handOverEnv({ Path: 'C:\\Windows', USERPROFILE: 'C:\\Users\\zoltán' }, GIT_EXE)).toEqual({ Path: `${GIT_CMD};C:\\Windows`, USERPROFILE: 'C:\\Users\\zoltán' });
    expect(handOverEnv({ PATH: 'C:\\Windows' }, GIT_EXE)).toEqual({ PATH: `${GIT_CMD};C:\\Windows` });
    expect(handOverEnv({ path: 'C:\\Windows' }, GIT_EXE)).toEqual({ path: `${GIT_CMD};C:\\Windows` });
    expect(handOverEnv({ Path: 'C:\\Windows;;' }, 'D:\\tools\\git\\bin\\git.exe')).toEqual({ Path: 'D:\\tools\\git\\bin;C:\\Windows' });
  });

  it('makes a Path when there is none, and never adds the folder twice', () => {
    expect(handOverEnv({}, GIT_EXE)).toEqual({ Path: GIT_CMD });
    for (const there of [GIT_CMD, `${GIT_CMD}\\`, 'c:\\program files\\git\\CMD', `"${GIT_CMD}"`]) {
      const env = { Path: `C:\\Windows;${there}` };
      expect(handOverEnv(env, GIT_EXE)).toEqual(env);
    }
  });

  it('leaves the environment as it is for a bare git or none, and never changes the one it was given', () => {
    const env = { Path: 'C:\\Windows' };
    expect(handOverEnv(env, 'git')).toEqual(env);
    expect(handOverEnv(env, undefined)).toEqual(env);
    expect(handOverEnv(env, GIT_EXE)).not.toBe(env);
    expect(env).toEqual({ Path: 'C:\\Windows' });
  });
});

describe('the 7-Zip guard', () => {
  it('reads the version 7z.exe prints and compares it with 26.03', () => {
    expect(parse7zipVersion('\r\n7-Zip 26.03 (x64) : Copyright (c) 1999-2026 Igor Pavlov : 2026-03-01\r\n')).toEqual([26, 3]);
    expect(parse7zipVersion('7-Zip [64] 16.04 : Copyright (c) 1999-2016 Igor Pavlov')).toEqual([16, 4]);
    expect(parse7zipVersion('nothing here')).toBeNull();
    expect(MIN_7ZIP).toEqual([26, 3]);
    expect([atLeast([26, 3]), atLeast([26, 10]), atLeast([27, 0]), atLeast([26, 2]), atLeast([25, 99])]).toEqual([true, true, true, false, false]);
  });

  it('takes only C:\\Program Files\\7-Zip\\7z.exe, version 26.03 or newer', () => {
    const there = () => true;
    const prints = (s: string) => () => s;
    expect(locate7zip({ candidate: 'C:\\repo\\node_modules\\7zip-bin\\win\\x64\\7z.exe', exists: there, run: prints('7-Zip 26.03') }))
      .toEqual({ ok: false, problem: `C:\\repo\\node_modules\\7zip-bin\\win\\x64\\7z.exe is a bundled 7-Zip; only ${SEVEN_ZIP} is used` });
    expect(locate7zip({ candidate: 'C:\\Program Files\\7-Zip\\7za.exe', exists: there, run: prints('7-Zip 26.03') }).ok).toBe(false);
    expect(locate7zip({ candidate: 'D:\\tools\\7z.exe', exists: there, run: prints('7-Zip 26.03') }))
      .toEqual({ ok: false, problem: `D:\\tools\\7z.exe is not ${SEVEN_ZIP}; only the installed 7-Zip is used` });
    expect(locate7zip({ exists: () => false })).toEqual({ ok: false, problem: `7-Zip is not installed at ${SEVEN_ZIP} (winget install 7zip.7zip)` });
    expect(locate7zip({ exists: there, run: () => { throw new Error('spawn EPERM\nmore'); } })).toEqual({ ok: false, problem: `${SEVEN_ZIP} did not run (spawn EPERM)` });
    expect(locate7zip({ exists: there, run: prints('hello') })).toEqual({ ok: false, problem: `${SEVEN_ZIP} did not tell its version` });
    expect(locate7zip({ exists: there, run: prints('7-Zip 24.09 (x64)') })).toEqual({ ok: false, problem: `${SEVEN_ZIP} is 7-Zip 24.09; 26.03 or newer is required` });
    const calls: string[][] = [];
    expect(locate7zip({ exists: there, run: (file, args) => { calls.push([file, ...args]); return '7-Zip 26.03 (x64)'; } })).toEqual({ ok: true, exe: SEVEN_ZIP, version: '26.03' });
    expect(calls).toEqual([[SEVEN_ZIP, 'i']]);
  });

  it('the build script packs only through the guard and has no signing step', () => {
    const script = readFileSync(path.join(repoRoot, 'scripts', 'build-setup-exe.mjs'), 'utf8');
    expect(script).toContain("import { locate7zip } from './seven-zip.mjs'");
    expect(script).toContain('--build-sea');
    expect(script).not.toMatch(/signtool|-ExecutionPolicy|7za\b|shell:\s*true/i);
  });
});
