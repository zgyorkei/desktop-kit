// desktop-kit/service: the local service the Chrome apps use for scraping and timed jobs, on 127.0.0.1 only, run by
// plain node from the repository (bin/desktop-kit-service.mjs). See the README's "The local service".
export { LOOPBACK, assertLoopbackHost, assertNoInspector, listenLoopback } from './bind';
export {
  assertDefinition, defineService, definitionOf, dueDay, localDay,
  type RunningService, type ServiceContext, type ServiceDefinition,
} from './define';
export {
  CONTROL_HEADER, readControl, startServiceHost,
  type ControlInfo, type Health, type HealthLease, type HealthService, type ServiceHost, type ServiceHostOptions, type ServiceState,
} from './host';
export {
  failClosed, leaseFromSetting, noLease, soloLease,
  type CreateLease, type Lease, type LeaseContext, type LeaseHolder, type LeaseState,
} from './lease';
export { fileLogger, memoryLogger, publicMessage, redact, type FileLoggerOptions, type Logger } from './log';
export {
  CORS_HEADERS, CORS_METHODS, checkRequest, corsHeaders, hostAllowed, isLoopbackOrigin, normalizeOrigin, originAllowed, preflightHeaders,
  type RequestCheck,
} from './origins';
export {
  DEFAULT_PORT, SETTINGS_FILE, addOrigin, assertOutsideRepository, defaultSettings, isOn, loadSettings, parseSettings,
  registerService, removeOrigin, saveSettings, serviceHome, setServiceOn, settingsFile, unregisterService, updateSettings,
  type LeaseSetting, type ServiceEntry, type ServiceKind, type ServiceSettings,
} from './profile';
export { SHORTCUT_FILE, SHORTCUT_PS, autostartShortcut, startupFolder, type Shortcut } from './autostart';
