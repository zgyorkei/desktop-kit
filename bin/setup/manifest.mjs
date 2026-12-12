// The catalog (catalog/apps.json in desktop-kit: which apps there are and where they live) and each app's own manifest
// (desktop-kit.app.json at the app's root: its services, origins, variable names, lease and install steps). Both carry
// names only: a manifest that holds a key or a secret value is refused.
import fs from 'node:fs';
import path from 'node:path';
import { NAME, ROLES, VARIABLE, looksLikeKeyMaterial } from './core.mjs';

export const MANIFEST_FILE = 'desktop-kit.app.json';
const ASK_ID = /^[a-z][a-zA-Z0-9]*$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATABASE_ID = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;
const KINDS = ['plain', 'keyfile', 'secret'];
const ASK_KINDS = ['text', 'https', 'database', 'path'];
/** The programs an install or build step may run. */
export const STEP_PROGRAMS = ['npm'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

/** A repository address compared loosely: no .git, no trailing slash, any case. */
export const sameRepo = (a, b) => {
  const n = (s) => String(s).trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
  return n(a) === n(b);
};

/** The catalog checked: { schema: 1, apps: [{ id, name, repo, folder, summary? }] }. Throws with every problem. */
export function validateCatalog(raw) {
  const problems = [];
  if (!isObject(raw) || raw.schema !== 1) throw new Error('the catalog is not schema 1');
  if (!Array.isArray(raw.apps) || raw.apps.length === 0) throw new Error('the catalog lists no apps');
  if (looksLikeKeyMaterial(JSON.stringify(raw))) throw new Error('the catalog holds something that looks like a key');
  const seen = new Set();
  const apps = raw.apps.map((a, i) => {
    const where = `catalog app ${i + 1}`;
    if (!isObject(a)) { problems.push(`${where} is not an object`); return null; }
    if (!nonEmpty(a.id) || !NAME.test(a.id)) problems.push(`${where}: id ${JSON.stringify(a.id)} is not an app name`);
    else if (seen.has(a.id)) problems.push(`${where}: id ${a.id} is listed twice`);
    seen.add(a.id);
    if (!nonEmpty(a.name)) problems.push(`${where}: no name`);
    if (!nonEmpty(a.repo) || !a.repo.startsWith('https://')) problems.push(`${where}: repo must be an https address`);
    if (!nonEmpty(a.folder) || /[\\/:*?"<>|]/.test(a.folder) || a.folder === '.' || a.folder === '..') problems.push(`${where}: folder must be a plain folder name`);
    return { id: a.id, name: a.name, repo: a.repo, folder: a.folder, ...(nonEmpty(a.summary) ? { summary: a.summary } : {}) };
  });
  if (problems.length) throw new Error(problems.join('\n'));
  return { schema: 1, apps };
}

/** catalog/apps.json of a kit folder, checked. */
export function loadCatalog(kitDir) {
  const file = path.join(kitDir, 'catalog', 'apps.json');
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new Error(`${file} could not be read (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  return validateCatalog(raw);
}

/** The {id} placeholders a text uses. */
export const placeholders = (text) => [...String(text).matchAll(/\{([a-zA-Z0-9]+)\}/g)].map((m) => m[1]);

/** A text with its {id} placeholders filled from the answers. Throws when one has no answer. */
export function fillTemplate(text, answers) {
  return String(text).replace(/\{([a-zA-Z0-9]+)\}/g, (_, id) => {
    const v = answers?.[id];
    if (v === undefined || v === '') throw new Error(`no answer for {${id}}`);
    return v;
  });
}

function checkSteps(steps, where, problems) {
  if (steps === undefined) return [];
  if (!Array.isArray(steps)) { problems.push(`${where} must be a list of commands`); return []; }
  return steps.map((s, i) => {
    if (!Array.isArray(s) || s.length < 2 || !s.every(nonEmpty)) { problems.push(`${where} ${i + 1} must be a command and its arguments, like ["npm", "ci"]`); return []; }
    if (!STEP_PROGRAMS.includes(s[0])) problems.push(`${where} ${i + 1}: only ${STEP_PROGRAMS.join(', ')} may run, not ${JSON.stringify(s[0])}`);
    if (s.some((a) => /[&|<>^%\r\n]/.test(a))) problems.push(`${where} ${i + 1}: an argument holds a shell character`);
    return [...s];
  });
}

/**
 * An app's manifest checked and normalized. With the catalog entry, its id and repository must match it.
 * Throws an Error listing every problem.
 */
export function validateManifest(raw, entry) {
  const problems = [];
  if (!isObject(raw)) throw new Error('the manifest is not a JSON object');
  if (looksLikeKeyMaterial(JSON.stringify(raw))) throw new Error('the manifest holds something that looks like a key: a manifest carries names only');
  if (raw.schema !== 1) problems.push(`schema must be 1, not ${JSON.stringify(raw.schema)}`);
  if (!nonEmpty(raw.app) || !NAME.test(raw.app)) problems.push(`app ${JSON.stringify(raw.app)} is not an app name`);
  if (!nonEmpty(raw.name)) problems.push('no name');
  if (!nonEmpty(raw.repo) || !raw.repo.startsWith('https://')) problems.push('repo must be an https address');
  if (entry) {
    if (raw.app !== entry.id) problems.push(`app is ${JSON.stringify(raw.app)}, the catalog calls it ${entry.id}`);
    if (nonEmpty(raw.repo) && !sameRepo(raw.repo, entry.repo)) problems.push(`repo ${raw.repo} is not the catalog's ${entry.repo}`);
  }

  const asks = [];
  if (raw.ask !== undefined && !Array.isArray(raw.ask)) problems.push('ask must be a list');
  for (const [i, a] of (Array.isArray(raw.ask) ? raw.ask : []).entries()) {
    if (!isObject(a) || !nonEmpty(a.id) || !ASK_ID.test(a.id)) { problems.push(`ask ${i + 1} needs an id like "site"`); continue; }
    if (asks.some((x) => x.id === a.id)) problems.push(`ask ${a.id} is there twice`);
    if (!nonEmpty(a.label)) problems.push(`ask ${a.id} needs a label`);
    if (a.from !== undefined && !(nonEmpty(a.from) && VARIABLE.test(a.from))) problems.push(`ask ${a.id}: from must be a variable name`);
    if (a.kind !== undefined && !ASK_KINDS.includes(a.kind)) problems.push(`ask ${a.id}: kind must be one of ${ASK_KINDS.join(', ')}`);
    if (a.default !== undefined && typeof a.default !== 'string') problems.push(`ask ${a.id}: default must be text`);
    asks.push({ id: a.id, label: a.label, kind: a.kind ?? 'text', ...(a.from ? { from: a.from } : {}), ...(a.default !== undefined ? { default: a.default } : {}), optional: a.optional === true });
  }
  const askIds = new Set(asks.map((a) => a.id));
  const checkPlaceholders = (text, where) => {
    for (const id of placeholders(text)) if (!askIds.has(id)) problems.push(`${where} uses {${id}}, which no ask gives`);
  };

  const install = checkSteps(raw.install, 'install step', problems);

  const services = [];
  if (!Array.isArray(raw.services)) problems.push('services must be a list');
  for (const [i, s] of (Array.isArray(raw.services) ? raw.services : []).entries()) {
    if (!isObject(s) || !nonEmpty(s.module)) { problems.push(`service ${i + 1} needs a module`); continue; }
    const m = s.module.replace(/\\/g, '/');
    if (m.startsWith('/') || /^[a-zA-Z]:/.test(m) || m.split('/').includes('..') || !/\.(mjs|js)$/.test(m)) problems.push(`service ${s.module}: the module must be a .mjs or .js path inside the app`);
    let roles;
    if (s.roles !== undefined) {
      if (!Array.isArray(s.roles) || s.roles.length === 0 || !s.roles.every((r) => ROLES.includes(r))) problems.push(`service ${s.module}: roles must be some of ${ROLES.join(', ')}`);
      else roles = [...s.roles];
    }
    const build = checkSteps(s.build, `service ${s.module} build step`, problems);
    services.push({ module: m, ...(roles ? { roles } : {}), ...(build.length ? { build } : {}), ...(s.leased === true ? { leased: true } : {}) });
  }

  const origins = [];
  if (raw.origins !== undefined && !Array.isArray(raw.origins)) problems.push('origins must be a list');
  for (const o of Array.isArray(raw.origins) ? raw.origins : []) {
    if (!nonEmpty(o)) { problems.push('an origin is empty'); continue; }
    checkPlaceholders(o, `origin ${o}`);
    if (!placeholders(o).length && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)) problems.push(`origin ${o} must be https://host`);
    origins.push(o);
  }

  const variables = [];
  if (raw.variables !== undefined && !Array.isArray(raw.variables)) problems.push('variables must be a list');
  for (const [i, v] of (Array.isArray(raw.variables) ? raw.variables : []).entries()) {
    if (!isObject(v) || !nonEmpty(v.name) || !VARIABLE.test(v.name)) { problems.push(`variable ${i + 1} needs a NAME_LIKE_THIS`); continue; }
    if (!KINDS.includes(v.kind)) problems.push(`variable ${v.name}: kind must be plain, keyfile or secret`);
    if (v.value !== undefined) {
      if (v.kind !== 'plain') problems.push(`variable ${v.name}: a ${v.kind} variable never has a value in the manifest`);
      else if (typeof v.value !== 'string') problems.push(`variable ${v.name}: value must be text`);
      else checkPlaceholders(v.value, `variable ${v.name}`);
    }
    if (variables.some((x) => x.name === v.name)) problems.push(`variable ${v.name} is there twice`);
    variables.push({ name: v.name, kind: v.kind, ...(v.kind === 'plain' && typeof v.value === 'string' ? { value: v.value } : {}), optional: v.optional === true, ...(nonEmpty(v.note) ? { note: v.note } : {}) });
  }

  let lease;
  if (raw.lease !== undefined) {
    if (!isObject(raw.lease) || !nonEmpty(raw.lease.app) || !NAME.test(raw.lease.app)) problems.push('lease needs an app name');
    else {
      lease = { app: raw.lease.app };
      for (const [k, rule] of [['project', PROJECT_ID], ['database', DATABASE_ID]]) {
        const v = raw.lease[k];
        if (v === undefined) continue;
        if (!nonEmpty(v)) { problems.push(`lease ${k} must be text`); continue; }
        if (placeholders(v).length) checkPlaceholders(v, `lease ${k}`);
        else if (!rule.test(v)) problems.push(`lease ${k} ${JSON.stringify(v)} is not a valid id`);
        lease[k] = v;
      }
    }
  }
  if (variables.some((v) => v.kind === 'keyfile') && !lease) problems.push('a keyfile variable needs a lease (its key is the lease key kept in the profile)');

  if (problems.length) throw new Error(problems.join('\n'));
  return { schema: 1, app: raw.app, name: raw.name, repo: raw.repo, ask: asks, install, services, origins, variables, ...(lease ? { lease } : {}) };
}

/** An app folder's manifest (desktop-kit.app.json), checked; null when the folder has none. */
export function readManifest(folder, entry) {
  const file = path.join(folder, MANIFEST_FILE);
  if (!fs.existsSync(file)) return null;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new Error(`${file} is not valid JSON (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  try { return validateManifest(raw, entry); } catch (e) {
    throw new Error(`${file}:\n${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}

/** A manifest from git when the working tree has none yet (after a fetch): origin/HEAD, else origin/main. */
export async function manifestFromGit(folder, entry, run) {
  for (const ref of ['origin/HEAD', 'origin/main']) {
    const r = await run('git', ['-C', folder, 'show', `${ref}:${MANIFEST_FILE}`], {});
    if (r.code !== 0) continue;
    try { return validateManifest(JSON.parse(r.stdout), entry); } catch (e) {
      throw new Error(`${folder} ${ref}:${MANIFEST_FILE}:\n${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  }
  return null;
}

/** The services an app runs in a role. */
export const servicesFor = (manifest, role) => manifest.services.filter((s) => !s.roles || s.roles.includes(role));
