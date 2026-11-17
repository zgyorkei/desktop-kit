// desktop-kit/update: the app's updates without code signing (main process). electron-updater is the app's own,
// passed in as `updater`; the feed's server half is desktop-kit/update/server, its files desktop-kit/packaging's.
export {
  createUpdater,
  type AppUpdates,
  type GenericFeed,
  type UpdateLog,
  type UpdateOffer,
  type UpdaterLike,
  type UpdaterLogger,
  type UpdaterOptions,
  type UpdateState,
} from './updater';
export { compareVersions, feedVersion } from './versions';
