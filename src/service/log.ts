import fs from 'node:fs';
import path from 'node:path';

// The service's log file, in its folder in the profile: one line per event, rotated at about a megabyte with three
// old files kept. Every line passes redact first, so a token a service logs by mistake does not land on disk.

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
  /** The same log, its lines marked with a scope (a service's name). */
  child(scope: string): Logger;
}

const SECRET_PATTERNS: [RegExp, string][] = [
  // an Authorization header's value
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  // key=value and "key": "value" for the usual secret names
  [/\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|apikey|private[_-]?key|client[_-]?secret|cookie)[\w-]*)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi, '$1$2[redacted]'],
  // a JSON Web Token (a Firebase ID token is one)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[redacted]'],
  // a long run of key-like characters, letters and digits mixed (40 or more; a folder path has its separators)
  [/(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Za-z])[A-Za-z0-9+_-]{40,}={0,2}/g, '[redacted]'],
];

/** The text with anything that looks like a credential replaced by [redacted]. */
export function redact(text: string): string {
  let t = text;
  for (const [re, by] of SECRET_PATTERNS) t = t.replace(re, by);
  return t;
}

/** An error's message for a response or the health route: redacted, one line, no folders of this PC, short. */
export function publicMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const t = redact(raw)
    .replace(/[A-Za-z]:\\[^\s'"]*/g, '<path>')
    .replace(/(^|[\s'"(])\/(?:[\w.-]+\/)+[\w.-]*/g, '$1<path>')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > 200 ? `${t.slice(0, 197)}...` : t;
}

const describe = (err: unknown): string => (err instanceof Error ? err.stack || err.message : String(err));

export interface FileLoggerOptions {
  /** Rotate when the file is past this size (default about a megabyte). */
  maxBytes?: number;
  /** Old files kept: service.log.1 to service.log.<keep> (default 3). */
  keep?: number;
  /** Also writes each line here (the CLI's `run` passes the console). */
  echo?: (line: string) => void;
  now?: () => Date;
}

/** A logger writing to `file`, synchronously (a line is on disk before the next one, even if the process dies). */
export function fileLogger(file: string, o: FileLoggerOptions = {}): Logger {
  const maxBytes = o.maxBytes ?? 1_000_000;
  const keep = o.keep ?? 3;
  const now = o.now ?? (() => new Date());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rotate = () => {
    let size: number;
    try { size = fs.statSync(file).size; } catch { return; }
    if (size < maxBytes) return;
    try {
      fs.rmSync(`${file}.${keep}`, { force: true });
      for (let i = keep - 1; i >= 1; i--) if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
      fs.renameSync(file, `${file}.1`);
    } catch {
      // a file held open elsewhere: keep writing to the long one rather than lose the line
    }
  };
  const write = (level: string, scope: string | undefined, message: string) => {
    const line = `${now().toISOString()} ${level}${scope ? ` [${scope}]` : ''} ${redact(message)}`;
    try {
      rotate();
      fs.appendFileSync(file, `${line}\n`);
    } catch {
      // the log is never the reason the service stops
    }
    o.echo?.(line);
  };
  const make = (scope?: string): Logger => ({
    info: (m) => write('INFO', scope, m),
    warn: (m) => write('WARN', scope, m),
    error: (m, err) => write('ERROR', scope, err === undefined ? m : `${m}: ${describe(err)}`),
    child: (s) => make(scope ? `${scope}/${s}` : s),
  });
  return make();
}

/** A logger that keeps its lines in memory (tests), redacted like the file's. */
export function memoryLogger(lines: string[] = []): Logger & { lines: string[] } {
  const make = (scope?: string): Logger => ({
    info: (m) => { lines.push(`INFO${scope ? ` [${scope}]` : ''} ${redact(m)}`); },
    warn: (m) => { lines.push(`WARN${scope ? ` [${scope}]` : ''} ${redact(m)}`); },
    error: (m, err) => { lines.push(`ERROR${scope ? ` [${scope}]` : ''} ${redact(err === undefined ? m : `${m}: ${describe(err)}`)}`); },
    child: (s) => make(scope ? `${scope}/${s}` : s),
  });
  return Object.assign(make(), { lines });
}
