import { DocumentData, FirestoreApi, Db } from '../index.cjs';
import 'firebase/firestore';

interface MigrationMarker {
    name: string;
    at: string;
    documents: number;
    /** SHA-256 of the source as JSON, so the move can be matched to the copy it started from. */
    sourceHash: string;
    /** Where the copy as it was is kept. */
    copy: string;
}
interface MigrationDoc {
    path: string;
    data: DocumentData;
}
interface MigrationPorts<S> {
    /** The marker if this move was made already (read from the server). */
    marker(): Promise<MigrationMarker | null>;
    setMarker(marker: MigrationMarker): Promise<void>;
    /** The old store as it is. */
    readSource(): Promise<S>;
    /** Saves the copy as it was; resolves with where it is kept. */
    saveCopy(source: S): Promise<string>;
    /** Reads that copy back. */
    readCopy(where: string): Promise<unknown>;
    /** The documents to write. */
    toDocs(source: S): MigrationDoc[];
    /** Writes them (in batches); rejects with `written` (the paths written before the failure) when it fails part way. */
    write(docs: MigrationDoc[]): Promise<void>;
    /** The documents read back from the server, by path (null: missing). */
    readBack(paths: string[]): Promise<Map<string, DocumentData | null>>;
    /** Deletes what the move wrote. */
    remove(paths: string[]): Promise<void>;
    /** The app's check of what was read back against the source: the problems found, none when it holds. */
    check(source: S, docs: MigrationDoc[], readBack: Map<string, DocumentData | null>): string[];
}
type MigrationResult = {
    outcome: 'already';
    marker: MigrationMarker;
} | {
    outcome: 'done';
    marker: MigrationMarker;
} | {
    outcome: 'failed';
    step: 'source' | 'copy' | 'upload' | 'check' | 'marker';
    reason: string;
    undone: boolean;
};
/** A stable JSON text (keys sorted), so the same data always hashes the same. */
declare function stableJson(value: unknown): string;
declare function sha256(text: string): Promise<string>;
/**
 * Every document present and equal to what was written (JSON-equal), for plain data. `ignore` leaves out fields the
 * server sets (the updatedAt a `serverTimestamp()` becomes, which the standard rules require). The app adds its own
 * sums on top.
 */
declare function sameDocs(docs: MigrationDoc[], readBack: Map<string, DocumentData | null>, { ignore }?: {
    ignore?: string[];
}): string[];
declare function migrateOnce<S>(name: string, ports: MigrationPorts<S>, now?: () => Date): Promise<MigrationResult>;
/** The Firestore half of the ports: the marker document, batched writes, reads from the server, deletes. */
declare function firestorePorts(api: Pick<FirestoreApi, 'doc' | 'writeBatch' | 'getDocFromServer' | 'setDoc'>, db: Db, { markerPath, batchSize }: {
    markerPath: string;
    batchSize?: number;
}): Pick<MigrationPorts<unknown>, 'marker' | 'setMarker' | 'write' | 'readBack' | 'remove'>;

export { firestorePorts, migrateOnce, sameDocs, sha256, stableJson };
export type { MigrationDoc, MigrationMarker, MigrationPorts, MigrationResult };
