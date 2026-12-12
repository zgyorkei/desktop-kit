// Types for update.mjs.
import type { Runner } from './core.mjs';
import type { SetupIo } from './setup.mjs';

export function newestTag(kitDir: string, run: Runner): Promise<string | undefined>;
export function updateCheck(io: SetupIo): Promise<number>;
export function runUpdate(opts: { auto?: boolean; to?: string }, io: SetupIo): Promise<number>;
