import { defineConfig } from 'vitest/config';

// npm test: the kit's own tests. template/ is kept out: its tests are a new app's (they import the app's packages,
// which the kit does not have), and test/create.test.ts makes an app from it instead.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**', 'template/**'],
  },
});
