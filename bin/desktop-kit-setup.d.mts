// Types for desktop-kit-setup.mjs (its tests call main with a fake runner).
import type { Env, Out, Runner } from './setup/core.mjs';
import type { HealthReader } from './setup/health.mjs';
import type { Asker } from './setup/setup.mjs';

export const USAGE: string;
export function parseArgs(argv: string[]): { word: 'setup' | 'finish' | 'update' | 'remote' | 'help'; flags: Record<string, string | true>; keys: string[] };
export function main(argv: string[], io?: {
  env?: Env; out?: Out; err?: Out; run?: Runner; kitDir?: string; node?: string; home?: string; stdin?: NodeJS.ReadableStream;
  ask?: Asker; health?: HealthReader; waitMs?: number; exists?: (p: string) => boolean; lookup?: (host: string) => Promise<unknown>;
}): Promise<number>;
