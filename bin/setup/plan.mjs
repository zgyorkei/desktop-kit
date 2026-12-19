// The plan: from the answers to the list of steps, each one a program and its arguments. Nothing runs here; the plan
// screen shows these steps and "Go ahead?" runs them in order.
import path from 'node:path';
import { DEFAULT_QUIET_HOUR, leaseKeyFile, removeUpdateTaskArgs, setxArgs, updateTaskArgs } from './core.mjs';
import { fillTemplate, servicesFor } from './manifest.mjs';

export const ROLE_NAMES = { mini: 'the mini PC', pc: 'my own PC', solo: 'the only machine (solo)' };

/** The service CLI as a step's program and arguments. */
const service = (kitDir, ...args) => ({ program: 'node', args: [path.join(kitDir, 'bin', 'desktop-kit-service.mjs'), ...args] });

/** The answers for an app's {placeholders}: its asks. */
const answersOf = (app) => ({ ...(app.asks ?? {}) });

/**
 * Where an app's key file is once the plan has run: the copy in the profile when a 'lease app add' step puts it there
 * (inProfile) or it is there already ("profile"), else the file the user gave, which stays where it is (solo copies
 * nothing), else none.
 */
export function keyFileAt(app, { home, inProfile = false }) {
  if (!app.manifest.lease || !app.key) return undefined;
  if (inProfile || app.key === 'profile') return leaseKeyFile(home, app.manifest.lease.app);
  return app.key;
}

/**
 * What to do about each variable an app's manifest names.
 * known: name -> current value (plain, keyfile) or true/false (secret: only whether it is there).
 * keyFile: where the app's key file is once the plan has run (keyFileAt); a keyfile variable points there.
 */
export function variableActions(app, { known = {}, keyFile }) {
  const out = [];
  const answers = answersOf(app);
  for (const v of app.manifest.variables) {
    const base = { app: app.id, name: v.name, kind: v.kind, optional: v.optional };
    if (v.kind === 'secret') {
      out.push({ ...base, action: known[v.name] ? 'present' : v.optional ? 'optional-missing' : 'missing', ...(v.note ? { note: v.note } : {}) });
      continue;
    }
    const current = typeof known[v.name] === 'string' ? known[v.name] : undefined;
    if (v.kind === 'keyfile') {
      const target = keyFile;
      if (target) out.push(current && path.resolve(current) === path.resolve(target) ? { ...base, action: 'keep' } : { ...base, action: 'set', value: target });
      else out.push(current ? { ...base, action: 'keep' } : { ...base, action: v.optional ? 'optional-missing' : 'missing' });
      continue;
    }
    let wanted;
    if (v.value !== undefined) {
      try { wanted = fillTemplate(v.value, answers); } catch { wanted = undefined; }
    } else if (app.values?.[v.name] !== undefined && app.values[v.name] !== '') wanted = app.values[v.name];
    if (wanted !== undefined) out.push(current === wanted ? { ...base, action: 'keep' } : { ...base, action: 'set', value: wanted });
    else out.push(current ? { ...base, action: 'keep' } : { ...base, action: v.optional ? 'optional-missing' : 'missing' });
  }
  return out;
}

/**
 * The steps for the answers. input: { role, kitDir, node, home, kit: { track, current, target, built, fromExe, note },
 * tray, quietHour, apps: [{ id, name, folder, exists, dirty, fresh, noAccess, commit, manifest, asks, values, key }], known,
 * setVariables, start }. fresh: just cloned (or made from a bundle), so nothing to pull; bundle: { branch, current }, a
 * bundle's branch was fetched into origin/<branch>, so a fast-forward merge replaces the pull; noAccess: its repository
 * cannot be read from this machine, so no pull step (a note says so) and the others go on.
 * An app's key is a file path (copied into the profile by lease app add; solo has no such step, so there it stays where
 * it is), "profile" (the copy already there) or none. The step that copies a key names it as copiesKey.
 */
