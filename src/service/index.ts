// desktop-kit/service: the local service the Chrome apps use for scraping and timed jobs, on 127.0.0.1 only, run by
// plain node from the repository (bin/desktop-kit-service.mjs). See the README's "The local service".
export { LOOPBACK, assertLoopbackHost, assertNoInspector, listenLoopback } from './bind';
export {
  DAILY_MAX_ATTEMPTS, DAILY_RETRY_BACKOFF_MS, MIN_RETRY_MS, assertDefinition, defineService, definitionOf, dueDay, endOfDay, localDay, retryAtOf,
  retryDelayMs,
  type AutostartControl, type RetryAt, type RunningService, type ServiceContext, type ServiceDefinition, type ServiceHttpHandler, type ServiceTray,
  type TrayEntry,
} from './define';
export {
  CONTROL_HEADER, readControl, startServiceHost,
  type ControlInfo, type Health, type HealthCode, type HealthLease, type HealthService, type ManifestSyncHostOptions, type RestartState,
  type ServiceHost, type ServiceHostOptions, type ServiceState,
} from './host';
export {
  failClosed, leaseFromSetting, noLease, soloLease,
  type ClaimOptions, type CreateLease, type Lease, type LeaseContext, type LeaseHolder, type LeaseRole, type LeaseState,
} from './lease';
export {
  HAND_BACK_TIMEOUT_MS, LEASE_MARGIN_MS, LEASE_RENEW_MS, LEASE_RETRY_MS, LEASE_TTL_MS, MAX_RUN_ATTEMPTS,
  createFirestoreLease, firestoreLease, leasePath, runPath,
  type FirestoreLease, type FirestoreLeaseContext, type FirestoreLeaseOptions,
} from './lease-firestore';
export {
  DATASTORE_SCOPE, FIRESTORE_URL, TOKEN_URL,
  assertKeyFileOutsideRepository, decodeFields, decodeValue, encodeFields, encodeValue, firestoreStore, parseServiceAccountKey,
  readServiceAccountKey, serviceAccountToken, signedAssertion,
  type DocData, type FieldValue, type FirestoreStoreOptions, type LeaseStore, type ServiceAccountKey, type StoredDoc, type TokenOptions,
} from './firestore-rest';
export {
  docPathOf, fieldsToPlain, firestoreReader, latestTime, leaseFirestoreOf, readCopyRest, restToPlain, timestampParts, timestampText,
  type CopyQuery, type CopyQueryOptions, type CopyRead, type FilterValue, type FirestoreReader, type FirestoreReaderOptions,
  type LeaseFirestoreOptions, type ReadCopyOptions, type ReadDoc, type RestCopySpec, type SubcollectionSpec,
} from './firestore-copy';
export {
  BACKUP_AT, BACKUP_CHECK_MS, BACKUP_KEPT, BACKUP_NOT_SET_UP, BACKUP_NO_ACCOUNT, BACKUP_READ_BUDGET, BACKUP_RETRY_MS,
  assertBackupRoot, startServiceBackup,
  type BackupFirestore, type BackupRun, type ServiceBackup, type ServiceBackupOptions, type ServiceBackupStatus,
} from './backup';
export { fileLogger, memoryLogger, publicMessage, redact, type FileLoggerOptions, type Logger } from './log';
export {
  MANIFEST_FILE, createManifestSync, roleOfLease,
  type ManifestSync, type ManifestSyncOptions, type ManifestSyncResult, type SyncRole,
} from './manifestSync';
export {
  CORS_HEADERS, CORS_METHODS, checkRequest, corsHeaders, hostAllowed, isLoopbackOrigin, normalizeOrigin, originAllowed, preflightHeaders,
  type RequestCheck,
} from './origins';
export {
  DATABASE_ID, DEFAULT_PORT, PROJECT_ID, SETTINGS_FILE, addOrigin, assertOutsideRepository, defaultSettings, isFirestoreLease, isOn,
  loadSettings, parseSettings, registerService, removeLeaseApp, removeOrigin, saveSettings, serviceHome, setFirestoreLease, setLeaseApp,
  setLeasePreferred, setServiceOn, settingsFile, unregisterService, updateSettings,
  APP_ID, removeTrayApp, setTrayApp, setTrayOn, setTrayPwaKit, trayAppProblem,
  type FirestoreLeaseApp, type FirestoreLeaseSetting, type LeaseSetting, type PendingModule, type ServiceEntry, type ServiceKind, type ServiceSettings,
  type TrayApp, type TraySetting,
} from './profile';
export { SHORTCUT_FILE, SHORTCUT_PS, autostartShortcut, hostAutostart, startupFolder, type Shortcut } from './autostart';
export {
  CLOSE_DELAY_MS, CLOSE_PASSES, CLOSE_RETRY_MS, DEFAULT_MENU, EXIT_ID, EXIT_WAIT_ID, ICON_CHECK_MS, MAX_ORIGINS, MAX_TITLES, MENU_MAX, MENU_TOKEN, SERVICE_ENTRY_MAX, STATUS_MAX, TRAY_SCRIPT,
  TRAY_STATE_FILE, Tray, WINDOW_TITLE_MAX, appWord, asciiJson, checkEntries, clearExitedInFile, exitEntry, exitWaitEntry, iconStamp, loadOpenApp, UPDATE_ID, powershellPath, readTrayState, spawnTrayHost, trayArgs, trayCount, trayEnv, trayLabel, trayMenu, trayStatusText, trayTip, trayView,
  updateEntry, updateTip,
  type TrayAction, type TrayAppState, type TrayAppStatus, type TrayChild, type TrayLauncher, type TrayMenuItem, type TrayOptions, type TrayReport,
  type TraySpawn, type TrayUpdate, type TrayView,
} from './tray';
export { codeInfo, commitOf, describeCode, gitRootOf, stampKit, stampModule, type CodeInfo, type CodeStamp } from './update';
