// update: the kit to its newest tag (or --to <tag>), each app fast-forwarded, installs and builds again, a restart and
// a health check. --check only tells what is behind. --auto (the mini PC's daily task) asks nothing, writes the setup
// log and rolls back to the kit tag and app commits recorded in setup.json when the service does not come up again.
import fs from 'node:fs';
import path from 'node:path';
import { NO_PROMPT, firstLine, isAccessFailure } from './access.mjs';
import { appendLog, loadState, saveState, tailLines } from './core.mjs';
import { describeHealth, readHealth, waitHealthy } from './health.mjs';
import { loadCatalog, readManifest, servicesFor } from './manifest.mjs';
import { resolveStep } from './setup.mjs';

const LOCKFILES = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json)$/;

const git = (run, args) => run('git', args, {});

/** Whether a failed git call was for lack of access (no login on this machine: a private repository), not the network. */
const noAccess = (r) => isAccessFailure(`${r.stderr}\n${r.stdout}`);

/** Why an app's repository could not be read: "no access" is named as such, anything else with git's first line. */
const unreadableWhy = (r) => noAccess(r)
  ? 'its repository cannot be read from this machine (no access)'
  : `its repository could not be reached (${firstLine(`${r.stderr}\n${r.stdout}`) || `exit ${r.code}`})`;

/**
 * The line for an app that is skipped because its repository could not be read (a fetch or a pull failed). Nothing in it
 * changes, and it neither fails the others' update nor rolls them back. For lack of access it says how to update it.
 */
export function skipLine(id, r) {
  return `${id}: ${unreadableWhy(r)}, so it is skipped (nothing in it is changed)${noAccess(r) ? `; send its commits from a PC that can read it: desktop-kit-setup.mjs remote --apps ${id}` : ''}`;
}

/** The newest v* tag that has the setup program (an older kit cannot update itself further). */
export async function newestTag(kitDir, run) {
  const tags = (await git(run, ['-C', kitDir, 'tag', '--list', 'v*', '--sort=-v:refname'])).stdout.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  for (const tag of tags) {
    if ((await git(run, ['-C', kitDir, 'cat-file', '-e', `${tag}:bin/desktop-kit-setup.mjs`])).code === 0) return tag;
  }
  return undefined;
}

async function currentTag(kitDir, run) {
  const r = await git(run, ['-C', kitDir, 'describe', '--tags', '--exact-match', 'HEAD']);
  return r.code === 0 ? r.stdout.trim() : undefined;
}

async function headOf(folder, run) {
  const r = await git(run, ['-C', folder, 'rev-parse', 'HEAD']);
  return r.code === 0 ? r.stdout.trim() : undefined;
}

async function isDirty(folder, run) {
  return (await git(run, ['-C', folder, 'status', '--porcelain', '--untracked-files=no'])).stdout.trim() !== '';
}

/** update --check: the kit's tag against the newest, each app's commits behind. Changes nothing but the fetched refs. */
export async function updateCheck(io) {
  const { out, err, run, kitDir, home } = io;
  const state = loadState(home);
  if (!state) { err('this machine was not set up yet: run the setup first'); return 2; }
  await git(run, ['-C', kitDir, 'fetch', '--tags', '--quiet', 'origin']);
  const now = await currentTag(kitDir, run);
  const newest = await newestTag(kitDir, run);
  if (state.kit?.track === 'branch') {
    const behind = (await git(run, ['-C', kitDir, 'rev-list', '--count', 'HEAD..@{u}'])).stdout.trim();
    out(`desktop-kit follows its branch: ${behind || '?'} commits behind`);
  } else {
    out(`desktop-kit: ${now ?? 'not on a tag'}, newest ${newest ?? 'none with the setup program'}${now && newest && now === newest ? ' (up to date)' : ''}`);
  }
  for (const [id, a] of Object.entries(state.apps ?? {})) {
    if (!fs.existsSync(path.join(a.folder, '.git'))) { out(`${id}: ${a.folder} is not there`); continue; }
    const fetched = await run('git', ['-C', a.folder, 'fetch', '--quiet'], { extraEnv: NO_PROMPT });
    if (fetched.code !== 0) { out(`${id}: ${unreadableWhy(fetched)}, so what is behind is not known (an update skips it)`); continue; }
    const behind = await git(run, ['-C', a.folder, 'rev-list', '--count', 'HEAD..@{u}']);
    const dirty = await isDirty(a.folder, run);
    out(`${id}: ${behind.code === 0 ? `${behind.stdout.trim()} commits behind` : 'no upstream'}${dirty ? ', local changes (an update skips it)' : ''}`);
  }
  return 0;
}

/**
 * update [--auto] [--to <tag>]. io: { out, err, run, kitDir, node, home, health?, now?, waitMs?, exists? }.
 * Resolves the exit code: 0 updated or up to date, 1 failed (rolled back), 2 not set up.
 */
