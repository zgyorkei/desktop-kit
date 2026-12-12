interface CliOptions {
    /** The bin script, for `start` and `autostart` (default: bin/desktop-kit-service.mjs beside the built dist). */
    bin?: string;
    env?: NodeJS.ProcessEnv;
    out?: (line: string) => void;
    err?: (line: string) => void;
}
/** Runs one command; resolves with the exit code. */
declare function main(argv: string[], o?: CliOptions): Promise<number>;
/** Where `lease app add` keeps an app's key: in the profile, beside the settings. */
declare const leaseKeyFile: (home: string, app: string) => string;

export { leaseKeyFile, main };
export type { CliOptions };
