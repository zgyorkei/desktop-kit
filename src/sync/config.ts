// An app's Firebase web config, read at run time (the desktop's app-config.json, the website's build variables), never
// baked into the desktop's packaged web build (desktop-kit/packaging's web guard). An app's store is its project AND
// its database: two apps may share a project with a database each (SmakMal and acn-ultra-balaton), so everything kept
// per store (backups, the migration marker) is keyed by both.

export const DEFAULT_DATABASE = '(default)';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  /** A named database; the project's (default) one when absent. */
  firestoreDatabaseId?: string;
}

const PROJECT_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/;
const DATABASE_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;

const text = (raw: Record<string, unknown>, key: string, required: boolean): string | undefined => {
  const v = raw[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new Error(`The Firebase config has no ${key}`);
    return undefined;
  }
  if (typeof v !== 'string') throw new Error(`The Firebase config's ${key} is not text`);
  return v.trim();
};

/** The config checked, or an error naming the field (never its value: the api key is not shown). */
export function parseFirebaseConfig(raw: unknown): FirebaseWebConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The Firebase config is not an object');
  const r = raw as Record<string, unknown>;
  const config: FirebaseWebConfig = {
    apiKey: text(r, 'apiKey', true)!,
    authDomain: text(r, 'authDomain', true)!,
    projectId: text(r, 'projectId', true)!,
    appId: text(r, 'appId', true)!,
  };
  if (!PROJECT_RE.test(config.projectId)) throw new Error('The Firebase config\'s projectId is not a project id');
  for (const key of ['storageBucket', 'messagingSenderId'] as const) {
    const v = text(r, key, false);
    if (v) config[key] = v;
  }
  const database = text(r, 'firestoreDatabaseId', false);
  if (database && database !== DEFAULT_DATABASE) {
    if (!DATABASE_RE.test(database)) throw new Error('The Firebase config\'s firestoreDatabaseId is not a database id');
    config.firestoreDatabaseId = database;
  }
  return config;
}

export interface StoreId {
  projectId: string;
  databaseId: string;
}

/** The store a config names: its project and database. */
export const storeOf = (config: Pick<FirebaseWebConfig, 'projectId' | 'firestoreDatabaseId'>): StoreId => ({
  projectId: config.projectId,
  databaseId: config.firestoreDatabaseId || DEFAULT_DATABASE,
});

/** "<project>/<database>", one key per store. */
export const storeKey = (store: StoreId): string => `${store.projectId}/${store.databaseId}`;

export const sameStore = (a: StoreId, b: StoreId): boolean => a.projectId === b.projectId && a.databaseId === b.databaseId;

/**
 * A Firebase Auth uid (the rules' request.auth.uid, the copy's source.uid) that is safe as a folder name: 1 to 128
 * letters, digits, - or _ (Google sign-in's are 28 letters and digits), never a Windows device name.
 */
export const isFirebaseUid = (uid: unknown): uid is string =>
  typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(uid) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(uid);

/** A folder name for a store: "<project>~<database>", (default) as "default". Both parts are already folder-safe. */
export const storeFolder = (store: StoreId): string =>
  `${store.projectId}~${store.databaseId === DEFAULT_DATABASE ? 'default' : store.databaseId}`;
