// Types for core.mjs (the tests are TypeScript; the setup itself is plain .mjs so it runs before npm ci).
export interface RunResult { code: number; stdout: string; stderr: string }
export interface RunOptions { cwd?: string; env?: NodeJS.ProcessEnv; extraEnv?: Record<string, string>; input?: string; timeoutMs?: number; onOutput?: (chunk: string) => void; inherit?: boolean }
export type Runner = (program: string, args: string[], options?: RunOptions) => Promise<RunResult>;
export type Env = Record<string, string | undefined>;
export type Out = (line: string) => void;
export interface Step { program: string; args: string[] }

export const SETUP_FILE: string;
export const UPDATE_TASK: string;
export const DEFAULT_QUIET_HOUR: string;
export const NAME: RegExp;
export const VARIABLE: RegExp;
export const ROLES: readonly ['mini', 'pc', 'solo'];
export type Role = 'mini' | 'pc' | 'solo';

export interface SetupState {
  schema: 1;
  role: Role;
  kit?: { folder?: string; track?: 'tag' | 'branch'; tag?: string; previousTag?: string };
  appsFolder?: string;
  tray?: boolean;
  quietHour?: string;
  apps?: Record<string, { folder: string; commit?: string; previousCommit?: string }>;
  updatedAt?: string;
  lastUpdate?: { at: string; result: string };
}

export function makeRunner(): Runner;
export function serviceHome(env?: Env): string;
export function leaseKeyFile(home: string, app: string): string;
export function npmCommand(nodePath?: string, exists?: (p: string) => boolean): { program: string; prefix: string[] };
export function repositoryOf(dir: string, exists?: (p: string) => boolean): string | undefined;
export function loadState(home: string): SetupState | null;
export function saveState(home: string, state: Omit<SetupState, 'schema'> & { schema?: 1 }): void;
export function setupLogFile(home: string): string;
export function appendLog(home: string, lines: string[], now?: () => Date): void;
export function looksLikeKeyMaterial(text: string): boolean;
export function cleanPath(input: unknown): string;
export type KeyCheck = { ok: true; path: string; via?: string } | { ok: false; problem: string };
export function checkKeyFile(input: string, o?: { env?: Env; exists?: (p: string) => boolean; isFile?: (p: string) => boolean; repoOf?: (dir: string) => string | undefined }): KeyCheck;
export function keyVariableOf(app: string): string;
export function setxArgs(name: string, value: string): Step;
export function regQueryArgs(name: string): Step;
export function parseRegQuery(output: string, name: string): string | undefined;
export function readUserVariable(name: string, o?: { env?: Env; run?: Runner }): Promise<string | undefined>;
export function updateTaskArgs(o: { node: string; kit: string; time?: string; name?: string }): Step;
export function removeUpdateTaskArgs(name?: string): Step;
export function tailLines(text: unknown, count?: number): string[];
