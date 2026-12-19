// The guided setup (design A): check, ask, show the plan, do it after "Go ahead", set the plain variables, check the
// secrets, then start or leave "finish" for a new window. An answers file gives the same answers without questions.
import fs from 'node:fs';
import path from 'node:path';
import { NO_PROMPT, firstLine, isAccessFailure } from './access.mjs';
import { cloneFromBundle, fetchBundle } from './bundle.mjs';
import {
  DEFAULT_QUIET_HOUR, ROLES, VARIABLE, appendLog, checkKeyFile, cleanPath, keyVariableOf, leaseKeyFile, loadState,
  looksLikeKeyMaterial, npmCommand, readUserVariable, saveState, tailLines,
} from './core.mjs';
import { describeHealth, readHealth, waitHealthy } from './health.mjs';
import { loadCatalog, manifestFromGit, readManifest } from './manifest.mjs';
import { ROLE_NAMES, buildPlan, commandLine, describePlan, secretLine } from './plan.mjs';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * An answers file checked: { role, appsFolder?, kitFolder?, tray?, quietHour?, apps: [ids] | { id: { folder?, key?,
 * bundle?, asks?, values? } }, variables?, start? }. Never a secret: a value that looks like key material is refused.
 * bundle is the full path of a git bundle file (the remote mode copies one there for an app whose repository this
 * machine cannot read): the app's clone is made from it, or its branch is fetched from it, instead of from GitHub.
 */
