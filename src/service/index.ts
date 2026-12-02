// desktop-kit/service: the local service the Chrome apps use for scraping and timed jobs, on 127.0.0.1 only, run by
// plain node from the repository (bin/desktop-kit-service.mjs). See the README's "The local service".
export { LOOPBACK, assertLoopbackHost, assertNoInspector, listenLoopback } from './bind';
export {
  assertDefinition, defineService, definitionOf, dueDay, localDay,
  type AutostartControl, type RunningService, type ServiceContext, type ServiceDefinition, type ServiceHttpHandler, type ServiceTray,
  type TrayEntry,
} from './define';
export {
  CONTROL_HEADER, readControl, startServiceHost,
  type ControlInfo, type Health, type HealthLease, type HealthService, type ServiceHost, type ServiceHostOptions, type ServiceState,
} from './host';
export {
  failClosed, leaseFromSetting, noLease, soloLease,
  type CreateLease, type Lease, type LeaseContext, type LeaseHolder, type LeaseRole, type LeaseState,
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
export { fileLogger, memoryLogger, publicMessage, redact, type FileLoggerOptions, type Logger } from './log';
export {
  CORS_HEADERS, CORS_METHODS, checkRequest, corsHeaders, hostAllowed, isLoopbackOrigin, normalizeOrigin, originAllowed, preflightHeaders,
  type RequestCheck,
} from './origins';
export {
  DATABASE_ID, DEFAULT_PORT, PROJECT_ID, SETTINGS_FILE, addOrigin, assertOutsideRepository, defaultSettings, isFirestoreLease, isOn,
  loadSettings, parseSettings, registerService, removeLeaseApp, removeOrigin, saveSettings, serviceHome, setFirestoreLease, setLeaseApp,
  setLeasePreferred, setServiceOn, settingsFile, unregisterService, updateSettings,
  APP_ID, removeTrayApp, setTrayApp, setTrayOn, setTrayPwaKit, trayAppProblem,
  type FirestoreLeaseApp, type FirestoreLeaseSetting, type LeaseSetting, type ServiceEntry, type ServiceKind, type ServiceSettings,
  type TrayApp, type TraySetting,
} from './profile';
export { SHORTCUT_FILE, SHORTCUT_PS, autostartShortcut, hostAutostart, startupFolder, type Shortcut } from './autostart';
export {
  DEFAULT_MENU, MENU_MAX, MENU_TOKEN, SERVICE_ENTRY_MAX, STATUS_MAX, TRAY_SCRIPT, TRAY_STATE_FILE, Tray, asciiJson, checkEntries, loadOpenApp,
  powershellPath, readTrayState, spawnTrayHost, startupShortcut, trayArgs, trayCount, trayEnv, trayLabel, trayMenu, trayStatusText, trayTip,
  trayView,
  type TrayAction, type TrayAppState, type TrayAppStatus, type TrayAutostart, type TrayChild, type TrayLauncher, type TrayMenuItem, type TrayOptions,
  type TrayReport, type TraySpawn, type TrayView,
} from './tray';
