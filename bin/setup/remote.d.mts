// Types for remote.mjs.
import type { SetupIo } from './setup.mjs';

export const REMOTE_KIT: string;
export function sshOptions(key: string): string[];
export function setVariablesCommand(shell: string, names: string[]): string;
export function withToolPath(command: string): string;
export const LOCAL_APP_DATA_UTF8: string;
export function remoteKeyPath(localAppData: string, app: string): string;
export function chooseHost(o: { host?: string; var: (name: string) => Promise<string | undefined>; lookup: (host: string) => Promise<unknown> }): Promise<{ host: string; why: string }>;
export function isFullWindowsPath(p: string): boolean;
export function mainCheckoutOf(dir: string, readText?: (file: string) => string): string | undefined;
export function appFolderCandidates(o: {
  entry: { id?: string; folder: string }; id: string; appsSource?: string; state?: { apps?: Record<string, { folder?: string }>; appsFolder?: string } | null;
  kitDir: string; readText?: (file: string) => string;
}): { folder: string; why: string }[];
export interface RemoteIo extends SetupIo { lookup?: (host: string) => Promise<unknown>; onRemoteOutput?: (chunk: string) => void; readText?: (file: string) => string }
export function runRemote(opts: { host?: string; key?: string; apps?: string[]; appsFolder?: string; appsSource?: string; dryRun?: boolean }, io: RemoteIo): Promise<number>;
