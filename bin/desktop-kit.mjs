#!/usr/bin/env node
// desktop-kit: a new app from the kit's template (desktop-kit create <name> [folder]). See the README's "A new app".
// The code is the built kit (npm run build writes dist/).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cli = new URL('../dist/create/cli.js', import.meta.url);
if (!existsSync(fileURLToPath(cli))) {
  console.error(`desktop-kit: the kit is not built; in ${fileURLToPath(new URL('..', import.meta.url))} run: npm ci, then npm run build`);
  process.exit(1);
}
const { main } = await import(cli.href);
process.exit(await main(process.argv.slice(2)));
