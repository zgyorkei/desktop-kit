import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../src/create/cli';
import {
  APP_NAME, assertAppName, assertPort, createApp, envNameOf, escapeTitle, fillTokens, nextFreePort, nextSteps, portsInUse,
  targetPath, templateFiles, titleOf, titleTargetOf,
} from '../src/create/index';

const root = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dk-create-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('desktop-kit create: names, titles and ports', () => {
  it('takes lower case names of at most 42 characters, so <name>-daily stays a service name', () => {
    for (const ok of ['a', 'brick-tracker', 'app2', 'x'.repeat(42)]) expect(APP_NAME.test(ok), ok).toBe(true);
    for (const bad of ['', '-a', 'Brick', 'a_b', 'a b', 'x'.repeat(43), '../a']) expect(APP_NAME.test(bad), bad).toBe(false);
    expect(() => assertAppName('Not-ok')).toThrow(/lower case/);
  });

  it('makes a title and an environment prefix from the name', () => {
    expect(titleOf('brick-tracker')).toBe('Brick Tracker');
    expect(titleOf('app2')).toBe('App2');
    expect(envNameOf('brick-tracker')).toBe('BRICK_TRACKER');
  });

  it('reads the ports in use from the README\'s Ports table, and stops at the next section', () => {
    const readme = ['# x', '## Ports', '', '| App | Port |', '| --- | --- |', '| Brick Tracker | 47321 |', '| SmakMal | `47331` |', '', '## Next', '| Other | 47341 |'].join('\n');
    expect(portsInUse(readme)).toEqual([{ app: 'Brick Tracker', port: 47321 }, { app: 'SmakMal', port: 47331 }]);
    expect(portsInUse('# no table here')).toEqual([]);
  });

  it('holds the registry in the kit\'s own README: Brick Tracker, SmakMal and the local service', () => {
    const rows = portsInUse(readFileSync(path.join(root, 'README.md'), 'utf8'));
    expect(rows.map((r) => r.port)).toEqual(expect.arrayContaining([47321, 47331, 47380]));
    expect(new Set(rows.map((r) => r.port)).size).toBe(rows.length);
  });

  it('gives the next free port from 47341 in steps of 10, never the local service\'s', () => {
    expect(nextFreePort([47321, 47331, 47380])).toBe(47341);
    expect(nextFreePort([47341, 47351])).toBe(47361);
    const used = [{ app: 'SmakMal', port: 47331 }];
    expect(() => assertPort(47331, used)).toThrow(/SmakMal/);
    expect(() => assertPort(47380, used)).toThrow(/local service/);
    expect(() => assertPort(80, used)).toThrow(/1025/);
    expect(() => assertPort(47345, used)).not.toThrow();
  });

  it('fills the tokens and renames the files npm pack and the kit\'s own .gitignore would drop', () => {
    const v = { __APP_NAME__: 'my-app', __APP_TITLE__: 'My App', __APP_PORT__: '47341', __APP_ENV__: 'MY_APP' };
    expect(fillTokens('__APP_ENV___LOCAL_KEY on __APP_PORT__ for __APP_TITLE__ (__APP_NAME__)', v)).toBe('MY_APP_LOCAL_KEY on 47341 for My App (my-app)');
    expect(targetPath('gitignore', v)).toBe('.gitignore');
    expect(targetPath('env.example', v)).toBe('.env.example');
    expect(targetPath('service/__APP_NAME__-daily.mjs', v)).toBe('service/my-app-daily.mjs');
  });
});

