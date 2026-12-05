import { defineConfig } from 'tsup';

// One entry per part, each its own subpath export in package.json, so an app
// loads only the parts it imports. A part is added here and in "exports" when
// it lands (google-signin DK.SIGNIN, shell DK.SHELL, packaging DK.PACKAGING,
// store, drive and drive/desktop DK.STORE), never as an empty stub.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'google-signin/index': 'src/google-signin/index.ts',
    'shell/index': 'src/shell/index.ts',
    'packaging/index': 'src/packaging/index.ts',
    'store/index': 'src/store/index.ts',
    'drive/index': 'src/drive/index.ts',
    'drive/desktop/index': 'src/drive/desktop/index.ts',
    'sync/index': 'src/sync/index.ts',
    'sync/jobs/index': 'src/sync/jobs.ts',
    'sync/migrate/index': 'src/sync/migrate.ts',
    'sync/desktop/index': 'src/sync/desktop/index.ts',
    'scraper/index': 'src/scraper/index.ts',
    'update/index': 'src/update/index.ts',
    'update/server/index': 'src/update/server-index.ts',
    'service/index': 'src/service/index.ts',
    // the CLI bin/desktop-kit-service.mjs runs (not an export of its own)
    'service/cli': 'src/service/cli.ts',
    // the CLI bin/desktop-kit.mjs runs: desktop-kit create (not an export of its own)
    'create/cli': 'src/create/cli.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  // import.meta.url in the CommonJS build (packaging finds its shipped folders by it), as shop-teacher does
  shims: true,
  target: 'node22',
  clean: true,
  sourcemap: false,
  splitting: false,
  // Electron and Firebase are the app's own (peer dependencies): never bundled. The sync part only imports Firebase's
  // types; the app passes its module in.
  // playwright-core likewise (the scraper part loads it on its first launch).
  external: ['electron', 'firebase', /^firebase\//, 'playwright-core'],
});
