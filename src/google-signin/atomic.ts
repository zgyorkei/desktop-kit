import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// A write that never leaves a half-written file: to a temporary file, then a
// rename. On Windows a target an antivirus scanner or the search indexer holds
// open fails the rename with EPERM, EBUSY or EACCES for a moment, so the
// rename is retried.
const RETRY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DELAYS_MS = [20, 50, 100, 200, 400, 800, 1000];

const sleepSync = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export function writeFileAtomicSync(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!RETRY.has((err as NodeJS.ErrnoException)?.code ?? '') || attempt >= DELAYS_MS.length) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      sleepSync(DELAYS_MS[attempt]!);
    }
  }
}