describe('desktop-kit create: the app', () => {
  const read = (dir: string, rel: string) => readFileSync(path.join(dir, rel), 'utf8');

  it('writes every template file with its tokens filled, and hands the kits step the kit and pwa-kit', () => {
    const folder = path.join(scratch(), 'notes-app');
    const calls: { folder: string; args: string[] }[] = [];
    const r = createApp({ name: 'notes-app', folder, root, env: {}, runKits: (f, args) => calls.push({ folder: f, args }) });
    expect(r).toMatchObject({ name: 'notes-app', title: 'Notes App', port: 47341, kits: true });
    expect(r.files.length).toBe(templateFiles(path.join(root, 'template')).length);
    for (const f of ['.gitignore', '.env.example', 'package.json', 'service/notes-app-daily.mjs', 'service/notes-app-local.mjs', 'test/app.test.ts', 'README.md']) {
      expect(existsSync(path.join(folder, f)), f).toBe(true);
    }
    expect(existsSync(path.join(folder, 'gitignore'))).toBe(false);
    for (const f of r.files) expect(read(folder, f), f).not.toMatch(/__APP_[A-Z]+__/);
    expect(JSON.parse(read(folder, 'package.json')).name).toBe('notes-app');
    expect(read(folder, 'app.config.ts')).toContain('port: 47341,');
    expect(read(folder, 'service/notes-app-local.mjs')).toContain("'NOTES_APP_LOCAL_KEY'");
    expect(read(folder, 'test/app.test.ts')).toContain("'../service/notes-app-daily.mjs'");
    expect(calls).toEqual([{ folder, args: ['--desktop-kit', root, '--pwa-kit', path.resolve(root, '..', 'pwa-kit'), '--no-build=desktop-kit'] }]);
  });

  it('takes a title, a port and a pwa-kit folder, and says when the kits step fails', () => {
    const folder = scratch();
    const r = createApp({
      name: 'shop', folder, title: 'The Shop', port: 47345, pwaKit: 'C:/kits/pwa-kit', root, env: {},
      runKits: () => { throw new Error('npm pack failed\nmore lines'); },
    });
    expect(r).toMatchObject({ title: 'The Shop', port: 47345, kits: false, kitsProblem: 'npm pack failed' });
    expect(read(folder, 'app.config.ts')).toContain("title: 'The Shop',");
    expect(nextSteps(r)).toEqual(expect.arrayContaining([expect.stringMatching(/^npm run kits:refresh/), `and add a row to desktop-kit's README, "Ports": | The Shop | 47345 |`]));
  });

  it('refuses a folder that is not empty, a taken port and a bad name, before writing anything', () => {
    const folder = scratch();
    writeFileSync(path.join(folder, 'keep.txt'), 'mine');
    expect(() => createApp({ name: 'shop', folder, root, kits: false })).toThrow(/not empty/);
    const empty = path.join(scratch(), 'x');
    expect(() => createApp({ name: 'shop', folder: empty, port: 47331, root, kits: false })).toThrow(/SmakMal/);
    expect(() => createApp({ name: 'Shop', folder: empty, root, kits: false })).toThrow(/lower case/);
    expect(existsSync(empty)).toBe(false);
  });

  describe('a title with a quote, a backslash, an ampersand, a double quote and a pipe', () => {
    const title = `Zoltan's Notes \\ A & B "Q" | C`;
    /** The value of the first single-quoted JS string after `key:` in the file's text, evaluated as JS does. */
    const stringAfter = (text: string, key: string): string => {
      const m = new RegExp(`${key}: ('(?:[^'\\\\\\r\\n]|\\\\.)*'),`).exec(text);
      expect(m, `${key} holds a single-quoted string`).not.toBeNull();
      return new Function(`return ${m![1]}`)() as string;
    };

    it('gives an app.config.ts and both service modules that parse and hold the title as written', () => {
      const folder = path.join(scratch(), 'quote-app');
      createApp({ name: 'quote-app', folder, title, root, kits: false });
      expect(stringAfter(read(folder, 'app.config.ts'), 'title')).toBe(title);
      for (const f of ['service/quote-app-daily.mjs', 'service/quote-app-local.mjs']) {
        // node --check parses the module without running it; it throws on a SyntaxError
        expect(() => execFileSync(process.execPath, ['--check', path.join(folder, f)], { stdio: 'pipe' }), f).not.toThrow();
        expect(stringAfter(read(folder, f), 'description'), f).toContain(title);
      }
    });

    it('escapes it for the HTML, the SVG and the Markdown it is written into', () => {
      const folder = path.join(scratch(), 'quote-app');
      createApp({ name: 'quote-app', folder, title, root, kits: false });
      const html = `Zoltan's Notes \\ A &amp; B &quot;Q&quot; | C`;
      expect(read(folder, 'index.html')).toContain(`<title>${html}</title>`);
      for (const f of ['public/icon.svg', 'public/icon-maskable.svg']) expect(read(folder, f), f).toContain(`<title>${html}</title>`);
      expect(read(folder, 'README.md').split('\n')[0]).toBe('# Zoltan\'s Notes \\\\ A & B "Q" \\| C');
    });

    it('escapes it for each kind of file, and prints a Ports row the registry reads back', () => {
      expect(titleTargetOf('app.config.ts')).toBe('js');
      expect(titleTargetOf('service/a-daily.mjs')).toBe('js');
      expect(titleTargetOf('public/icon.svg')).toBe('html');
      expect(titleTargetOf('README.md')).toBe('markdown');
      expect(titleTargetOf('package.json')).toBe('json');
      expect(titleTargetOf('env.example')).toBe('plain');
      expect(escapeTitle(title, 'js')).toBe(`Zoltan\\'s Notes \\\\ A & B "Q" | C`);
      expect(escapeTitle(title, 'json')).toBe(`Zoltan's Notes \\\\ A & B \\"Q\\" | C`);
      expect(escapeTitle(title, 'plain')).toBe(title);
      const row = nextSteps({ folder: 'x', name: 'quote-app', title, port: 47345, files: [], kits: true }).at(-1)!;
      const cells = row.slice(row.indexOf('| '));
      expect(cells).toBe(`| Zoltan's Notes \\\\ A & B "Q" \\| C | 47345 |`);
      expect(portsInUse(['## Ports', cells].join('\n'))).toEqual([{ app: title, port: 47345 }]);
    });

    it('still refuses a title with a line break, < >, a backtick, or nothing, before writing anything', () => {
      const folder = path.join(scratch(), 'x');
      for (const bad of ['', '   ', 'a\nb', 'a\rb', 'a<b', 'a>b', 'a`b']) {
        expect(() => createApp({ name: 'shop', folder, title: bad, root, kits: false }), JSON.stringify(bad)).toThrow(/title/);
      }
      expect(existsSync(folder)).toBe(false);
    });
  });

  it('skips the kits step with kits false', () => {
    const folder = path.join(scratch(), 'a');
    mkdirSync(folder);
    let ran = false;
    const r = createApp({ name: 'a', folder, root, kits: false, runKits: () => { ran = true; } });
    expect(ran).toBe(false);
    expect(r.kits).toBe(false);
  });
});

