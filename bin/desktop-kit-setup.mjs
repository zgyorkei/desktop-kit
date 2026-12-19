#!/usr/bin/env node
// desktop-kit-setup: sets this machine up (the kit, the chosen apps, their services, the lease, the tray, autostart and,
// on the mini PC, the daily update), or the mini PC from this machine over ssh. Node built-ins only: it runs right after
// a clone, before npm ci, so it never needs dist/. See the README's "The local service".
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRunner, serviceHome } from './setup/core.mjs';
import { runRemote } from './setup/remote.mjs';
import { consoleAsker, runFinish, runSetup } from './setup/setup.mjs';
import { runUpdate, updateCheck } from './setup/update.mjs';

export const USAGE = `desktop-kit-setup: set this machine up for the desktop-kit service and the apps

  node bin/desktop-kit-setup.mjs                      the guided setup: questions, the plan, "Go ahead? [y/N]"
    --answers <file.json>                             the answers from a file instead of questions (- reads stdin)
    --plan                                            only show the plan, do nothing
    --key <path or VARIABLE>                          an app's key file: its full path or a variable holding it
                                                      (--key <app>=<path> when several apps lease); never a key itself
    --from-exe                                        (given by desktop-kit-setup.exe when it hands over)
  node bin/desktop-kit-setup.mjs finish               in a new window: check the variables, start, wait for /health
  node bin/desktop-kit-setup.mjs update               the kit to its newest tag, the apps fast-forwarded, a restart
    --check                                           only tell what is behind
    --to <tag>                                        the kit to this tag
    --auto                                            the mini PC's daily task: no questions, a rollback on failure
  node bin/desktop-kit-setup.mjs remote               set the mini PC up from this PC over ssh
    --host <name>                                     else DK_MINIPC_HOST (DK_MINIPC_IP when the name does not resolve)
    --key <ssh key path>                              else DK_MINIPC_KEY, else %USERPROFILE%\\.ssh\\id_ed25519_minipc
    --apps a,b                                        else the apps set up on this PC
    --apps-source <folder>                            this PC's folder that holds the apps' folders (where their
                                                      desktop-kit.app.json are read); else beside the kit folder
                                                      (also beside the checkout a worktree belongs to) or as setup.json says
    --apps-folder <path>                              the apps' folder on the mini PC (a full path, like C:\\git_personal);
                                                      else the mini PC's own choice: its setup.json, else beside its kit
    --dry-run                                         show the host, the files and the variable names; do nothing
`;

const VALUED = new Set(['--answers', '--key', '--to', '--host', '--apps', '--apps-folder', '--apps-source']);
const FLAGS = new Set(['--plan', '--from-exe', '--check', '--auto', '--dry-run', '--via-task', '--help', '-h']);
const WORDS = new Set(['finish', 'update', 'remote']);
const ALLOWED = {
  setup: ['--answers', '--plan', '--key', '--from-exe'],
  finish: ['--via-task'],
  update: ['--check', '--to', '--auto'],
  remote: ['--host', '--key', '--apps', '--apps-folder', '--apps-source', '--dry-run'],
};

/** The command line as { word, flags: { name: value | true }, keys: [] }; throws on what it does not know. */
export function parseArgs(argv) {
  let word = 'setup';
  const flags = {};
  const keys = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (i === 0 && WORDS.has(a)) { word = a; continue; }
    if (VALUED.has(a)) {
      const v = argv[++i];
      if (v === undefined || (v.startsWith('--') && v !== '-')) throw new Error(`${a} needs a value`);
      if (a === '--key') keys.push(v);
      else flags[a] = v;
      continue;
    }
    if (FLAGS.has(a)) { flags[a] = true; continue; }
    throw new Error(`unknown: ${a}`);
  }
  if (flags['--help'] || flags['-h']) return { word: 'help', flags, keys };
  for (const f of [...Object.keys(flags), ...(keys.length ? ['--key'] : [])]) {
    if (!ALLOWED[word].includes(f)) throw new Error(`${f} does not go with ${word === 'setup' ? 'the setup' : word}`);
  }
  if (word === 'remote' && keys.length > 1) throw new Error('remote takes one --key (the ssh key)');
  if (word === 'update' && flags['--check'] && (flags['--auto'] || flags['--to'])) throw new Error('--check only tells: it does not go with --auto or --to');
  return { word, flags, keys };
}

async function readAll(stream) {
  let text = '';
  stream.setEncoding('utf8');
  for await (const c of stream) text += c;
  return text;
}

/**
 * main(argv, io?): io may give { env, out, err, run, kitDir, node, home, stdin, ask } (the tests do); otherwise this
 * process's own. Resolves the exit code.
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((l) => process.stdout.write(`${l}\n`));
  const err = io.err ?? ((l) => process.stderr.write(`${l}\n`));
  let parsed;
  try { parsed = parseArgs(argv); } catch (e) { err(e instanceof Error ? e.message : String(e)); err(''); err(USAGE); return 2; }
  if (parsed.word === 'help') { out(USAGE); return 0; }
  const env = io.env ?? process.env;
  const base = {
    env, out, err,
    run: io.run ?? makeRunner(),
    kitDir: io.kitDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    node: io.node ?? process.execPath,
    home: io.home ?? serviceHome(env),
    ...(io.health ? { health: io.health } : {}),
    ...(io.waitMs !== undefined ? { waitMs: io.waitMs } : {}),
    ...(io.exists ? { exists: io.exists } : {}),
    ...(io.lookup ? { lookup: io.lookup } : {}),
  };
  const { word, flags, keys } = parsed;
  if (word === 'finish') return runFinish({ viaTask: !!flags['--via-task'] }, base);
  if (word === 'update') return flags['--check'] ? updateCheck(base) : runUpdate({ auto: !!flags['--auto'], to: flags['--to'] }, base);
  if (word === 'remote') {
    const apps = flags['--apps'] ? String(flags['--apps']).split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    return runRemote({ host: flags['--host'], key: keys[0], apps, appsFolder: flags['--apps-folder'], appsSource: flags['--apps-source'], dryRun: !!flags['--dry-run'] }, base);
  }
  let answers;
  if (flags['--answers'] !== undefined) {
    try {
      const text = flags['--answers'] === '-' ? await readAll(io.stdin ?? process.stdin) : fs.readFileSync(path.resolve(String(flags['--answers'])), 'utf8');
      answers = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) { err(`the answers could not be read: ${e instanceof SyntaxError ? 'not JSON' : e instanceof Error ? e.message : String(e)}`); return 2; }
  }
  const ask = answers ? io.ask : (io.ask ?? await consoleAsker());
  try {
    return await runSetup({ answers, plan: !!flags['--plan'], fromExe: !!flags['--from-exe'], keys }, { ...base, ask });
  } finally {
    ask?.close?.();
  }
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) process.exitCode = await main(process.argv.slice(2));
