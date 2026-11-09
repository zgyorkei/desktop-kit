import { defineConfig } from 'tsup';

// One entry per part, each its own subpath export in package.json, so an app
// loads only the parts it imports. A part is added here and in "exports" when
// it lands (planned: google-signin DK.SIGNIN, shell DK.SHELL, packaging
// DK.PACKAGING, store DK.STORE), never as an empty stub.
export default defineConfig({
  entry: { index: 'src/index.ts', 'google-signin/index': 'src/google-signin/index.ts', 'shell/index': 'src/shell/index.ts', 'packaging/index': 'src/packaging/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  // import.meta.url in the CommonJS build (packaging finds its shipped folders by it), as shop-teacher does
  shims: true,
  target: 'node22',
  clean: true,
  sourcemap: false,
  splitting: false,
  // Electron is the app's own (a peer dependency): never bundled.
  external: ['electron'],
});