describe('desktop-kit create: the CLI', () => {
  const run = async (argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(argv, { root, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), runKits: () => {} });
    return { code, out, err };
  };

  it('makes an app and prints the next steps', async () => {
    const folder = path.join(scratch(), 'cli-app');
    const r = await run(['create', 'cli-app', folder, '--title', 'CLI App', '--port', '47391']);
    expect(r.code).toBe(0);
    expect(r.err).toEqual([]);
    expect(r.out.join('\n')).toContain('http://127.0.0.1:47391/');
    expect(r.out).toContain('next:');
    expect(readFileSync(path.join(folder, 'app.config.ts'), 'utf8')).toContain("name: 'cli-app',");
  });

  it('refuses an unknown option, a missing name, a second folder and an unknown command', async () => {
    expect((await run(['create', 'a', '--colour', 'red'])).code).toBe(1);
    expect((await run(['create'])).err[0]).toMatch(/name is missing/);
    expect((await run(['create', 'a', 'b', 'c'])).err[0]).toMatch(/one folder only/);
    expect((await run(['make', 'a'])).code).toBe(1);
    expect((await run(['create', 'a', '--port'])).err[0]).toMatch(/needs a value/);
  });

  it('runs from the bin script with plain node (npm test builds first)', () => {
    const text = execFileSync(process.execPath, [path.join(root, 'bin', 'desktop-kit.mjs'), 'help'], { cwd: root, encoding: 'utf8' });
    expect(text).toContain('desktop-kit create <name> [folder]');
  });

  it('ships the template and the bin in the package', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.files).toContain('template');
    expect(pkg.bin['desktop-kit']).toBe('bin/desktop-kit.mjs');
  });
});