export async function runUpdate(opts, io) {
  const { run, kitDir, node, home } = io;
  const exists = io.exists ?? fs.existsSync;
  const log = [];
  const say = (l) => { log.push(l); io.out(l); };
  const bad = (l) => { log.push(l); io.err(l); };
  const finish = (code) => { appendLog(home, log, io.now); return code; };
  const state = loadState(home);
  if (!state) { io.err('this machine was not set up yet: run the setup first'); return 2; }
  if (opts.auto && state.role !== 'mini') { io.err('the automatic update is for the mini PC only'); return 2; }
  say(`update${opts.auto ? ' --auto' : ''}${opts.to ? ` --to ${opts.to}` : ''} on ${state.role}`);
  let catalog = null;
  try { catalog = loadCatalog(kitDir); } catch { /* the manifests are checked without it */ }

  const service = (...args) => ({ program: 'node', args: [path.join(kitDir, 'bin', 'desktop-kit-service.mjs'), ...args] });
  // more.extraEnv: variables added to the call's environment; more.skipWhen: a failure it accepts is not logged as a
  // failure but left in `skipped` (the caller skips that app and goes on: it is no reason to roll anything back)
  let skipped;
  const step = async (title, cmd, cwd, more = {}) => {
    const c = resolveStep(cmd, node);
    const r = await run(c.program, c.args, { cwd, ...(more.extraEnv ? { extraEnv: more.extraEnv } : {}) });
    skipped = r.code !== 0 && more.skipWhen?.(r) ? r : undefined;
    if (r.code !== 0 && !skipped) { bad(`failed (exit ${r.code}): ${title}`); for (const l of tailLines(`${r.stdout}\n${r.stderr}`, 8)) bad(`  ${l}`); }
    return r.code === 0;
  };

  // what is there now: the rollback's target
  if ((await git(run, ['-C', kitDir, 'fetch', '--tags', '--quiet', 'origin'])).code !== 0) { bad('the kit\'s origin could not be reached: nothing changed'); return finish(1); }
  const kitBefore = await currentTag(kitDir, run);
  const branchMode = state.kit?.track === 'branch' && !opts.to;
  const target = opts.to ?? (branchMode ? undefined : await newestTag(kitDir, run));
  if (opts.to && (await git(run, ['-C', kitDir, 'cat-file', '-e', `${opts.to}:bin/desktop-kit-setup.mjs`])).code !== 0) {
    bad(`${opts.to} is not a tag with the setup program: nothing changed`); return finish(2);
  }
  const kitHeadBefore = await headOf(kitDir, run);
  const kitMoves = branchMode
    ? (await git(run, ['-C', kitDir, 'rev-list', '--count', 'HEAD..@{u}'])).stdout.trim() !== '0'
    : !!target && target !== kitBefore;

  const apps = [];
  for (const [id, a] of Object.entries(state.apps ?? {})) {
    if (!exists(path.join(a.folder, '.git'))) { say(`${id}: ${a.folder} is not there, skipped`); continue; }
    let manifest = null;
    try { manifest = readManifest(a.folder, catalog?.apps.find((c) => c.id === id)); } catch (e) { say(`${id}: ${e instanceof Error ? e.message.split('\n')[0] : e}`); }
    if (opts.to) { apps.push({ id, folder: a.folder, manifest, moves: false }); continue; }
    if (await isDirty(a.folder, run)) { say(`${id}: ${a.folder} has local changes, so it is skipped (nothing in it is reset)`); apps.push({ id, folder: a.folder, manifest, moves: false }); continue; }
    const fetched = await run('git', ['-C', a.folder, 'fetch', '--quiet'], { extraEnv: NO_PROMPT });
    if (fetched.code !== 0) { say(skipLine(id, fetched)); apps.push({ id, folder: a.folder, manifest, moves: false }); continue; }
    const behind = (await git(run, ['-C', a.folder, 'rev-list', '--count', 'HEAD..@{u}'])).stdout.trim();
    apps.push({ id, folder: a.folder, manifest, moves: behind !== '' && behind !== '0', before: await headOf(a.folder, run) });
  }
  if (!kitMoves && !apps.some((a) => a.moves)) { say('up to date: nothing to do'); return finish(0); }

  // the update itself
  await step('stop the service', service('stop'));
  let ok = true;
  if (kitMoves) {
    ok = branchMode
      ? await step('desktop-kit: pull (fast-forward only)', { program: 'git', args: ['-C', kitDir, 'pull', '--ff-only'] })
      : await step(`desktop-kit to ${target}`, { program: 'git', args: ['-C', kitDir, 'checkout', '--quiet', target] });
    ok = ok && await step('desktop-kit: npm ci', { program: 'npm', args: ['ci'] }, kitDir);
    ok = ok && await step('desktop-kit: npm run build', { program: 'npm', args: ['run', 'build'] }, kitDir);
    if (ok) say(`desktop-kit: ${kitBefore ?? kitHeadBefore?.slice(0, 7)} -> ${branchMode ? (await headOf(kitDir, run))?.slice(0, 7) : target}`);
  }
  const moved = [];
  for (const app of apps.filter((a) => a.moves)) {
    if (!ok) break;
    // git asks for no login here (no prompt in a scheduled task); a repository this machine cannot read is skipped
    ok = await step(`${app.id}: pull (fast-forward only)`, { program: 'git', args: ['-C', app.folder, 'pull', '--ff-only'] }, undefined, { extraEnv: NO_PROMPT, skipWhen: noAccess });
    if (!ok && skipped) { say(skipLine(app.id, skipped)); ok = true; continue; }
    if (!ok) break;
    const after = await headOf(app.folder, run);
    moved.push({ ...app, after });
    const changed = (await git(run, ['-C', app.folder, 'diff', '--name-only', app.before, after])).stdout.split(/\r?\n/);
    // a manifest changed by the pull is read again (its install lines may be new)
    try { app.manifest = readManifest(app.folder, catalog?.apps.find((c) => c.id === app.id)) ?? app.manifest; } catch { /* keep the one read before */ }
    if (changed.some((f) => LOCKFILES.test(f.trim())) && app.manifest) {
      for (const s of app.manifest.install) { ok = ok && await step(`${app.id}: ${s.join(' ')}`, { program: s[0], args: s.slice(1) }, app.folder); }
    }
    for (const svc of app.manifest ? servicesFor(app.manifest, state.role) : []) {
      for (const b of svc.build ?? []) ok = ok && await step(`${app.id}: ${b.join(' ')}`, { program: b[0], args: b.slice(1) }, app.folder);
    }
    if (ok) say(`${app.id}: ${app.before?.slice(0, 7)} -> ${after?.slice(0, 7)}`);
  }
  let health = null;
  if (ok) {
    ok = await step('start the service', service('start'));
    const w = await waitHealthy({ home, health: io.health ?? readHealth, timeoutMs: io.waitMs ?? 90_000 });
    health = w.health;
    if (!w.ok) { bad(`the service is not up after the update: ${w.reason}`); ok = false; }
  }

  if (ok) {
    for (const l of describeHealth(health)) say(l);
    saveState(home, {
      ...state,
      kit: { ...state.kit, ...(branchMode ? {} : { tag: target }), ...(kitMoves && kitBefore && !branchMode ? { previousTag: kitBefore } : {}) },
      apps: Object.fromEntries(Object.entries(state.apps ?? {}).map(([id, a]) => {
        const m = moved.find((x) => x.id === id);
        return [id, m ? { ...a, commit: m.after, previousCommit: m.before } : a];
      })),
      lastUpdate: { at: (io.now ?? (() => new Date()))().toISOString(), result: 'updated' },
    });
    say('updated');
    return finish(0);
  }

  // the rollback: the kit tag and app commits from before this update
  bad('rolling back');
  await step('stop the service', service('stop'));
  if (kitMoves) {
    const back = branchMode ? kitHeadBefore : kitBefore ?? kitHeadBefore;
    if (back) {
      // on a branch the branch itself goes back (reset --keep never drops local changes); on a tag, a checkout
      const args = branchMode ? ['-C', kitDir, 'reset', '--keep', back] : ['-C', kitDir, 'checkout', '--quiet', back];
      await step(`desktop-kit back to ${branchMode ? back.slice(0, 7) : back}`, { program: 'git', args });
      await step('desktop-kit: npm ci', { program: 'npm', args: ['ci'] }, kitDir);
      await step('desktop-kit: npm run build', { program: 'npm', args: ['run', 'build'] }, kitDir);
    }
  }
  for (const app of moved) {
    if (!app.before) continue;
    await step(`${app.id} back to ${app.before.slice(0, 7)}`, { program: 'git', args: ['-C', app.folder, 'reset', '--keep', app.before] });
    const changed = (await git(run, ['-C', app.folder, 'diff', '--name-only', app.before, app.after])).stdout.split(/\r?\n/);
    if (changed.some((f) => LOCKFILES.test(f.trim())) && app.manifest) {
      for (const s of app.manifest.install) await step(`${app.id}: ${s.join(' ')}`, { program: s[0], args: s.slice(1) }, app.folder);
    }
    for (const svc of app.manifest ? servicesFor(app.manifest, state.role) : []) {
      for (const b of svc.build ?? []) await step(`${app.id}: ${b.join(' ')}`, { program: b[0], args: b.slice(1) }, app.folder);
    }
  }
  await step('start the service', service('start'));
  const back = await waitHealthy({ home, health: io.health ?? readHealth, timeoutMs: io.waitMs ?? 90_000 });
  for (const l of describeHealth(back.health)) say(l);
  saveState(home, { ...state, lastUpdate: { at: (io.now ?? (() => new Date()))().toISOString(), result: back.ok ? 'rolled back' : 'rolled back, not up' } });
  bad(back.ok ? 'rolled back: the service runs the versions from before' : `rolled back, but the service is not up: ${back.reason}`);
  return finish(1);
}
