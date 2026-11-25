import { defineConfig } from 'vitest/config';

// The scraper against fixture pages on 127.0.0.1 in the installed Edge, started by Playwright over its pipe. Kept out
// of `npm test` (its default include never matches test/browser/*.ts), so the everyday suite starts no browser.
export default defineConfig({
  test: {
    include: ['test/browser/**/*.ts'],
    // room for a browser that is slow to close on a loaded machine (the tests wait up to 60 s for it)
    testTimeout: 150_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
