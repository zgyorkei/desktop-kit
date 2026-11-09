// desktop-kit/shell: what an Electron shell around a web app needs. Electron is passed in, never imported, so the
// module loads in plain Node too (the dev start script, tests).
export { appOrigin, assertFromApp, isWebUrl, sameOrigin, type SenderEvent } from './origin';
export { localHandler, startLocalServer, staticFile, type ApiHandler, type LocalServerOptions } from './server';
export { devProfile, secretPath, type SecretPlace } from './paths';
export { electronEnv, runElectron, type RunOptions } from './run';
export {
  HIDDEN_ARG,
  appIpc,
  createMainWindow,
  guardNavigation,
  showWindow,
  singleInstance,
  startedHidden,
  type AppIpcMain,
  type GuardedContents,
  type MainWindowOptions,
} from './window';
export { createTray, setStartWithWindows, startsWithWindows, trayTooltip, type TrayOptions } from './tray';
export { openSetupWindow, saveSettingsFile, type SetupContext, type SetupWindowOptions } from './setup';
