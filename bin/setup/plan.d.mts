// Types for plan.mjs.
import type { Role } from './core.mjs';
import type { Manifest } from './manifest.mjs';

export interface PlanApp {
  id: string; name: string; folder: string; exists: boolean; dirty?: boolean; fresh?: boolean; noAccess?: boolean; bundle?: { branch: string; current?: string }; commit?: string; manifest: Manifest;
  asks?: Record<string, string>; values?: Record<string, string>; key?: string;
}
export interface KitPosition { track: 'tag' | 'branch' | 'none'; current?: string; target?: string; built?: boolean; fromExe?: boolean; note?: string }
export interface PlanInput {
  role: Role; kitDir: string; node: string; home: string; kit?: KitPosition; tray?: boolean; quietHour?: string;
  apps: PlanApp[]; known?: Record<string, string | boolean | undefined>; setVariables?: boolean; start?: boolean;
}
export interface PlanStep { phase: string; title: string; program: string; args: string[]; cwd?: string; allowFail?: boolean; app?: string; copiesKey?: string }
export interface VariableAction {
  app: string; name: string; kind: 'plain' | 'keyfile' | 'secret'; optional: boolean;
  action: 'set' | 'keep' | 'present' | 'missing' | 'optional-missing'; value?: string; note?: string;
}
export interface Plan { role: Role; steps: PlanStep[]; warnings: string[]; variables: VariableAction[]; start: boolean; blocking: string[] }

export const ROLE_NAMES: Record<Role, string>;
export function keyFileAt(app: PlanApp, o: { home: string; inProfile?: boolean }): string | undefined;
export function variableActions(app: PlanApp, o: { known?: PlanInput['known']; keyFile?: string }): VariableAction[];
export function buildPlan(input: PlanInput): Plan;
export function commandLine(step: { program: string; args: string[] }): string;
export function describePlan(plan: Plan, input: PlanInput): string[];
export function secretLine(name: string): string;
