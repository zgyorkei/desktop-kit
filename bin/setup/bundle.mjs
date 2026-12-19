// A git bundle carries an app's repository to a machine that cannot read it (a private GitHub repository, and no login
// on the mini PC): this PC makes the file with its own access, scp copies it, the setup there fetches from it. A bundle
// is a plain file of commits, so nothing secret travels: no token, no key, no credential helper is involved. Only the
// commits that are pushed (origin's default branch) go into it, never this PC's unpushed work. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { NO_PROMPT, firstLine } from './access.mjs';

const REMOTE = 'refs/remotes/origin/';
const HEADS = 'refs/heads/';

/** The branch and the ref a bundle holds, from `git bundle list-heads` ("<sha> <ref>" lines); origin's branches first. */
export function bundleHead(listHeads) {
  const refs = String(listHeads ?? '').split(/\r?\n/).map((l) => l.trim().split(/\s+/)[1]).filter(Boolean);
  const ref = refs.find((r) => r.startsWith(REMOTE) && r !== `${REMOTE}HEAD`) ?? refs.find((r) => r.startsWith(HEADS));
  if (!ref) return undefined;
  return { ref, branch: ref.slice(ref.startsWith(REMOTE) ? REMOTE.length : HEADS.length) };
}

/** origin's default branch in a clone on this PC: origin/HEAD, else origin/main, else origin/master. */
export async function defaultBranch(run, folder) {
  const head = await run('git', ['-C', folder, 'symbolic-ref', '--quiet', '--short', `${REMOTE}HEAD`], {});
  const named = head.code === 0 ? head.stdout.trim().replace(/^origin\//, '') : '';
  if (named) return named;
  for (const b of ['main', 'master']) {
    if ((await run('git', ['-C', folder, 'rev-parse', '--verify', '--quiet', `${REMOTE}${b}`], {})).code === 0) return b;
  }
  return undefined;
}

/**
 * Makes the bundle of an app's pushed default branch from its clone on this PC (this PC has the access the mini PC lacks).
 * Fetches origin first so that "pushed" is current (best effort: with no network the clone's last fetch is used).
 * Resolves { ok: true, branch, commit } or { ok: false, reason }.
 */
export async function makeBundle({ run, folder, file }) {
  await run('git', ['-C', folder, 'fetch', '--quiet', 'origin'], { extraEnv: NO_PROMPT });
  const branch = await defaultBranch(run, folder);
  if (!branch) return { ok: false, reason: `${folder} has no origin/main or origin/master to send` };
  const ref = `${REMOTE}${branch}`;
  const made = await run('git', ['-C', folder, 'bundle', 'create', '--quiet', file, ref], {});
  if (made.code !== 0) return { ok: false, reason: `git bundle create failed: ${firstLine(made.stderr || made.stdout)}` };
  const sha = await run('git', ['-C', folder, 'rev-parse', '--short', ref], {});
  return { ok: true, branch, commit: sha.code === 0 ? sha.stdout.trim() : undefined };
}

/** Takes away only what cloneFromBundle made in a folder that was not a clone before it started. */
function undoInit(folder, folderExisted) {
  try { fs.rmSync(path.join(folder, '.git'), { recursive: true, force: true }); } catch { /* left as it is */ }
  if (!folderExisted) { try { fs.rmdirSync(folder); } catch { /* not empty or gone */ } }
}

/**
 * Fetches a bundle's branch into origin/<branch> of a clone that is there (the refs only: the working tree, the branch and
 * every commit of its own stay as they are; the plan's fast-forward step moves the branch). The bundle is verified first.
 * Resolves { ok: true, branch } or { ok: false, reason }.
 */
export async function fetchBundle({ run, folder, bundle }) {
  const g = (...args) => run('git', ['-C', folder, ...args], {});
  const verified = await g('bundle', 'verify', bundle);
  if (verified.code !== 0) return { ok: false, reason: `the bundle is not usable: ${firstLine(verified.stderr || verified.stdout)}` };
  const heads = await g('bundle', 'list-heads', bundle);
  const head = bundleHead(heads.stdout);
  if (heads.code !== 0 || !head) return { ok: false, reason: 'the bundle holds no branch' };
  const fetched = await g('fetch', '--quiet', bundle, `+${head.ref}:${REMOTE}${head.branch}`);
  if (fetched.code !== 0) return { ok: false, reason: `fetching from the bundle failed: ${firstLine(fetched.stderr || fetched.stdout)}` };
  return { ok: true, branch: head.branch };
}

/**
 * Makes the clone of an app from its bundle where there is none: a new repository, origin set to the app's GitHub address
 * (so a pull from a machine with access works later), the bundle's branch fetched and checked out tracking origin. What
 * it made is taken away again when a step fails. Resolves { ok: true, branch, commit } or { ok: false, reason }.
 */
export async function cloneFromBundle({ run, folder, repo, bundle, exists = fs.existsSync }) {
  const g = (...args) => run('git', ['-C', folder, ...args], {});
  const folderExisted = exists(folder);
  const stop = (reason) => { undoInit(folder, folderExisted); return { ok: false, reason }; };
  const init = await run('git', ['init', '--quiet', folder], {});
  if (init.code !== 0) return stop(`git init failed: ${firstLine(init.stderr || init.stdout)}`);
  const add = await g('remote', 'add', 'origin', repo);
  if (add.code !== 0) return stop(`git remote add failed: ${firstLine(add.stderr || add.stdout)}`);
  const got = await fetchBundle({ run, folder, bundle });
  if (!got.ok) return stop(got.reason);
  const co = await g('checkout', '--quiet', '-B', got.branch, '--track', `origin/${got.branch}`);
  if (co.code !== 0) return stop(`checking out ${got.branch} failed: ${firstLine(co.stderr || co.stdout)}`);
  const sha = await g('rev-parse', '--short', 'HEAD');
  return { ok: true, branch: got.branch, commit: sha.code === 0 ? sha.stdout.trim() : undefined };
}
