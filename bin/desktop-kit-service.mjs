#!/usr/bin/env node
// desktop-kit-service: the local service the Chrome apps use (scraping, timed jobs), run by plain node from this
// repository. See the README's "The local service". The code is the built kit (npm run build writes dist/).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cli = new URL('../dist/service/cli.js', import.meta.url);
if (!existsSync(fileURLToPath(cli))) {
  console.error(`desktop-kit-service: the kit is not built; in ${fileURLToPath(new URL('..', import.meta.url))} run: npm ci, then npm run build`);
  process.exit(1);
}
const { main } = await import(cli.href);
process.exit(await main(process.argv.slice(2), { bin: fileURLToPath(import.meta.url) }));
