// src/index.ts
function inElectron(versions = globalThis.process?.versions) {
  return typeof versions?.electron === "string" && versions.electron.length > 0;
}
export {
  inElectron
};
