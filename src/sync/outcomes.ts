import type { PendingWrites } from './pending';

// What happened to a change Firestore refused, kept on disk so the reason survives a reload (BrickBudget kept its
// refusals in memory, and a reload lost them). With last-write-wins per field there are two refusals worth showing:
// an edit made offline to something deleted elsewhere (NOT_FOUND), and a write the rules refused.
//
// Firestore's offline queue answers a write when the server does; a page closed before that never hears the answer,
// and the SDK drops a refused write it replays after a reload without telling anyone. So the log holds what this page
// heard, not every refusal there was.

export type OutcomeKind = 'deleted-elsewhere' | 'refused' | 'failed';

export interface WriteLabel {
  /** What the change was, in the app's words ("Amount of Rent, March"). */
  what: string;
  /** The document it wrote. */
  path: string;
}

export interface WriteOutcome extends WriteLabel {
  id: string;
  kind: OutcomeKind;
  /** Firestore's error code ("not-found", "permission-denied"). */
  code: string;
  at: string;
}

/** The kind of a write's failure, from Firestore's error code. */
export function classifyWriteError(err: unknown): { kind: OutcomeKind; code: string } {
  const code = typeof (err as { code?: unknown })?.code === 'string' ? String((err as { code: string }).code).replace(/^firestore\//, '') : 'unknown';
  if (code === 'not-found') return { kind: 'deleted-elsewhere', code };
  if (code === 'permission-denied' || code === 'invalid-argument' || code === 'failed-precondition') return { kind: 'refused', code };
  return { kind: 'failed', code };
}

/** The part of the Web Storage API the log uses (localStorage in a page). */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface OutcomeLogOptions {
  /** Where the log lives; keyed per store and account, so two stores or accounts never mix (`outcomeKey`). */
  key: string;
  storage?: KeyValueStorage;
  /** The newest kept (50 by default). */
  keep?: number;
  now?: () => Date;
}

export const outcomeKey = (storeKey: string, uid: string): string => `desktop-kit.sync.outcomes.${storeKey}.${uid}`;

export class OutcomeLog {
  private readonly storage: KeyValueStorage | null;
  private readonly listeners = new Set<(list: WriteOutcome[]) => void>();
  private seq = 0;

  constructor(private readonly o: OutcomeLogOptions) {
    this.storage = o.storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
  }

  list(): WriteOutcome[] {
    try {
      const raw = this.storage?.getItem(this.o.key);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(isOutcome) : [];
    } catch {
      return [];
    }
  }

  add(label: WriteLabel, err: unknown): WriteOutcome {
    const at = (this.o.now?.() ?? new Date()).toISOString();
    const outcome: WriteOutcome = { id: `${Date.parse(at).toString(36)}-${(this.seq++).toString(36)}`, ...label, ...classifyWriteError(err), at };
    this.save([...this.list(), outcome].slice(-(this.o.keep ?? 50)));
    return outcome;
  }

  /** The user read it ("Forget it"). */
  forget(id: string): void {
    this.save(this.list().filter((o) => o.id !== id));
  }

  onChange(fn: (list: WriteOutcome[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private save(list: WriteOutcome[]): void {
    try {
      this.storage?.setItem(this.o.key, JSON.stringify(list));
    } catch {
      // A full or blocked storage: the outcome still reaches the listeners below.
    }
    for (const fn of this.listeners) fn(list);
  }
}

const isOutcome = (v: unknown): v is WriteOutcome =>
  !!v && typeof v === 'object' && ['id', 'what', 'path', 'kind', 'code', 'at'].every((k) => typeof (v as Record<string, unknown>)[k] === 'string');

/**
 * Sends a write without waiting for it (offline, its promise settles only when the device is online again): counted
 * as not sent until Firestore answers, and a refusal kept in the log. The page has already shown the change.
 */
export function sendWrite(write: Promise<unknown>, label: WriteLabel, { pending, outcomes }: { pending?: PendingWrites; outcomes?: OutcomeLog }): void {
  const p = pending ? pending.track(write) : write;
  p.catch((err: unknown) => outcomes?.add(label, err));
}
