// Types for remote.mjs.
import type { SetupIo } from './setup.mjs';

export const REMOTE_KIT: string;
export function sshOptions(key: string): string[];
export function setVariablesCommand(shell: string, names: string[]): string;
export function withToolPath(command: string): string;
export const LOCAL_APP_DATA_UTF8: string;
export function remoteKeyPath(localAppData: string, app: string): string;
export function chooseHost(o: { host?: string; var: (name: string) => Promise<string | undefined>; lookup: (host: string) => Promise<unknown> }): Promise<{ host: string; why: string }>;
export interface RemoteIo extends SetupIo { lookup?: (host: string) => Promise<unknown>; onRemoteOutput?: (chunk: string) => void }
export function runRemote(opts: { host?: string; key?: string; apps?: string[]; appsFolder?: string; dryRun?: boolean }, io: RemoteIo): Promise<number>;