export function normalizeAnswers(raw, catalog) {
  const problems = [];
  if (!isObject(raw)) throw new Error('the answers are not a JSON object');
  if (looksLikeKeyMaterial(JSON.stringify(raw))) throw new Error('the answers hold something that looks like a key: answers carry names and paths only');
  if (!ROLES.includes(raw.role)) problems.push(`role must be one of ${ROLES.join(', ')}`);
  if (raw.appsFolder !== undefined && !(typeof raw.appsFolder === 'string' && path.isAbsolute(cleanPath(raw.appsFolder)))) problems.push('appsFolder must be a full path');
  if (raw.tray !== undefined && typeof raw.tray !== 'boolean') problems.push('tray must be true or false');
  if (raw.quietHour !== undefined && !(typeof raw.quietHour === 'string' && TIME.test(raw.quietHour))) problems.push('quietHour must be like 04:00');
  if (raw.variables !== undefined && typeof raw.variables !== 'boolean') problems.push('variables must be true or false');
  if (raw.start !== undefined && typeof raw.start !== 'boolean') problems.push('start must be true or false');
  const ids = catalog.apps.map((a) => a.id);
  const apps = {};
  const list = Array.isArray(raw.apps) ? raw.apps.map((id) => [id, {}]) : isObject(raw.apps) ? Object.entries(raw.apps) : null;
  if (!list) problems.push('apps must be a list of app ids or an object by app id');
  for (const [id, a] of list ?? []) {
    if (!ids.includes(id)) { problems.push(`${JSON.stringify(id)} is not in the catalog (${ids.join(', ')})`); continue; }
    if (!isObject(a)) { problems.push(`apps.${id} must be an object`); continue; }
    if (a.folder !== undefined && !(typeof a.folder === 'string' && path.isAbsolute(cleanPath(a.folder)))) problems.push(`apps.${id}.folder must be a full path`);
    if (a.key !== undefined && typeof a.key !== 'string') problems.push(`apps.${id}.key must be a path, a variable name or "profile"`);
    if (a.bundle !== undefined && !(typeof a.bundle === 'string' && path.isAbsolute(cleanPath(a.bundle)))) problems.push(`apps.${id}.bundle must be the full path of a git bundle file`);
    for (const k of ['asks', 'values']) {
      if (a[k] !== undefined && !(isObject(a[k]) && Object.values(a[k]).every((v) => typeof v === 'string'))) problems.push(`apps.${id}.${k} must map names to text`);
    }
    for (const n of Object.keys(a.values ?? {})) if (!VARIABLE.test(n)) problems.push(`apps.${id}.values: ${JSON.stringify(n)} is not a variable name`);
    apps[id] = { ...(a.folder ? { folder: path.resolve(cleanPath(a.folder)) } : {}), ...(a.key ? { key: a.key } : {}), ...(a.bundle ? { bundle: path.resolve(cleanPath(a.bundle)) } : {}), asks: { ...(a.asks ?? {}) }, values: { ...(a.values ?? {}) } };
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return {
    role: raw.role,
    ...(raw.appsFolder ? { appsFolder: path.resolve(cleanPath(raw.appsFolder)) } : {}),
    ...(raw.tray !== undefined ? { tray: raw.tray } : {}),
    quietHour: raw.quietHour ?? DEFAULT_QUIET_HOUR,
    apps,
    setVariables: raw.variables !== false,
    start: raw.start !== false,
  };
}

/** Runs a step's program: npm as node + npm-cli.js, node as this node. */
export function resolveStep(step, node) {
  if (step.program === 'npm') {
    const npm = npmCommand(node);
    if (!npm.program) throw new Error(`npm was not found beside ${node}: reinstall Node.js LTS (winget install --id OpenJS.NodeJS.LTS -e)`);
    return { program: npm.program, args: [...npm.prefix, ...step.args] };
  }
  if (step.program === 'node') return { program: node, args: step.args };
  return { program: step.program, args: step.args };
}

const git = (run, args) => run('git', args, {});

/** Where the kit is and where it goes: a tag (mini PC, solo, from the exe) or its branch (an own PC's clone). */
export async function kitTarget({ kitDir, role, fromExe, run, exists = fs.existsSync }) {
  const built = exists(path.join(kitDir, 'dist', 'service', 'cli.js'));
  const base = { built, fromExe: !!fromExe };
  if ((await git(run, ['-C', kitDir, 'rev-parse', '--is-inside-work-tree'])).code !== 0) {
    return { ...base, track: 'none', note: `${kitDir} is not a git clone, so the kit is not moved` };
  }
  const fetched = (await git(run, ['-C', kitDir, 'fetch', '--tags', '--quiet', 'origin'])).code === 0;
  const tagged = await git(run, ['-C', kitDir, 'describe', '--tags', '--exact-match', 'HEAD']);
  const current = tagged.code === 0 ? tagged.stdout.trim() : undefined;
  const branchR = await git(run, ['-C', kitDir, 'symbolic-ref', '--quiet', '--short', 'HEAD']);
  const branch = branchR.code === 0 ? branchR.stdout.trim() : undefined;
  const head = (await git(run, ['-C', kitDir, 'rev-parse', '--short', 'HEAD'])).stdout.trim();
  const now = current ?? (branch ? `${branch} (${head})` : head);
  if (!fetched) return { ...base, track: 'none', current: now, note: 'the kit\'s origin could not be reached, so the kit stays as it is' };
  if (role === 'pc' && branch && !fromExe) {
    const dirty = (await git(run, ['-C', kitDir, 'status', '--porcelain', '--untracked-files=no'])).stdout.trim() !== '';
    const upstream = (await git(run, ['-C', kitDir, 'rev-parse', '--abbrev-ref', '@{u}'])).code === 0;
    if (dirty || !upstream) return { ...base, track: 'none', current: now, note: `desktop-kit is on ${branch} with ${dirty ? 'local changes' : 'no upstream'}, so it is left as it is` };
    return { ...base, track: 'branch', current: now };
  }
  const tags = (await git(run, ['-C', kitDir, 'tag', '--list', 'v*', '--sort=-v:refname'])).stdout.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  for (const tag of tags) {
    if (tag === current) return { ...base, track: 'tag', current, target: tag };
    if ((await git(run, ['-C', kitDir, 'cat-file', '-e', `${tag}:bin/desktop-kit-setup.mjs`])).code === 0) {
      return { ...base, track: 'tag', current: now, target: tag, ...(tag !== tags[0] ? { note: `the newest tag ${tags[0]} has no setup program, so the kit goes to ${tag}` } : {}) };
    }
  }
  return { ...base, track: 'none', current: now, note: tags.length ? `no tag has the setup program yet (the newest is ${tags[0]}), so the kit stays at ${now}` : 'the kit has no tag yet, so it stays as it is' };
}

/** An app's checkout: whether it is there, whether it has local changes, its commit. */
async function checkout(folder, run, exists) {
  if (!exists(path.join(folder, '.git'))) return { exists: false };
  const dirty = (await git(run, ['-C', folder, 'status', '--porcelain', '--untracked-files=no'])).stdout.trim() !== '';
  const head = await git(run, ['-C', folder, 'rev-parse', 'HEAD']);
  return { exists: true, dirty, commit: head.code === 0 ? head.stdout.trim() : undefined };
}

/** A console asker over stdin (questions are answered line by line). */
export async function consoleAsker() {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (question, def) => {
    const a = (await rl.question(def !== undefined && def !== '' ? `${question} [${def}] ` : `${question} `)).trim();
    return a === '' ? (def ?? '') : a;
  };
  ask.close = () => rl.close();
  return ask;
}

const yes = (a) => /^(y|yes|i|igen)$/i.test(String(a).trim());

/** The key answer an app gets by default: the copy in the profile, else DESKTOP_KIT_KEY_<APP>, else its keyfile variable. */
function keyDefault(app, manifest, { home, env, exists, known }) {
  if (!manifest.lease) return undefined;
  if (exists(leaseKeyFile(home, manifest.lease.app))) return 'profile';
  const kv = keyVariableOf(app.id);
  if (env[kv]) return kv;
  const kf = manifest.variables.find((v) => v.kind === 'keyfile');
  if (kf && typeof known[kf.name] === 'string' && exists(known[kf.name])) return kf.name;
  return undefined;
}

/**
 * The guided setup. opts: { answers?: object (an answers file), plan?: boolean, fromExe?: boolean, keys?: string[] }.
 * io: { env, out, err, run, ask?, kitDir, node, home, health?, exists?, now?, waitMs? }. Resolves the exit code.
 */
export async function runSetup(opts, io) {
  const { env, out, err, run, kitDir, node, home } = io;
  const exists = io.exists ?? fs.existsSync;
  const say = (l = '') => out(l);
  say(`desktop-kit setup${opts.fromExe ? ' (handed over by desktop-kit-setup.exe)' : ''}`);
  say('');

  // 1. Check
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 22) { err(`Node.js ${process.versions.node} is too old: 22 or newer (winget install --id OpenJS.NodeJS.LTS -e)`); return 1; }
  if ((await git(run, ['--version'])).code !== 0) { err('Git is missing: winget install --id Git.Git -e, then run this again'); return 1; }
  if (process.execArgv.some((a) => a.startsWith('--inspect')) || /--inspect/.test(env.NODE_OPTIONS ?? '')) {
    err('this node runs with an inspector flag (--inspect): run the setup without it'); return 1;
  }
  try { fs.accessSync(kitDir, fs.constants.W_OK); } catch { err(`${kitDir} is not writable for this user`); return 1; }
  let catalog;
  try { catalog = loadCatalog(kitDir); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
  const state = loadState(home);
  say(`checked: Node.js ${process.versions.node}, Git, ${kitDir} writable${state ? `, set up before as ${ROLE_NAMES[state.role]}` : ''}`);

  // 2. Ask (or read the answers file)
  let answers;
  const interactive = !opts.answers;
  const ask = io.ask;
  try {
    if (!interactive) answers = normalizeAnswers(opts.answers, catalog);
    else {
      if (!ask) { err('no answers file and no console to ask in'); return 2; }
      answers = await askAnswers({ catalog, state, kitDir, ask, say, exists, keys: opts.keys ?? [] });
    }
  } catch (e) { err(e instanceof Error ? e.message : String(e)); return 2; }
  const role = answers.role;
  const appsFolder = answers.appsFolder ?? state?.appsFolder ?? path.dirname(kitDir);

  // the kit, the apps and their manifests
  const kit = await kitTarget({ kitDir, role, fromExe: opts.fromExe, run, exists });
  const apps = [];
  for (const [id, a] of Object.entries(answers.apps)) {
    const entry = catalog.apps.find((c) => c.id === id);
    const folder = a.folder ?? state?.apps?.[id]?.folder ?? path.join(appsFolder, entry.folder);
    let co = await checkout(folder, run, exists);
    let fresh = false;
    let noAccess = false;
    let fromBundle;
    // an answers file has nobody to answer a prompt (an ssh session, a task): git must never wait for a login there
    const gitEnv = interactive ? {} : { extraEnv: NO_PROMPT };
    if (!co.exists) {
      if (exists(folder) && fs.readdirSync(folder).length) { err(`${folder} is there and is not a git clone: give ${entry.name} another folder`); return 1; }
      if (opts.plan) { say(`${entry.name}: ${folder} is not cloned yet; its manifest is read after the clone, so the plan cannot show its steps`); continue; }
      if (interactive && !yes(await ask(`${entry.name} is not cloned yet. Clone it into ${folder} now, to read its manifest? [y/N]`, 'n'))) { say(`${entry.name} left out`); continue; }
      // a drive root (C:\) is there already, and Node's mkdir of it throws EPERM on Windows
      if (!exists(path.dirname(folder))) fs.mkdirSync(path.dirname(folder), { recursive: true });
      if (a.bundle) {
        say(`making the clone of ${entry.name} in ${folder} from the bundle ${a.bundle} (nothing is read from GitHub)`);
        const b = await cloneFromBundle({ run, folder, repo: entry.repo, bundle: a.bundle, exists });
        if (!b.ok) { err(`${entry.name}: ${b.reason}`); return 1; }
        say(`${entry.name}: ${b.branch}${b.commit ? ` at ${b.commit}` : ''}, origin is ${entry.repo}`);
      } else {
        say(`cloning ${entry.name} into ${folder}`);
        const r = await run('git', ['clone', entry.repo, folder], gitEnv);
        if (r.code !== 0) {
          err(`git clone ${entry.repo} failed:`); for (const l of tailLines(r.stderr)) err(`  ${l}`);
          if (isAccessFailure(`${r.stderr}\n${r.stdout}`)) err(`${entry.name}: its repository cannot be read from this machine (no access). Run "desktop-kit-setup.mjs remote" from a PC that can read it (it sends a git bundle), or give "bundle" (the path of a git bundle file) in the answers.`);
          return 1;
        }
      }
      co = await checkout(folder, run, exists);
      fresh = true;
    } else if (!co.dirty) {
      if (a.bundle) {
        const b = await fetchBundle({ run, folder, bundle: a.bundle });
        if (!b.ok) { err(`${entry.name}: ${b.reason}`); return 1; }
        const on = await git(run, ['-C', folder, 'symbolic-ref', '--quiet', '--short', 'HEAD']);
        fromBundle = { branch: b.branch, ...(on.code === 0 ? { current: on.stdout.trim() } : {}) };
        say(`${entry.name}: the bundle's ${b.branch} is fetched (nothing is read from GitHub)`);
      } else {
        const f = await run('git', ['-C', folder, 'fetch', '--quiet'], gitEnv);
        // no access is a state to report, not a failure: the app is left as it is (no pull) and the others go on
        if (f.code !== 0 && isAccessFailure(`${f.stderr}\n${f.stdout}`)) {
          noAccess = true;
          say(`${entry.name}: its repository cannot be read from this machine (no access): ${firstLine(f.stderr || f.stdout)}`);
        }
      }
    }
    let manifest;
    try {
      manifest = readManifest(folder, entry) ?? await manifestFromGit(folder, entry, run);
    } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
    if (!manifest) { say(`${entry.name}: ${folder} has no desktop-kit.app.json yet, so it is left out`); continue; }
    apps.push({ id, name: manifest.name, folder, exists: co.exists, dirty: !!co.dirty, fresh, noAccess, ...(fromBundle ? { bundle: fromBundle } : {}), commit: co.commit, manifest, asks: { ...a.asks }, values: { ...a.values }, key: a.key });
  }

  // what is set already (plain and key path values; for a secret only whether it is there)
  const known = {};
  for (const app of apps) {
    for (const v of app.manifest.variables) {
      const value = await readUserVariable(v.name, { env, run });
      known[v.name] = v.kind === 'secret' ? value !== undefined : value;
    }
  }

  // per-app questions: asks, plain values, the key
  for (const app of apps) {
    for (const q of app.manifest.ask) {
      const prior = app.asks[q.id] ?? (q.from ? await readUserVariable(q.from, { env, run }) : undefined) ?? q.default;
      if (interactive) app.asks[q.id] = await askUntil(ask, `${app.name}: ${q.label}${q.optional ? ' (optional)' : ''}`, prior, (v) => checkAsk(q, v), say);
      else if (prior !== undefined) app.asks[q.id] = prior;
      const problem = app.asks[q.id] !== undefined ? checkAsk(q, app.asks[q.id]) : q.optional ? '' : `${app.name}: no answer for "${q.label}"`;
      if (problem) { err(problem); return 2; }
    }
    for (const v of app.manifest.variables) {
      if (v.kind !== 'plain' && app.values[v.name] !== undefined) { err(`${app.name}: answers never carry a value for ${v.name} (${v.kind})`); return 2; }
      if (v.kind === 'plain' && v.value === undefined && interactive && app.values[v.name] === undefined) {
        const cur = typeof known[v.name] === 'string' ? known[v.name] : '';
        const a = await ask(`${app.name}: ${v.name}${v.note ? ` (${v.note})` : ''}${v.optional ? ', optional' : ''}${cur ? ', Enter keeps it' : ''}:`, cur);
        if (a && a !== cur) app.values[v.name] = a;
      }
    }
    if (!app.manifest.lease) continue;
    const def = app.key ?? keyFromFlags(opts.keys ?? [], app, apps) ?? keyDefault(app, app.manifest, { home, env, exists, known });
    if (interactive) {
      const answer = await askUntil(ask, `${app.name}: the service account key for the lease ${app.manifest.lease.app} (its full path, or a variable holding the path${def === 'profile' ? '; Enter keeps the copy in the profile' : ''}; "none" for later)`, def, (v) => (v === 'none' || v === 'profile' ? '' : checkKeyFile(v, { env, exists }).ok ? '' : checkKeyFile(v, { env, exists }).problem), say);
      app.key = answer === 'none' ? undefined : answer;
    } else app.key = def;
    if (app.key && app.key !== 'profile') {
      const c = checkKeyFile(app.key, { env, exists });
      if (!c.ok) { err(`${app.name}: ${c.problem}`); return 2; }
      app.keyGiven = c.via ? undefined : c.path;
      app.key = c.path;
    } else if (app.key === 'profile' && !exists(leaseKeyFile(home, app.manifest.lease.app))) {
      err(`${app.name}: there is no key in the profile yet (${leaseKeyFile(home, app.manifest.lease.app)})`); return 2;
    }
  }

  // 3. Plan
  const planInput = {
    role, kitDir, node, home, kit, tray: answers.tray, quietHour: answers.quietHour, apps, known,
    setVariables: answers.setVariables, start: answers.start,
  };
  const plan = buildPlan(planInput);
  say('');
  for (const l of describePlan(plan, planInput)) say(l);
  say('');
  if (opts.plan) { say('--plan: nothing was done'); return 0; }
  if (interactive) {
    if (!yes(await ask('Go ahead? [y/N]', 'n'))) { say('nothing was done'); return 0; }
  } else say('go ahead: given by the answers file');

  // 4. Do
  const kitBefore = kit.current;
  const result = await runSteps(plan.steps, { run, node, say, err });
  const kitTag = (await git(run, ['-C', kitDir, 'describe', '--tags', '--exact-match', 'HEAD']));
  const appState = { ...(state?.apps ?? {}) };
  for (const app of apps) {
    const head = await git(run, ['-C', app.folder, 'rev-parse', 'HEAD']);
    const commit = head.code === 0 ? head.stdout.trim() : undefined;
    appState[app.id] = { folder: app.folder, ...(commit ? { commit } : {}), ...(app.commit && app.commit !== commit ? { previousCommit: app.commit } : state?.apps?.[app.id]?.previousCommit ? { previousCommit: state.apps[app.id].previousCommit } : {}) };
  }
  const tag = kitTag.code === 0 ? kitTag.stdout.trim() : undefined;
  saveState(home, {
    role,
    kit: { folder: kitDir, track: kit.track === 'branch' ? 'branch' : 'tag', ...(tag ? { tag } : {}), ...(kit.track === 'tag' && kitBefore && kitBefore !== tag ? { previousTag: kitBefore } : state?.kit?.previousTag ? { previousTag: state.kit.previousTag } : {}) },
    appsFolder,
    tray: role === 'mini' ? false : answers.tray !== false,
    quietHour: answers.quietHour,
    apps: appState,
    updatedAt: (io.now ?? (() => new Date()))().toISOString(),
  });
  appendLog(home, [`setup as ${role}: ${result.ok ? 'done' : `stopped at "${result.failed}"`}`], io.now);
  if (!result.ok) { err(`the setup stopped at: ${result.failed}. Fix it, then run the setup again: done steps are skipped or repeated safely.`); return 1; }

  // 5. Variables: what is missing is named, a secret only gets the line to set it
  const missing = plan.variables.filter((v) => v.action === 'missing' || v.action === 'optional-missing');
  if (missing.length) {
    say('');
    say('Set these yourself in PowerShell (the setup never asks for a secret and never shows one):');
    for (const v of missing) {
      say(`  ${v.name} (${v.kind}${v.optional ? ', optional' : ''}${v.note ? `: ${v.note}` : ''})`);
      say(`    ${secretLine(v.name)}`);
    }
  }
  if (!answers.setVariables) {
    const notSet = plan.variables.filter((v) => v.action === 'set').map((v) => v.name);
    if (notSet.length) say(`not set here (the answers say variables: false): ${notSet.join(', ')}`);
  }

  // the downloaded key files: offered for deletion only when a 'lease app add' step copied that file into the profile
  // (never in solo, where the given file is the one in use), and deleted only after a yes
  if (interactive) {
    const copied = (a) => plan.steps.some((s) => s.app === a.id && s.copiesKey === a.keyGiven);
    for (const app of apps.filter((a) => a.keyGiven && copied(a))) {
      if (yes(await ask(`Delete the downloaded key file ${app.keyGiven} now? The copy in the profile is the one in use. [y/N]`, 'n'))) {
        try { fs.rmSync(app.keyGiven); say(`deleted ${app.keyGiven}`); } catch (e) { err(`could not delete ${app.keyGiven} (${e instanceof Error ? e.message : String(e)})`); }
      }
    }
  }

  // 6. Finish
  say('');
  if (!plan.start) {
    say(`Not started yet: open a NEW window (so it sees the variables) and run:`);
    say(`  node "${path.join(kitDir, 'bin', 'desktop-kit-setup.mjs')}" finish`);
    return 0;
  }
  const w = await waitHealthy({ home, health: io.health ?? readHealth, timeoutMs: io.waitMs ?? 90_000 });
  for (const l of describeHealth(w.health)) say(l);
  if (!w.ok) { err(`not every service is up: ${w.reason}`); return 1; }
  say('done');
  return 0;
}

/** --key <path|VAR> (one leased app) or --key <app>=<path|VAR>. */
function keyFromFlags(keys, app, apps) {
  for (const k of keys) {
    const m = /^([a-z0-9][a-z0-9-]*)=(.+)$/.exec(k);
    if (m && m[1] === app.id) return m[2];
  }
  const plain = keys.filter((k) => !/^[a-z0-9][a-z0-9-]*=/.test(k));
  if (plain.length === 1 && apps.filter((a) => a.manifest.lease).length === 1) return plain[0];
  return undefined;
}

function checkAsk(q, v) {
  if ((v === undefined || v === '') && q.optional) return '';
  if (v === undefined || v === '') return `no answer for "${q.label}"`;
  if (q.kind === 'https' && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(v)) return `"${q.label}" must be https://host`;
  if (q.kind === 'database' && !/^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/.test(v)) return `"${q.label}" is not a Firestore database id`;
  if (looksLikeKeyMaterial(v)) return `"${q.label}" got something that looks like a key`;
  return '';
}

async function askUntil(ask, question, def, check, say) {
  for (;;) {
    const a = cleanPath(await ask(question, def));
    const problem = check(a);
    if (!problem) return a.replace(/\/$/, '') || a;
    say(`  ${problem}`);
  }
}

/** The questions of design A, in its order. */
async function askAnswers({ catalog, state, kitDir, ask, say, exists }) {
  say('');
  say('This machine is:');
  say('  1. the mini PC: always on, the preferred holder of every lease, tray off, updates itself at a quiet hour');
  say('  2. my own PC: takes the leased jobs over while the mini PC is off');
  say('  3. the only machine (solo): runs every leased job itself');
  const prevRole = state?.role ? String(ROLES.indexOf(state.role) + 1) : '1';
  let role;
  while (!role) {
    const a = await ask('Which one? (1, 2 or 3)', prevRole);
    role = { 1: 'mini', 2: 'pc', 3: 'solo', mini: 'mini', pc: 'pc', solo: 'solo' }[a.trim()];
  }
  const appsFolder = path.resolve(cleanPath(await ask('The folder the apps are cloned into:', state?.appsFolder ?? path.dirname(kitDir))));
  const tray = role === 'mini' ? false : yes(await ask('The tray icon on this machine? [y/n]', state?.tray === false ? 'n' : 'y'));
  const quietHour = role === 'mini' ? await askTime(ask, state?.quietHour ?? DEFAULT_QUIET_HOUR) : state?.quietHour ?? DEFAULT_QUIET_HOUR;
  say('');
  say('The apps:');
  catalog.apps.forEach((a, i) => {
    const there = exists(path.join(state?.apps?.[a.id]?.folder ?? path.join(appsFolder, a.folder), '.git'));
    say(`  ${i + 1}. ${a.name}${a.summary ? `: ${a.summary}` : ''}${there ? ' (cloned here)' : ''}`);
  });
  const prev = state?.apps ? catalog.apps.map((a, i) => (state.apps[a.id] ? String(i + 1) : '')).filter(Boolean).join(',') : 'all';
  let chosen = [];
  while (!chosen.length) {
    const a = (await ask('Which apps? (numbers like 1,3, or all)', prev || 'all')).trim().toLowerCase();
    chosen = a === 'all' ? catalog.apps.map((x) => x.id) : a.split(/[\s,]+/).map((n) => catalog.apps[Number(n) - 1]?.id).filter(Boolean);
  }
  return { role, appsFolder, tray, quietHour, apps: Object.fromEntries(chosen.map((id) => [id, { asks: {}, values: {} }])), setVariables: true, start: true };
}

async function askTime(ask, def) {
  for (;;) {
    const a = (await ask('The quiet hour for the daily update (hh:mm):', def)).trim();
    if (TIME.test(a)) return a;
  }
}

/** Runs the plan's steps in order; stops at the first one that fails (unless it may fail). */
export async function runSteps(steps, { run, node, say, err }) {
  for (const [i, step] of steps.entries()) {
    say(`[${i + 1}/${steps.length}] ${step.title}${step.program === 'npm' ? ' (this can take a few minutes)' : ''}`);
    let cmd;
    try { cmd = resolveStep(step, node); } catch (e) { err(e instanceof Error ? e.message : String(e)); return { ok: false, failed: step.title }; }
    const r = await run(cmd.program, cmd.args, { cwd: step.cwd });
    if (r.code === 0 || step.allowFail) continue;
    err(`failed (exit ${r.code}): ${commandLine(step)}`);
    for (const l of tailLines(`${r.stdout}\n${r.stderr}`)) err(`  ${l}`);
    return { ok: false, failed: step.title };
  }
  return { ok: true };
}

/**
 * finish: in a new window (which sees the variables set by the setup), check the variables again, start the service
 * and wait up to 90 s for /health. With viaTask the start goes through a one-time task, so the service runs in the
 * signed-in session (the remote mode uses it: a process started inside an ssh session ends with it).
 */
export async function runFinish(opts, io) {
  const { env, out, err, run, kitDir, node, home } = io;
  const state = loadState(home);
  if (!state) { err('this machine was not set up yet: run the setup first'); return 2; }
  let catalog;
  try { catalog = loadCatalog(kitDir); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 1; }
  const missing = [];
  for (const [id, a] of Object.entries(state.apps ?? {})) {
    let manifest = null;
    try { manifest = readManifest(a.folder, catalog.apps.find((c) => c.id === id)); } catch { /* reported by the setup */ }
    for (const v of manifest?.variables ?? []) {
      if (v.optional) continue;
      if ((await readUserVariable(v.name, { env, run })) === undefined) missing.push(v);
    }
  }
  if (missing.length) {
    err('still missing (set them, then run finish again in a new window):');
    for (const v of missing) err(`  ${v.name} (${v.kind}): ${secretLine(v.name)}`);
  }
  const service = path.join(kitDir, 'bin', 'desktop-kit-service.mjs');
  if (opts.viaTask) {
    const name = 'desktop-kit start once';
    const create = await run('schtasks.exe', ['/Create', '/F', '/SC', 'ONCE', '/ST', '00:00', '/TN', name, '/TR', `"${node}" "${service}" start`], {});
    const started = create.code === 0 && (await run('schtasks.exe', ['/Run', '/TN', name], {})).code === 0;
    if (!started) { err('the one-time start task could not run; the service starts at the next sign-in (autostart)'); }
    const w = await waitHealthy({ home, health: io.health ?? readHealth, timeoutMs: io.waitMs ?? 90_000 });
    await run('schtasks.exe', ['/Delete', '/F', '/TN', name], {});
    for (const l of describeHealth(w.health)) out(l);
    if (!w.ok) { err(`not up: ${w.reason}`); return 1; }
    return missing.length ? 1 : 0;
  }
  const r = await run(node, [service, 'start'], {});
  if (r.code !== 0) { err('the service did not start:'); for (const l of tailLines(`${r.stdout}\n${r.stderr}`)) err(`  ${l}`); }
  const w = await waitHealthy({ home, health: io.health ?? readHealth, timeoutMs: io.waitMs ?? 90_000 });
  for (const l of describeHealth(w.health)) out(l);
  if (!w.ok) { err(`not up: ${w.reason}`); return 1; }
  out(missing.length ? 'up, but a variable is missing (above)' : 'done: the service is up');
  return missing.length ? 1 : 0;
}
