import * as Firestore from 'firebase/firestore';

type FirestoreApi = Pick<typeof Firestore, 'initializeFirestore' | 'getFirestore' | 'persistentLocalCache' | 'persistentMultipleTabManager' | 'memoryLocalCache' | 'doc' | 'collection' | 'query' | 'where' | 'onSnapshot' | 'getDocFromServer' | 'getDocsFromServer' | 'setDoc' | 'updateDoc' | 'deleteDoc' | 'writeBatch' | 'runTransaction' | 'serverTimestamp' | 'waitForPendingWrites' | 'Timestamp' | 'GeoPoint' | 'Bytes'>;
type Db = Firestore.Firestore;
type DocumentData = Firestore.DocumentData;

export type { Db as D, FirestoreApi as F, DocumentData as a };