export function buildPlan(input) {
  const { role, kitDir, home } = input;
  const steps = [];
  const warnings = [];
  const inProfile = new Set(); // the apps whose key a 'lease app add' step leaves in the profile
  const add = (phase, title, cmd, extra = {}) => steps.push({ phase, title, program: cmd.program, args: cmd.args, ...extra });

  // the kit
  const kit = input.kit ?? { track: 'none', built: true, fromExe: false };
  if (kit.note) warnings.push(kit.note);
  let kitMoved = false;
  if (kit.track === 'tag' && kit.target && kit.target !== kit.current) {
    add('kit', `desktop-kit to ${kit.target}`, { program: 'git', args: ['-C', kitDir, 'checkout', '--quiet', kit.target] });
    kitMoved = true;
  } else if (kit.track === 'branch') {
    add('kit', 'desktop-kit: the newest commits of its branch (fast-forward only)', { program: 'git', args: ['-C', kitDir, 'pull', '--ff-only'] });
    kitMoved = true;
  }
  // a kit that moves is installed and built again; the exe hands over a built kit, so then only a move rebuilds it
  if (kitMoved || !kit.built) {
    add('kit', 'desktop-kit: install its packages', { program: 'npm', args: ['ci'] }, { cwd: kitDir });
    add('kit', 'desktop-kit: build it', { program: 'npm', args: ['run', 'build'] }, { cwd: kitDir });
  }

  // the apps
  for (const app of input.apps) {
    if (!app.exists) {
      add('apps', `${app.name}: clone into ${app.folder}`, { program: 'git', args: ['clone', app.manifest.repo, app.folder] });
    } else if (app.dirty) {
      warnings.push(`${app.name}: ${app.folder} has local changes, so it is not pulled (nothing in it is reset)`);
    } else if (app.bundle) {
      // the bundle's branch was fetched into origin/<branch> (refs only); the branch moves here, fast-forward only
      const { branch, current } = app.bundle;
      if (current !== branch) warnings.push(`${app.name}: ${app.folder} is on ${current ?? 'no branch'}, not ${branch}, so the bundle's commits are fetched (origin/${branch}) but not merged`);
      else add('apps', `${app.name}: the newest commits from the bundle (fast-forward only)`, { program: 'git', args: ['-C', app.folder, 'merge', '--ff-only', '--quiet', `origin/${branch}`] });
    } else if (app.noAccess) {
      warnings.push(`${app.name}: its repository cannot be read from this machine (no access), so it is not pulled and stays ${app.commit ? `at ${app.commit.slice(0, 7)}` : 'as it is'}; to update it, run "desktop-kit-setup.mjs remote" from a PC that can read it (it sends a git bundle)`);
    } else if (!app.fresh) {
      add('apps', `${app.name}: the newest commits (fast-forward only)`, { program: 'git', args: ['-C', app.folder, 'pull', '--ff-only'] });
    }
    for (const s of app.manifest.install) add('apps', `${app.name}: ${s.join(' ')}`, { program: s[0], args: s.slice(1) }, { cwd: app.folder, app: app.id });
    const seen = new Set();
    for (const svc of servicesFor(app.manifest, role)) {
      for (const b of svc.build ?? []) {
        const key = b.join('\u0000');
        if (seen.has(key)) continue;
        seen.add(key);
        add('apps', `${app.name}: ${b.join(' ')} (for ${path.posix.basename(svc.module)})`, { program: b[0], args: b.slice(1) }, { cwd: app.folder, app: app.id });
      }
    }
  }
  for (const app of input.apps) {
    for (const svc of servicesFor(app.manifest, role)) {
      add('services', `${app.name}: register ${path.posix.basename(svc.module)} and switch it on`, service(kitDir, 'services', 'add', path.join(app.folder, ...svc.module.split('/')), '--on'), { app: app.id });
    }
    const left = app.manifest.services.filter((s) => s.roles && !s.roles.includes(role));
    for (const s of left) warnings.push(`${app.name}: ${path.posix.basename(s.module)} is not for ${ROLE_NAMES[role]} (only ${s.roles.join(', ')}), so it is left out`);
    for (const o of app.manifest.origins) {
      let origin;
      try { origin = fillTemplate(o, answersOf(app)); } catch { warnings.push(`${app.name}: the origin ${o} has no answer, so it is left out`); continue; }
      add('services', `${app.name}: allow ${origin} to call the service`, service(kitDir, 'origins', 'add', origin), { app: app.id });
    }
  }

  // the lease
  if (role === 'solo') {
    add('machine', 'the lease: solo (this machine runs every leased job)', service(kitDir, 'lease', 'solo'));
    warnings.push('solo: if a second machine is also on solo, both run every leased job (two price checks, two backups)');
  } else {
    add('machine', 'the lease: shared through Firestore (one machine at a time)', service(kitDir, 'lease', 'firestore'));
    for (const app of input.apps) {
      const lease = app.manifest.lease;
      if (!lease) continue;
      if (!app.key) {
        warnings.push(`${app.name}: no key file, so its leased services wait; later: lease app add ${lease.app} <key.json>`);
        continue;
      }
      const args = ['lease', 'app', 'add', lease.app];
      if (app.key !== 'profile') args.push(app.key);
      try {
        if (lease.project) args.push('--project', fillTemplate(lease.project, answersOf(app)));
        if (lease.database) args.push('--database', fillTemplate(lease.database, answersOf(app)));
      } catch (e) {
        warnings.push(`${app.name}: ${e instanceof Error ? e.message : String(e)}, so its lease is not set`);
        continue;
      }
      add('machine', `${app.name}: the lease ${lease.app} with ${app.key === 'profile' ? 'the key already in the profile' : 'its key (copied into the profile)'}`, service(kitDir, ...args), { app: app.id, ...(app.key !== 'profile' ? { copiesKey: app.key } : {}) });
      inProfile.add(app.id);
    }
    if (role === 'mini') add('machine', 'this machine is the preferred holder', service(kitDir, 'lease', 'preferred', 'on'));
  }
  const tray = role === 'mini' ? false : input.tray !== false;
  add('machine', tray ? 'the tray on' : 'the tray off', service(kitDir, 'tray', tray ? 'on' : 'off'));
  add('machine', 'start at sign-in (the Startup shortcut)', service(kitDir, 'autostart', 'on'));
  if (role === 'mini') {
    add('machine', `update by itself every day at ${input.quietHour ?? DEFAULT_QUIET_HOUR}, with a rollback`, updateTaskArgs({ node: input.node, kit: kitDir, time: input.quietHour ?? DEFAULT_QUIET_HOUR }));
  } else {
    add('machine', 'no automatic update on this machine (only the mini PC has one): remove the task if it is there', removeUpdateTaskArgs(), { allowFail: true });
  }

  // the variables
  const variables = input.apps.flatMap((app) => variableActions(app, { known: input.known, keyFile: keyFileAt(app, { home, inProfile: inProfile.has(app.id) }) }));
  if (input.setVariables !== false) {
    for (const v of variables.filter((x) => x.action === 'set')) {
      add('variables', `set ${v.name} (${v.kind === 'keyfile' ? 'the key file path' : 'plain'})`, setxArgs(v.name, v.value), { app: v.app });
    }
  }
  const blocking = variables.filter((v) => (input.setVariables !== false && v.action === 'set') || v.action === 'missing');
  const start = input.start !== false && blocking.length === 0;
  if (start) add('start', 'start the service and wait for it', service(kitDir, 'start'));
  return { role, steps, warnings, variables, start, blocking: blocking.map((v) => v.name) };
}

