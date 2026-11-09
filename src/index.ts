/**
 * Whether this code runs in an Electron process (the main process, a preload,
 * or a renderer with Node), not in plain Node or a browser. It reads the
 * process's versions, so it needs no Electron import.
 */
export function inElectron(versions: Partial<NodeJS.ProcessVersions> | undefined = globalThis.process?.versions): boolean {
  return typeof versions?.electron === 'string' && versions.electron.length > 0;
}
