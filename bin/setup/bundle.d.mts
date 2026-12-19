// Types for bundle.mjs.
import type { Runner } from './core.mjs';

/** The branch and the ref a bundle holds, from `git bundle list-heads` output. */
export function bundleHead(listHeads: string | undefined): { ref: string; branch: string } | undefined;
/** origin's default branch in a clone: origin/HEAD, else origin/main, else origin/master. */
export function defaultBranch(run: Runner, folder: string): Promise<string | undefined>;
/** Makes the bundle of an app's pushed default branch from its clone on this PC. */
export function makeBundle(o: { run: Runner; folder: string; file: string }): Promise<{ ok: true; branch: string; commit?: string } | { ok: false; reason: string }>;
/** Fetches a bundle's branch into origin/<branch> of a clone that is there (refs only). */
export function fetchBundle(o: { run: Runner; folder: string; bundle: string }): Promise<{ ok: true; branch: string } | { ok: false; reason: string }>;
/** Makes the clone of an app from its bundle: a new repository, origin set to the app's address, the branch checked out. */
export function cloneFromBundle(o: { run: Runner; folder: string; repo: string; bundle: string; exists?: (p: string) => boolean }): Promise<{ ok: true; branch: string; commit?: string } | { ok: false; reason: string }>;
