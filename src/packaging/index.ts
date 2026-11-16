// desktop-kit/packaging: the Windows installer build (electron-builder NSIS) with the installed 7-Zip 26.03+, the web
// build and package guards, and the Squirrel stub. For a build script in Node, never the app.
export { MIN_7ZIP, atLeast, locate7zip, parse7zipVersion, type Locate7zipOptions } from './sevenZip';
export {
  GOOGLE_API_KEY,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  SQUIRREL_STUB_VERSION,
  assertCleanWebBuild,
  assertNoSecrets,
  assertSquirrelStubbed,
  filesUnder,
  forbiddenValuesFrom,
  packageLeaks,
  secretValuesFrom,
  webBuildLeaks,
  type PackageCheck,
} from './guards';
export { DEFAULT_SECRET_NAMES, TOOLSETS, buildInstaller, installerConfig, kitFolder, type InstallerKind, type InstallerOptions } from './installer';
export {
  assertElectronBuilder26,
  collectFeed,
  feedPublishConfig,
  versionedName,
  type CollectFeedOptions,
  type FeedFile,
  type UpdateFeedOptions,
} from './feed';