/** A step as one line of text for the screen (paths quoted when they hold a space). */
export function commandLine(step) {
  const q = (a) => (/[\s"]/.test(a) || a === '' ? `"${a.replace(/"/g, '\\"')}"` : a);
  return [step.program, ...step.args].map(q).join(' ');
}

/** The plan screen. */
export function describePlan(plan, input) {
  const lines = [`The plan for ${ROLE_NAMES[plan.role]}:`];
  const k = input.kit ?? {};
  lines.push(`  desktop-kit in ${input.kitDir}${k.current ? ` (now ${k.current})` : ''}${k.target && k.target !== k.current ? `, to ${k.target}` : ''}${k.track === 'branch' ? ', following its branch' : ''}`);
  for (const app of input.apps) lines.push(`  ${app.name} in ${app.folder}${app.exists ? '' : ' (cloned)'}`);
  lines.push('', 'Steps:');
  plan.steps.forEach((s, i) => {
    lines.push(`  ${String(i + 1).padStart(2)}. ${s.title}`);
    lines.push(`      ${commandLine(s)}${s.cwd ? `   (in ${s.cwd})` : ''}`);
  });
  const by = (a) => plan.variables.filter((v) => v.action === a).map((v) => v.name);
  lines.push('', 'Variables (names only):');
  if (input.setVariables !== false && by('set').length) lines.push(`  set: ${by('set').join(', ')}`);
  if (by('keep').length) lines.push(`  already set, kept: ${by('keep').join(', ')}`);
  if (by('present').length) lines.push(`  secrets already set (checked, never read out): ${by('present').join(', ')}`);
  if (by('missing').length) lines.push(`  missing, you set them: ${by('missing').join(', ')}`);
  if (by('optional-missing').length) lines.push(`  not set, optional: ${by('optional-missing').join(', ')}`);
  if (!plan.variables.length) lines.push('  none');
  if (plan.warnings.length) { lines.push('', 'Note:'); for (const w of plan.warnings) lines.push(`  ${w}`); }
  lines.push('', plan.start ? 'At the end the service starts and the setup waits for it.' : `At the end the service is not started (a variable was set or is missing): open a new window and run "node ${path.join(input.kitDir, 'bin', 'desktop-kit-setup.mjs')} finish".`);
  return lines;
}

/** The line a person runs to set a secret themselves; the value is a placeholder, never a value. */
export const secretLine = (name) => `[Environment]::SetEnvironmentVariable('${name}', '<the value>', 'User')`;
