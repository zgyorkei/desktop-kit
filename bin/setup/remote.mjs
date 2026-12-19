// remote: sets the mini PC up from this PC over ssh, for a Claude session that must never see a secret. The command
// texts sent to the mini PC carry names and paths only; every variable's value goes over ssh's stdin, and the key
// files go straight from their place on this PC to the mini PC's profile with scp (never opened here). An app whose
// repository the mini PC cannot read (a private GitHub repository, no login there) goes as a git bundle: a file of
// commits made here with this PC's own access, so no credential travels either.
import dnsPromises from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { firstLine } from './access.mjs';
import { makeBundle } from './bundle.mjs';
import { DEFAULT_QUIET_HOUR, checkKeyFile, cleanPath, keyVariableOf, leaseKeyFile, loadState, readUserVariable, tailLines } from './core.mjs';
import { MANIFEST_FILE, fillTemplate, loadCatalog, manifestFromGit, readManifest } from './manifest.mjs';

export const REMOTE_KIT = 'C:\\desktop-kit';
const KIT_REPO = 'https://github.com/zgyorkei/desktop-kit.git';
const DEFAULT_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const DEFAULT_GIT = 'C:\\Program Files\\Git\\cmd\\git.exe';
const TOOL_DIRS = ['C:\\Program Files\\nodejs', 'C:\\Program Files\\Git\\cmd', '%LOCALAPPDATA%\\Microsoft\\WindowsApps'];

/**
 * One command for the mini PC's cmd with the tools on its PATH. An ssh session there has the machine PATH of the moment
 * sshd started: not the user's WindowsApps folder (where winget and pwsh are) and not Node or Git installed since.
 * This is what a first live run found ("'winget' is not recognized"), so every call after the first carries it.
 * The WindowsApps folder is written as %LOCALAPPDATA%, which the mini PC's cmd expands itself: a profile name with a
 * letter such as 'á' would not survive a trip through this side's decoding of cmd's output.
 */
export const withToolPath = (command) => `set "PATH=%PATH%;${TOOL_DIRS.join(';')}" & ${command}`;

/** PowerShell that writes the mini PC's LOCALAPPDATA as raw UTF-8 bytes (cmd's own output is in a legacy code page). */
export const LOCAL_APP_DATA_UTF8 = 'powershell.exe -NoProfile -NonInteractive -Command "$b = [Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath(\'LocalApplicationData\')); $s = [Console]::OpenStandardOutput(); $s.Write($b, 0, $b.Length); $s.Flush()"';

