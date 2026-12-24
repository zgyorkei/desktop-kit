import { SpawnOptions, ChildProcess } from 'node:child_process';
import { ServiceHostOptions } from './index.cjs';
import 'node:http';

interface CliOptions {
    /** The bin script, for `start` and `autostart` (default: bin/desktop-kit-service.mjs beside the built dist). */
    bin?: string;
    env?: NodeJS.ProcessEnv;
    out?: (line: string) => void;
    err?: (line: string) => void;
    /** The kit's folder, for the code stamps (default: the folder above the built dist). */
    kitRoot?: string;
    /** How a successor service is started when the service restarts itself (tests; default node's spawn). */
    spawn?: SpawnService;
    /** How long a restarting service waits for its successor to answer before it goes on itself (default 20 s). */
    successorWaitMs?: number;
    /** Options handed to the service `run` starts (tests: a port, no tray, short update times). */
    host?: Partial<ServiceHostOptions>;
}
/** What starting a successor needs of a child process. */
type SpawnService = (command: string, args: string[], options: SpawnOptions) => Pick<ChildProcess, 'once' | 'unref' | 'kill'>;
/** Runs one command; resolves with the exit code. */
declare function main(argv: string[], o?: CliOptions): Promise<number>;
/** Where `lease app add` keeps an app's key: in the profile, beside the settings. */
declare const leaseKeyFile: (home: string, app: string) => string;

export { leaseKeyFile, main };
export type { CliOptions, SpawnService };
