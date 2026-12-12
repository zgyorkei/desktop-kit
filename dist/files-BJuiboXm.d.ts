/** Writes `data` to `file` atomically, retrying the rename while Windows holds the target. */
declare function writeFileAtomic(file: string, data: string | Buffer | Uint8Array): Promise<void>;
/** The same, synchronously: for the last write as the app quits. */
declare function writeFileAtomicSync(file: string, data: string | Buffer | Uint8Array): void;
/** Where the kit reports what it noticed but did not throw for (a file set aside); nothing logs by itself. */
type Warn = (message: string) => void;
/**
 * Reads a JSON file: null when it does not exist. A file that does not parse is moved aside (kept for inspection,
 * never overwritten), said through `warn`, and read as missing.
 */
declare function readJsonFile<T>(file: string, warn?: Warn): Promise<T | null>;
/** The local day of a time, YYYY-MM-DD: the day the daily backups count. */
declare function localDay(at: Date): string;
/**
 * Keeps one copy of `file` per day in `backupDir` (named <base>-<day>.bak), the newest `keep` of them. Does nothing
 * when today's copy exists already or the file is missing. Returns the day of the newest backup, if any.
 */
declare function rotateDailyBackup(file: string, backupDir: string, day: string, keep?: number): Promise<string | null>;

export { rotateDailyBackup as a, writeFileAtomicSync as b, localDay as l, readJsonFile as r, writeFileAtomic as w };
export type { Warn as W };