/** The ssh options every call uses: the key, no prompt, a new host key accepted once and then checked. */
export const sshOptions = (key) => ['-i', key, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20'];

/** A path or a name in double quotes for the mini PC's cmd (refused when it holds a quote or a line break). */
function quoted(s) {
  if (/["\r\n%]/.test(s)) throw new Error(`${s} cannot go into a command line`);
  return `"${s}"`;
}

/** The PowerShell text that sets user variables: names in the text, each value read from stdin, one line per name. */
export function setVariablesCommand(shell, names) {
  for (const n of names) if (!/^[A-Z][A-Z0-9_]*$/.test(n)) throw new Error(`${JSON.stringify(n)} is not a variable name`);
  const list = names.map((n) => `'${n}'`).join(',');
  const code = `$ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [Text.Encoding]::UTF8; foreach ($n in @(${list})) { $v = [Console]::In.ReadLine(); if ($null -eq $v) { exit 3 }; [Environment]::SetEnvironmentVariable($n, $v, 'User'); Write-Output ('set ' + $n) }`;
  return `${shell} -NoProfile -NonInteractive -Command "${code}"`;
}

/** Where things go on the mini PC, from its LOCALAPPDATA. */
export const remoteKeyPath = (localAppData, app) => path.win32.join(localAppData, 'desktop-kit', 'service', 'lease', 'keys', `${app}.json`);

/** The host to use: the name when it resolves, else DK_MINIPC_IP. */
export async function chooseHost({ host, var: get, lookup }) {
  const name = host ?? await get('DK_MINIPC_HOST');
  const from = host ? '--host' : 'DK_MINIPC_HOST';
  if (name) {
    try {
      await lookup(name);
      return { host: name, why: `${from}; the name resolves` };
    } catch { /* falls back to the address */ }
  }
  const ip = await get('DK_MINIPC_IP');
  if (ip && net.isIP(ip.trim())) return { host: ip.trim(), why: name ? `${name} (${from}) did not resolve, so DK_MINIPC_IP` : 'DK_MINIPC_IP (no DK_MINIPC_HOST)' };
  if (ip) throw new Error('DK_MINIPC_IP is not an IP address');
  throw new Error(name ? `${name} did not resolve and DK_MINIPC_IP is not set` : 'no host: give --host or set DK_MINIPC_HOST (and DK_MINIPC_IP as the fallback)');
}

/** A full Windows path on the mini PC: a drive and a slash (C:\git_personal) or a share (\\server\share). */
export const isFullWindowsPath = (p) => /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(p);

/**
 * The checkout a git worktree belongs to, else undefined. A worktree's .git is a file ("gitdir: <main>/.git/worktrees/<name>");
 * a normal checkout's .git is a folder, so reading it fails and nothing is returned.
 */
export function mainCheckoutOf(dir, readText = (file) => fs.readFileSync(file, 'utf8')) {
  let text;
  try { text = readText(path.join(dir, '.git')); } catch { return undefined; }
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(String(text));
  if (!m) return undefined;
  const gitdir = path.resolve(dir, m[1]).replace(/\\/g, '/');
  const at = gitdir.toLowerCase().lastIndexOf('/.git/worktrees/');
  return at > 0 ? path.normalize(gitdir.slice(0, at)) : undefined;
}

/**
 * Where an app's folder may be on this PC, in the order tried: under --apps-source, the folder this PC's setup state
 * names for it, beside the kit folder, beside the checkout the kit folder is a worktree of (the kit is run from an
 * item's worktree, the apps sit beside the main checkout), and under this PC's own apps folder. [{ folder, why }].
 */
export function appFolderCandidates({ entry, id, appsSource, state, kitDir, readText }) {
  const found = [];
  const add = (folder, why) => {
    if (folder && !found.some((f) => f.folder.toLowerCase() === path.resolve(folder).toLowerCase())) found.push({ folder: path.resolve(folder), why });
  };
  if (appsSource) add(path.join(appsSource, entry.folder), '--apps-source');
  add(state?.apps?.[id]?.folder, 'this PC\'s setup state');
  add(path.join(path.dirname(kitDir), entry.folder), 'beside the kit folder');
  const main = mainCheckoutOf(kitDir, readText);
  if (main) add(path.join(path.dirname(main), entry.folder), `beside ${main}, which the kit folder is a worktree of`);
  if (state?.appsFolder) add(path.join(state.appsFolder, entry.folder), 'this PC\'s setup state (its apps folder)');
  return found;
}

/**
 * remote [--host <h>] [--key <ssh key>] [--apps a,b] [--dry-run] [--apps-source <folder on this PC>]
 * [--apps-folder <path on the mini PC>].
 * The apps' manifests are read on this PC: under appsSource (the folder that holds the app folders), else where
 * appFolderCandidates looks. The apps' folder on the mini PC is appsFolder, else the mini PC's own choice (its setup.json,
 * else beside its kit): never a path taken from this PC.
 * io: { env, out, err, run, lookup?, kitDir, home, exists? }. Resolves the exit code.
 */
export async function runRemote(opts, io) {
  const { env, out, err, run, kitDir, home } = io;
  const exists = io.exists ?? fs.existsSync;
  const lookup = io.lookup ?? ((h) => dnsPromises.lookup(h));
  const get = (name) => readUserVariable(name, { env, run });
  out(`desktop-kit remote setup of the mini PC${opts.dryRun ? ' (dry run: nothing is copied, nothing runs there)' : ''}`);

  // the two folder options, checked before anything connects
  const appsFolder = opts.appsFolder === undefined ? undefined : cleanPath(opts.appsFolder);
  if (appsFolder !== undefined && !isFullWindowsPath(appsFolder)) {
    err(`--apps-folder is a folder on the mini PC and must be a full Windows path (like C:\\git_personal), not ${JSON.stringify(appsFolder)}`);
    return 2;
  }
  const appsSource = opts.appsSource === undefined ? undefined : path.resolve(cleanPath(opts.appsSource));
  if (appsSource !== undefined && !exists(appsSource)) {
    err(`--apps-source ${appsSource} is not a folder on this PC (it is the folder that holds the apps' folders, like C:\\git_personal)`);
    return 2;
  }

  // where and as whom
  let host;
  try { host = await chooseHost({ host: opts.host, var: get, lookup }); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 2; }
  const user = await get('DK_MINIPC_USER');
  if (!user) { err('DK_MINIPC_USER is not set (the mini PC\'s Windows user name)'); return 2; }
  if ([...user].some((c) => c.charCodeAt(0) < 0x20 || c === '"')) { err('DK_MINIPC_USER holds a character ssh cannot take'); return 2; }
  const target = `${user}@${host.host}`;
  const keyFrom = opts.key ? '--key' : (await get('DK_MINIPC_KEY')) ? 'DK_MINIPC_KEY' : 'the default';
  const sshKey = opts.key ?? (await get('DK_MINIPC_KEY')) ?? path.join(env.USERPROFILE || os.homedir(), '.ssh', 'id_ed25519_minipc');
  if (!exists(sshKey)) { err(`the ssh key ${sshKey} is not there (${keyFrom}); give it with --key or DK_MINIPC_KEY`); return 2; }
  const known = (await run('ssh-keygen', ['-F', host.host], {})).code === 0;

  // which apps and their manifests (read on this PC)
  let catalog;
  try { catalog = loadCatalog(kitDir); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
  const state = loadState(home);
  const ids = opts.apps?.length ? opts.apps : Object.keys(state?.apps ?? {});
  if (!ids.length) { err('which apps? give them with --apps a,b (ids from the catalog)'); return 2; }
  const apps = [];
  for (const id of ids) {
    const entry = catalog.apps.find((c) => c.id === id);
    if (!entry) { err(`${id} is not in the catalog (${catalog.apps.map((c) => c.id).join(', ')})`); return 2; }
    const folders = appFolderCandidates({ entry, id, appsSource, state, kitDir, readText: io.readText });
    let manifest = null;
    let from = '';
    let local = '';
    for (const f of folders) {
      try {
        manifest = readManifest(f.folder, entry);
        if (manifest) from = `${f.folder} (${f.why})`;
        else if (exists(path.join(f.folder, '.git'))) {
          manifest = await manifestFromGit(f.folder, entry, run);
          if (manifest) from = `${f.folder} (${f.why}; the clone's origin, its working tree has no manifest yet)`;
        }
      } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
      if (manifest) { local = f.folder; break; }
    }
    if (!manifest) {
      err(`${entry.name}: no ${MANIFEST_FILE} found on this PC (looked in ${folders.map((f) => f.folder).join(', ')})`);
      err(`say where the apps are with --apps-source <the folder on this PC that holds ${entry.folder}>`);
      return 1;
    }
    apps.push({ id, entry, manifest, from, local });
  }

  // per app: the asks (from this PC's variables), the key file, the variables' values (kept in memory, never shown)
  const problems = [];
  const missing = [];
  const copies = [];
  const values = [];
  for (const app of apps) {
    const asks = {};
    for (const q of app.manifest.ask) {
      const v = (q.from ? await get(q.from) : undefined) ?? q.default;
      if (v !== undefined) asks[q.id] = v;
      else if (!q.optional) problems.push(`${app.manifest.name}: "${q.label}" has no value here${q.from ? `: set ${q.from} on this PC` : ''}`);
    }
    app.asks = asks;
    if (app.manifest.lease) {
      const lease = app.manifest.lease.app;
      const candidates = [[keyVariableOf(app.id), keyVariableOf(app.id)], ['profile', leaseKeyFile(home, lease)]];
      for (const v of app.manifest.variables.filter((x) => x.kind === 'keyfile')) candidates.push([v.name, v.name]);
      for (const [from, answer] of candidates) {
        if (from !== 'profile' && !(await get(answer))) continue;
        const resolvedEnv = { ...env, ...(from !== 'profile' ? { [answer]: await get(answer) } : {}) };
        const c = checkKeyFile(answer, { env: resolvedEnv, exists });
        if (c.ok) { copies.push({ app: app.id, lease, local: c.path, from: from === 'profile' ? 'this PC\'s profile copy' : from }); break; }
      }
      if (!copies.some((c) => c.app === app.id)) missing.push(`${app.manifest.name}: no key file found here (${keyVariableOf(app.id)}, this PC's profile copy or its keyfile variable), so its leased services will wait`);
    }
    for (const v of app.manifest.variables) {
      if (v.kind === 'keyfile') {
        if (copies.some((c) => c.app === app.id)) values.push({ name: v.name, kind: v.kind, keyOf: app.manifest.lease.app });
        continue;
      }
      let value;
      if (v.kind === 'plain' && v.value !== undefined) {
        try { value = fillTemplate(v.value, asks); } catch { value = undefined; }
      } else value = await get(v.name);
      if (value === undefined || value === '') { missing.push(`${v.name} (${v.kind}${v.optional ? ', optional' : ''}) is not set on this PC, so it is not set there`); continue; }
      if (/[\r\n]/.test(value)) { problems.push(`${v.name} holds a line break, so it cannot be sent`); continue; }
      values.push({ name: v.name, kind: v.kind, value });
    }
  }
  const quietHour = state?.quietHour ?? DEFAULT_QUIET_HOUR;
  const appsAre = appsFolder !== undefined
    ? `${appsFolder} (--apps-folder)`
    : `in the folder the mini PC's own setup.json names, else beside its kit (${path.win32.dirname(REMOTE_KIT)}); nothing is taken from this PC (--apps-folder <path on the mini PC> chooses)`;

  out(`host: ${host.host} (${host.why})`);
  out(`user: ${user} (DK_MINIPC_USER)`);
  out(`ssh key: ${sshKey} (${keyFrom}); never added to an agent`);
  out(`host key: ${known ? 'already known on this PC, checked' : 'first connection: accepted and remembered (StrictHostKeyChecking=accept-new), checked from then on'}`);
  out(`the mini PC: desktop-kit in ${REMOTE_KIT}, the apps ${appsFolder !== undefined ? 'in ' : ''}${appsAre}, role mini (preferred holder, tray off, update at ${quietHour})`);
  out('the apps\' manifests, read on this PC:');
  for (const a of apps) out(`  ${a.manifest.name}: ${a.from}`);
  out('files to copy:');
  for (const c of copies) out(`  ${c.local} (${c.from}) -> %LOCALAPPDATA%\\desktop-kit\\service\\lease\\keys\\${c.lease}.json`);
  if (!copies.length) out('  none');
  out('variables to set there (names only; each value goes over ssh stdin):');
  out(`  ${values.length ? values.map((v) => `${v.name} (${v.kind})`).join(', ') : 'none'}`);
  for (const m of missing) out(`note: ${m}`);
  for (const p of problems) err(p);
  if (problems.length) return 2;
  out('an app whose repository the mini PC cannot read (a private one, no login there) gets its pushed commits as a git bundle made from the folder above and copied with scp (no credential; checked on the mini PC, then deleted)');
  out('then there: the setup with an answers file over stdin (no secret in it), lease preferred on, tray off, autostart on, the daily update task, finish');
  if (opts.dryRun) { out('dry run: nothing was done'); return 0; }

  // over ssh
  let onMini = (command) => command; // the first call (the probe) has no tool PATH yet
  const ssh = (command, input, extra) => run('ssh', [...sshOptions(sshKey), target, onMini(command)], { ...(input !== undefined ? { input } : {}), ...extra });
  const fail = (what, r, showOutput = true) => {
    err(`${what} failed (exit ${r.code})`);
    if (showOutput) for (const l of tailLines(r.stderr || r.stdout, 8)) err(`  ${l}`);
    return 1;
  };
  const probe = await ssh('chcp 65001 >nul & echo %LOCALAPPDATA%');
  if (probe.code !== 0) return fail(`connecting to ${target}`, probe);
  let localAppData = probe.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
  if (!localAppData || localAppData.includes('%') || !/^[A-Za-z]:\\/.test(localAppData)) {
    err('the mini PC\'s ssh shell is not cmd (OpenSSH\'s default on Windows): the remote mode needs cmd as the default shell'); return 1;
  }
  // cmd's answer is in a legacy code page over ssh ("C:\Users\Zolt?n" for a profile with an 'á'), so the exact path
  // comes from PowerShell as UTF-8 bytes; cmd's own answer is kept only when that does not answer
  const exact = await ssh(LOCAL_APP_DATA_UTF8);
  const exactPath = exact.code === 0 ? exact.stdout.replace(/^\uFEFF/, '').trim() : '';
  if (/^[A-Za-z]:\\/.test(exactPath) && !exactPath.includes('\uFFFD') && !/["%&|<>^\r\n]/.test(exactPath)) localAppData = exactPath;
  if (localAppData.includes('\uFFFD')) { err('the mini PC\'s LOCALAPPDATA has a character this side cannot read (PowerShell did not answer): the keys and variables would go to a wrong path'); return 1; }
  onMini = withToolPath;
  let shell = 'pwsh';
  if ((await ssh('where pwsh')).code !== 0) { shell = 'powershell.exe'; out('pwsh is not on the mini PC: Windows PowerShell (powershell.exe -NoProfile -NonInteractive) sets the variables'); }
  const tool = async (name, id, fallback) => {
    const w = await ssh(`where ${name}`);
    if (w.code === 0) return w.stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? name;
    out(`${name} is not on the mini PC: installing it with winget (${id})`);
    const r = await ssh(`winget install --id ${id} -e --silent --accept-package-agreements --accept-source-agreements`);
    if (r.code !== 0) { fail(`winget install ${id}`, r); return undefined; }
    return fallback;
  };
  const gitExe = await tool('git', 'Git.Git', DEFAULT_GIT);
  if (!gitExe) { err(`install Git on the mini PC (winget install --id Git.Git -e), then run this again`); return 1; }
  const nodeExe = await tool('node', 'OpenJS.NodeJS.LTS', DEFAULT_NODE);
  if (!nodeExe) { err(`install Node.js LTS on the mini PC (winget install --id OpenJS.NodeJS.LTS -e), then run this again`); return 1; }
  const setup = path.win32.join(REMOTE_KIT, 'bin', 'desktop-kit-setup.mjs');
  const bundleOf = {}; // app id -> the bundle file's path on the mini PC, for the apps it cannot read
  let tempDir; // a folder of its own in this PC's profile (home) for the bundle files, taken away at the end (never the system temp folder)
  try {
    const has = await ssh(`if exist ${quoted(setup)} (echo yes) else (echo no)`);
    if (has.stdout.trim() !== 'yes') {
      const isClone = (await ssh(`if exist ${quoted(path.win32.join(REMOTE_KIT, '.git'))} (echo yes) else (echo no)`)).stdout.trim() === 'yes';
      if (isClone) { err(`${REMOTE_KIT} on the mini PC is a clone without the setup program: check out a newer tag there, then run this again`); return 1; }
      out(`cloning desktop-kit into ${REMOTE_KIT} on the mini PC`);
      const c = await ssh(`${quoted(gitExe)} clone ${KIT_REPO} ${quoted(REMOTE_KIT)}`);
      if (c.code !== 0) return fail('git clone of desktop-kit on the mini PC', c);
    }
    // per app: can the mini PC read its repository? (no prompt: a login question would hang in an ssh session) If not, its
    // pushed commits go as a git bundle: made here with this PC's access, copied with scp, and the setup there fetches from it
    for (const a of apps) {
      const probeRepo = await ssh(`set "GIT_TERMINAL_PROMPT=0" & set "GCM_INTERACTIVE=never" & ${quoted(gitExe)} ls-remote --exit-code ${quoted(a.manifest.repo)} HEAD`, undefined, { timeoutMs: 120_000 });
      if (probeRepo.code === 0) { out(`${a.manifest.name}: the mini PC can read ${a.manifest.repo}: it clones and pulls it itself`); continue; }
      out(`${a.manifest.name}: the mini PC cannot read ${a.manifest.repo} (${firstLine(`${probeRepo.stderr}\n${probeRepo.stdout}`) || `exit ${probeRepo.code}`}): its pushed commits go as a git bundle`);
      if (!a.local || !exists(path.join(a.local, '.git'))) {
        err(`${a.manifest.name}: ${a.local || 'its folder'} on this PC is not a git clone, so there is nothing to make a bundle from: clone it here (this PC can read it), or give the mini PC read access (a deploy key or a sign-in)`);
        return 1;
      }
      if (!tempDir) { fs.mkdirSync(home, { recursive: true }); tempDir = fs.mkdtempSync(path.join(home, 'bundles-')); }
      const file = path.join(tempDir, `${a.id}.bundle`);
      const made = await makeBundle({ run, folder: a.local, file });
      if (!made.ok) { err(`${a.manifest.name}: ${made.reason}`); return 1; }
      out(`${a.manifest.name}: bundle of origin/${made.branch}${made.commit ? ` at ${made.commit}` : ''} made from ${a.local}`);
      const bundlesDir = path.win32.join(localAppData, 'desktop-kit', 'bundles');
      const mk = await ssh(`if not exist ${quoted(bundlesDir)} mkdir ${quoted(bundlesDir)}`);
      if (mk.code !== 0) return fail('making the bundles folder on the mini PC', mk);
      const dest = path.win32.join(bundlesDir, `${a.id}.bundle`);
      const sent = await run('scp', [...sshOptions(sshKey), file, `${target}:${dest.replace(/\\/g, '/')}`], {});
      if (sent.code !== 0) return fail(`copying the bundle of ${a.manifest.name}`, sent);
      bundleOf[a.id] = dest;
      out(`copied the bundle of ${a.manifest.name}`);
    }
    // the keys, straight into the mini PC's profile
    if (copies.length) {
      const keysDir = path.win32.join(localAppData, 'desktop-kit', 'service', 'lease', 'keys');
      const mk = await ssh(`if not exist ${quoted(keysDir)} mkdir ${quoted(keysDir)}`);
      if (mk.code !== 0) return fail('making the keys folder on the mini PC', mk);
      for (const c of copies) {
        const dest = remoteKeyPath(localAppData, c.lease).replace(/\\/g, '/');
        const r = await run('scp', [...sshOptions(sshKey), c.local, `${target}:${dest}`], {});
        if (r.code !== 0) return fail(`copying the key for ${c.lease}`, r);
        out(`copied the key for ${c.lease}`);
      }
    }
    // the variables: names in the command, values over stdin
    if (values.length) {
      const names = values.map((v) => v.name);
      const input = `${values.map((v) => (v.keyOf ? remoteKeyPath(localAppData, v.keyOf) : v.value)).join('\n')}\n`;
      const r = await ssh(setVariablesCommand(shell, names), input);
      if (r.code !== 0) { err(`setting the variables failed (exit ${r.code}): ${names.join(', ')}`); return 1; }
      out(`set there: ${names.join(', ')}`);
    }
    // the setup itself, with the answers over stdin
    const answers = {
      role: 'mini', ...(appsFolder !== undefined ? { appsFolder } : {}), tray: false, quietHour, variables: false, start: false,
      apps: Object.fromEntries(apps.map((a) => [a.id, { ...(copies.some((c) => c.app === a.id) ? { key: 'profile' } : {}), ...(bundleOf[a.id] ? { bundle: bundleOf[a.id] } : {}), asks: a.asks }])),
    };
    out('running the setup on the mini PC');
    const s = await run('ssh', [...sshOptions(sshKey), target, onMini(`${quoted(nodeExe)} ${quoted(setup)} --answers -`)], { input: JSON.stringify(answers), onOutput: io.onRemoteOutput });
    for (const l of tailLines(s.stdout, 400)) out(`  | ${l}`);
    if (s.code !== 0) return fail('the setup on the mini PC', s);
    const f = await ssh(`${quoted(nodeExe)} ${quoted(setup)} finish --via-task`);
    for (const l of tailLines(f.stdout, 60)) out(`  | ${l}`);
    if (f.code !== 0) return fail('finish on the mini PC', f);
  } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; } finally {
    // the bundle files are of no use after the setup: deleted on the mini PC and here (also when a step failed)
    for (const file of Object.values(bundleOf)) { try { await ssh(`del /q ${quoted(file)}`); } catch { /* left there */ } }
    if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* left in the temp folder */ } }
  }
  out('the mini PC is set up');
  return 0;
}
