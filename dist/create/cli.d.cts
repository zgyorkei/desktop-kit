interface CreateCliOptions {
    env?: NodeJS.ProcessEnv;
    out?: (line: string) => void;
    err?: (line: string) => void;
    /** The kit's root, for the tests. */
    root?: string;
    /** Runs the kits step, for the tests. */
    runKits?: (folder: string, args: string[]) => void;
}
declare const USAGE: string[];
/** Runs one command; resolves with the exit code (the work is all synchronous: the promise is for the bin's `await`). */
declare function main(argv: string[], o?: CreateCliOptions): Promise<number>;

export { USAGE, main };
export type { CreateCliOptions };
