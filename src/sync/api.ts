import type * as Firestore from 'firebase/firestore';

// The app's own Firestore module, passed in (`import * as firestore from 'firebase/firestore'`), never imported here:
// two copies of the SDK in one bundle refuse each other's references ("Type does not match the expected instance"),
// and a kit linked from a sibling folder would bring its own. The real signatures, picked, so the app's module is
// checked against them (a hand-written looser type would accept more and check less).
export type FirestoreApi = Pick<
  typeof Firestore,
  | 'initializeFirestore'
  | 'getFirestore'
  | 'persistentLocalCache'
  | 'persistentMultipleTabManager'
  | 'memoryLocalCache'
  | 'doc'
  | 'collection'
  | 'query'
  | 'where'
  | 'onSnapshot'
  | 'getDocFromServer'
  | 'getDocsFromServer'
  | 'setDoc'
  | 'updateDoc'
  | 'deleteDoc'
  | 'writeBatch'
  | 'runTransaction'
  | 'serverTimestamp'
  | 'waitForPendingWrites'
  | 'Timestamp'
  | 'GeoPoint'
  | 'Bytes'
>;

export type Db = Firestore.Firestore;
export type DocumentData = Firestore.DocumentData;
