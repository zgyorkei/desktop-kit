// Types for setup.mjs.
import type { Env, Out, Role, Runner } from './core.mjs';
import type { HealthReader } from './health.mjs';
import type { Catalog } from './manifest.mjs';
import type { KitPosition, PlanStep } from './plan.mjs';

export interface Answers {
  role: Role; appsFolder?: string; tray?: boolean; quietHour: string;
  apps: Record<string, { folder?: string; key?: string; bundle?: string; asks: Record<string, string>; values: Record<string, string> }>;
  setVariables: boolean; start: boolean;
}
export type Asker = ((question: string, def?: string) => Promise<string>) & { close?: () => void };
export interface SetupIo {
  env: Env; out: Out; err: Out; run: Runner; ask?: Asker; kitDir: string; node: string; home: string;
  health?: HealthReader; exists?: (p: string) => boolean; now?: () => Date; waitMs?: number;
}
export function normalizeAnswers(raw: unknown, catalog: Catalog): Answers;
export function resolveStep(step: { program: string; args: string[] }, node: string): { program: string; args: string[] };
export function kitTarget(o: { kitDir: string; role: Role; fromExe?: boolean; run: Runner; exists?: (p: string) => boolean }): Promise<KitPosition & { built: boolean; fromExe: boolean }>;
export function consoleAsker(): Promise<Asker>;
export function runSetup(opts: { answers?: unknown; plan?: boolean; fromExe?: boolean; keys?: string[] }, io: SetupIo): Promise<number>;
export function runSteps(steps: PlanStep[], o: { run: Runner; node: string; say: Out; err: Out }): Promise<{ ok: true } | { ok: false; failed: string }>;
export function runFinish(opts: { viaTask?: boolean }, io: SetupIo): Promise<number>;
