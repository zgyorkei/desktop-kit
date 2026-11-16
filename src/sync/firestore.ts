import type { FirebaseApp } from 'firebase/app';
import type { Db, FirestoreApi } from './api';
import { DEFAULT_DATABASE } from './config';

export interface OpenFirestoreOptions {
  /** A named database; the project's (default) one when absent. */
  databaseId?: string;
  /**
   * 'persistent' (the standard): Firestore's own copy on disk, shared by the app's tabs, so changes made offline
   * survive a reload and are sent when the device is online again. 'memory' only where a disk copy is unwanted.
   */
  cache?: 'persistent' | 'memory';
}

/**
 * The app's Firestore, with the offline copy on disk on every device (the phone, the website and the desktop's page).
 * A second call for the same app and database returns the instance the first made.
 */
export function openFirestore(api: FirestoreApi, app: FirebaseApp, { databaseId, cache = 'persistent' }: OpenFirestoreOptions = {}): Db {
  const database = databaseId && databaseId !== DEFAULT_DATABASE ? databaseId : undefined;
  const localCache =
    cache === 'persistent' ? api.persistentLocalCache({ tabManager: api.persistentMultipleTabManager() }) : api.memoryLocalCache();
  try {
    return database ? api.initializeFirestore(app, { localCache }, database) : api.initializeFirestore(app, { localCache });
  } catch (err) {
    // initializeFirestore throws once the instance exists (a hot reload, a second caller): use that one.
    if (!/already been (called|started)|initializeFirestore\(\) has already/i.test(err instanceof Error ? err.message : String(err))) throw err;
    return database ? api.getFirestore(app, database) : api.getFirestore(app);
  }
}
